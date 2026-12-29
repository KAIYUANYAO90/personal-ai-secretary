import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { CalendarClient } from "./calendar.mjs";
import { loadConfig, maskSecret, PROJECT_ROOT, updateLocalConfig } from "./config.mjs";
import { AgentDatabase } from "./db.mjs";
import { DeepSeekClient } from "./deepseek.mjs";
import { FinanceService } from "./finance.mjs";
import { syncDeepSeekKeyToHermesEnv } from "./hermes-sync.mjs";
import { ICloudInboxWatcher } from "./inbox-watcher.mjs";
import { findAgentReachBinary, runAgentReachRead } from "./link-enricher.mjs";
import { MemoryStore } from "./memory.mjs";
import {
  isPrivateOrLoopbackAddress,
  isTrustedLocalReviewRequest,
} from "./network.mjs";
import { parseCapture } from "./parser.mjs";
import { ProactiveAgent } from "./proactive.mjs";
import { redactText, sanitizeForCloud } from "./redaction.mjs";
import { RemindersClient } from "./reminders.mjs";
import { renderReviewPage } from "./review-ui.mjs";
import { TriageService } from "./triage-service.mjs";
import { PrivateVault } from "./vault.mjs";
import { findScraplingBinary, WatcherEngine } from "./watcher.mjs";

let config = loadConfig();
const getConfig = () => config;

const db = new AgentDatabase(config.dataDir);
const vault = new PrivateVault(config.dataDir);
const memory = new MemoryStore(config.dataDir, db);
const reminders = new RemindersClient(config.reminders.helperPath);
const calendar = new CalendarClient(config.calendar.helperPath);
const deepseek = new DeepSeekClient(getConfig);
const triageService = new TriageService({
  getConfig,
  db,
  vault,
  memory,
  deepseek,
  reminders,
  calendar,
});
const inboxWatcher = new ICloudInboxWatcher({
  getConfig,
  triageService,
  onLog: (msg) => console.log(msg),
});
const proactiveAgent = new ProactiveAgent({
  getConfig,
  db,
  reminders,
  calendar,
  deepseek,
  onLog: (msg) => console.log(msg),
});
const financeService = new FinanceService({
  getConfig,
  db,
  deepseek,
  onLog: (msg) => console.log(msg),
});
const watcherEngine = new WatcherEngine({
  getConfig,
  db,
  onLog: (msg) => console.log(msg),
});

// Bring any unresolved legacy captures into the review workbench on startup.
const legacyImported = db.importLegacyNeedsClarification();
if (legacyImported > 0) {
  console.log(`[startup] 已将 ${legacyImported} 条历史待确认捕获导入审核队列。`);
}

const startedAt = new Date().toISOString();
const MAX_BODY_BYTES = 128 * 1024;
const MAX_UPLOAD_BODY_BYTES = 15 * 1024 * 1024; // 15MB for base64 screenshots

const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".heic": "image/heic",
};

function json(res, statusCode, body) {
  const payload = Buffer.from(JSON.stringify(body, null, 2));
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": payload.length,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(payload);
}

function html(res, statusCode, body) {
  const payload = Buffer.from(body, "utf8");
  res.writeHead(statusCode, {
    "content-type": "text/html; charset=utf-8",
    "content-length": payload.length,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(payload);
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left ?? ""));
  const b = Buffer.from(String(right ?? ""));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isAuthorized(req) {
  const auth = req.headers.authorization ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const headerToken = req.headers["x-agent-token"] ?? "";
  return (
    safeEqual(bearer, config.token) || safeEqual(headerToken, config.token)
  );
}

async function readBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error(`请求体超过 ${Math.round(maxBytes / 1024)}KB 限制。`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function readPayload(req, maxBytes = MAX_BODY_BYTES) {
  const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
  const raw = await readBody(req, maxBytes);
  if (!raw.trim()) return {};
  if (contentType.includes("text/plain")) {
    return { text: raw };
  }
  if (contentType.includes("application/json") || (!contentType && raw.trim().startsWith("{"))) {
    return JSON.parse(raw);
  }
  throw new Error("仅支持 application/json 或 text/plain。");
}

function isImageMagicBytes(buf) {
  if (!buf || buf.length < 12) return false;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // GIF
  if (buf.subarray(0, 4).toString("ascii") === "GIF8") return true;
  // WEBP
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return true;
  // HEIC / AVIF (ISO BMFF ftyp)
  if (buf.subarray(4, 8).toString("ascii") === "ftyp") return true;
  return false;
}

function validateAllowedImagePath(rawPath, allowedRoots) {
  if (!rawPath) return null;
  let realFile;
  try {
    realFile = fs.realpathSync(String(rawPath));
  } catch {
    return null;
  }
  const allowed = allowedRoots
    .filter(Boolean)
    .map((dir) => {
      try {
        return fs.realpathSync(dir);
      } catch {
        return path.resolve(dir);
      }
    })
    .some((root) => realFile === root || realFile.startsWith(`${root}${path.sep}`));
  if (!allowed) {
    throw new Error("安全策略拒绝读取非允许目录的图片路径。");
  }
  const fd = fs.openSync(realFile, "r");
  try {
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, header, 0, 16, 0);
    if (!isImageMagicBytes(header.subarray(0, bytesRead))) {
      throw new Error("指定路径不是有效的图片文件。");
    }
  } finally {
    fs.closeSync(fd);
  }
  return realFile;
}

function publicTask(task, redaction) {
  return {
    title: task.title,
    due_at: task.due_at ?? null,
    remind_at: task.remind_at ?? null,
    priority: task.priority ?? 0,
    precision: task.precision ?? "explicit",
    notes: task.notes,
    ...(redaction ? { local_redaction_findings: redaction.findings } : {}),
  };
}

async function suggest(payload) {
  const rawText = String(payload.text ?? "");
  const redaction = redactText(rawText);
  const parsed = parseCapture({
    ...payload,
    text: redaction.text,
    source: payload.source ?? "unknown",
  });
  return {
    ok: true,
    mode: "suggest",
    cloud_used: false,
    redaction: redaction.findings,
    tasks: parsed.tasks.map((task) => publicTask(task, redaction)),
    questions: parsed.questions,
    warnings: parsed.warnings,
  };
}

async function undoCapture(captureId) {
  const rows = db.listActiveReminders(captureId);
  const undone = [];
  const skipped = [];

  for (const row of rows) {
    try {
      const existing = await reminders.get(row.reminder_id);
      const notes = existing.reminder?.notes ?? "";
      const expectedMarker = `[personal-agent-id:${captureId}:${row.task_index}]`;
      if (!notes.includes(expectedMarker)) {
        skipped.push({
          reminder_id: row.reminder_id,
          reason: "提醒内容里的 Agent 标记已变化，拒绝删除。",
        });
        continue;
      }
      await reminders.delete(row.reminder_id);
      db.markReminderUndone(row.id);
      undone.push({ reminder_id: row.reminder_id, title: row.title });
    } catch (error) {
      skipped.push({
        reminder_id: row.reminder_id,
        reason: error.message,
      });
    }
  }

  const capture = db.getCapture(captureId);
  if (capture) {
    let previous = {};
    try {
      previous = JSON.parse(capture.response_json);
    } catch {
      previous = {};
    }
    const response = {
      ...previous,
      ok: skipped.length === 0,
      capture_id: captureId,
      status: skipped.length === 0 ? "undone" : "partial_undo",
      undone,
      skipped,
    };
    db.updateCapture(captureId, response.status, response);
    db.audit("capture.undo", captureId, {
      undone_count: undone.length,
      skipped_count: skipped.length,
    });
    return response;
  }
  throw new Error("未找到对应捕获记录。");
}

async function capture(payload) {
  const idempotencyKey = payload.idempotency_key
    ? String(payload.idempotency_key).slice(0, 200)
    : null;
  const duplicate = db.getCaptureByKey(idempotencyKey);
  if (duplicate) {
    return {
      ...JSON.parse(duplicate.response_json),
      deduplicated: true,
    };
  }

  const captureId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const source = String(payload.source ?? "unknown").slice(0, 60);
  const rawText = Array.isArray(payload.tasks)
    ? JSON.stringify(payload.tasks)
    : String(payload.text ?? "");
  const redaction = redactText(rawText);
  const redactedPayload = Array.isArray(payload.tasks)
    ? {
        ...payload,
        source,
        tasks: JSON.parse(redaction.text),
      }
    : {
        ...payload,
        source,
        text: redaction.text,
      };
  const parsed = parseCapture(redactedPayload);

  if (parsed.tasks.length === 0) {
    const response = {
      ok: false,
      capture_id: captureId,
      status: "needs_clarification",
      created: [],
      questions: parsed.questions,
      warnings: parsed.warnings,
      redaction: redaction.findings,
      cloud_used: false,
    };
    db.insertCapture({
      id: captureId,
      createdAt,
      source,
      idempotencyKey,
      rawText,
      redactedText: redaction.text,
      status: response.status,
      response,
    });
    db.audit("capture.needs_clarification", captureId, {
      source,
      redaction_findings: redaction.findings,
    });
    // Also route into /review workbench so the user can triage it with DeepSeek tonight.
    try {
      await triageService.ingestItem({
        text: rawText,
        source,
        capturedAt: createdAt,
        idempotencyKey: `legacy-capture:${captureId}`,
      });
    } catch {
      // ignore secondary enqueue errors
    }
    return response;
  }

  await reminders.ensureList(config.reminders.listName);
  const createdRows = [];
  try {
    for (let index = 0; index < parsed.tasks.length; index += 1) {
      const task = parsed.tasks[index];
      const marker = `${captureId}:${index}`;
      const created = await reminders.create(
        config.reminders.listName,
        task,
        marker,
      );
      createdRows.push({ index, task, created });
    }
  } catch (error) {
    for (const row of createdRows) {
      try {
        await reminders.delete(row.created.reminder_id);
      } catch {
        // Best-effort rollback.
      }
    }
    const response = {
      ok: false,
      capture_id: captureId,
      status: "failed",
      error: `写入提醒事项失败：${error.message}`,
      created: [],
      cloud_used: false,
    };
    db.insertCapture({
      id: captureId,
      createdAt,
      source,
      idempotencyKey,
      rawText,
      redactedText: redaction.text,
      status: response.status,
      response,
    });
    db.audit("capture.failed", captureId, { source });
    return response;
  }

  const response = {
    ok: true,
    capture_id: captureId,
    status: "created",
    created: createdRows.map(({ task, created }) => ({
      reminder_id: created.reminder_id,
      title: created.title,
      list: created.list_name,
      due_at: task.due_at ?? null,
      remind_at: task.remind_at ?? null,
      priority: task.priority ?? 0,
      precision: task.precision ?? "explicit",
    })),
    questions: parsed.questions,
    warnings: parsed.warnings,
    redaction: redaction.findings,
    cloud_used: false,
  };

  db.insertCapture({
    id: captureId,
    createdAt,
    source,
    idempotencyKey,
    rawText,
    redactedText: redaction.text,
    status: response.status,
    response,
  });
  for (const row of createdRows) {
    db.addCreatedReminder(captureId, row.index, row.created);
  }
  db.audit("capture.created", captureId, {
    source,
    task_count: response.created.length,
    redaction_findings: redaction.findings,
    cloud_used: false,
  });
  return response;
}

function publicConfigSnapshot() {
  return {
    reminders_list: config.reminders.listName,
    privacy: {
      level: config.privacy.level,
      cloud_enabled: config.privacy.cloudEnabled,
      require_confirmation: config.privacy.requireConfirmation,
      high_confidence_threshold: config.privacy.highConfidenceThreshold,
      keep_images_days: config.privacy.keepImagesDays,
    },
    llm: {
      provider: config.llm.provider,
      base_url: config.llm.baseUrl,
      model: config.llm.model,
      thinking: config.llm.thinking,
      has_api_key: Boolean(config.llm.apiKey),
      api_key_masked: maskSecret(config.llm.apiKey),
    },
    proactive: {
      enabled: config.proactive.enabled,
      desktop_notifications: config.proactive.desktopNotifications,
      morning_brief_time: config.proactive.morningBriefTime,
      evening_review_time: config.proactive.eveningReviewTime,
      day_end_time: config.proactive.dayEndTime,
      quiet_hours_start: config.proactive.quietHoursStart,
      quiet_hours_end: config.proactive.quietHoursEnd,
      crunch_check_minutes: config.proactive.crunchCheckMinutes,
      buffer_minutes: config.proactive.bufferMinutes,
      default_estimated_minutes: config.proactive.defaultEstimatedMinutes,
      use_ai_copy: config.proactive.useAiCopy,
    },
  };
}

async function handleLocalReviewApi(req, res, url) {
  const trust = isTrustedLocalReviewRequest(req, config.port);
  if (!trust.ok) {
    json(res, 403, {
      ok: false,
      error: trust.reason,
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/review/state") {
    const openItems = db.listReviewItems({ status: "open", limit: 100 });
    const historyItems = db
      .listReviewItems({ limit: 80 })
      .filter((x) => !["pending", "l0_blocked"].includes(x.status))
      .slice(0, 30);
    json(res, 200, {
      ok: true,
      config: publicConfigSnapshot(),
      stats: db.stats(),
      vault_stats: vault.stats(),
      inbox: inboxWatcher.status(),
      open_items: openItems,
      history_items: historyItems,
    });
    return;
  }

  const imgMatch = url.pathname.match(/^\/api\/review\/image\/([^/]+)$/);
  if (req.method === "GET" && imgMatch) {
    const item = db.getReviewItem(decodeURIComponent(imgMatch[1]));
    const full = item ? triageService.resolveImagePath(item.image_rel_path) : null;
    if (!full) {
      json(res, 404, { ok: false, error: "图片不存在或已按期清理。" });
      return;
    }
    const ext = path.extname(full).toLowerCase();
    const buf = fs.readFileSync(full);
    res.writeHead(200, {
      "content-type": MIME_BY_EXT[ext] || "application/octet-stream",
      "content-length": buf.length,
      "cache-control": "private, max-age=300",
    });
    res.end(buf);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/scan-inbox") {
    const result = await inboxWatcher.scanNow();
    json(res, 200, { ok: true, result, inbox: inboxWatcher.status() });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/reanalyze-local") {
    if (!deepseek.isReady()) {
      json(res, 400, { ok: false, error: "请先配置并启用 DeepSeek Flash API Key。" });
      return;
    }
    const openItems = db.listReviewItems({ status: "open", limit: 50 });
    const targets = openItems.filter(
      (item) =>
        !item.blocked_l0 && !String(item.ai_engine).startsWith("deepseek:"),
    );
    let count = 0;
    for (const item of targets) {
      await triageService.reanalyzeItem(item.id);
      count += 1;
    }
    json(res, 200, { ok: true, count });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/manual-ingest") {
    const payload = await readPayload(req, MAX_UPLOAD_BODY_BYTES);
    const imageBuffer = payload.image_base64
      ? Buffer.from(String(payload.image_base64), "base64")
      : null;
    const resObj = await triageService.ingestItem({
      text: String(payload.text ?? ""),
      imageBuffer,
      imageExt: String(payload.image_ext ?? ".png"),
      source: String(payload.source ?? "manual-web"),
    });
    json(res, 200, { ok: true, item: resObj.item });
    return;
  }

  const itemAction = url.pathname.match(
    /^\/api\/review\/items\/([^/]+)\/(approve|rollback|reanalyze|reopen)$/,
  );
  if (req.method === "POST" && itemAction) {
    const id = decodeURIComponent(itemAction[1]);
    const action = itemAction[2];
    if (action === "approve") {
      const payload = await readPayload(req);
      const result = await triageService.approveItem(id, payload);
      json(res, 200, { ok: true, ...result });
      return;
    }
    if (action === "rollback") {
      const result = await triageService.rollbackItem(id);
      json(res, 200, { ok: true, ...result });
      return;
    }
    if (action === "reanalyze") {
      const item = await triageService.reanalyzeItem(id);
      json(res, 200, { ok: true, item });
      return;
    }
    if (action === "reopen") {
      const cur = db.getReviewItem(id);
      if (!cur) {
        json(res, 404, { ok: false, error: "未找到该条目。" });
        return;
      }
      const hasLinkedWrite =
        cur.status === "approved" &&
        ((cur.reminder_ids && cur.reminder_ids.length > 0) ||
          cur.expense_id ||
          cur.final_payload?.category === "calendar");
      if (hasLinkedWrite) {
        await triageService.rollbackItem(id);
      }
      const reopened = db.reopenReviewItem(id);
      db.audit("review.reopened", id, { previous_status: cur.status });
      json(res, 200, { ok: true, item: reopened });
      return;
    }
  }

  // ---- Memory API ----
  if (req.method === "GET" && url.pathname === "/api/review/memory") {
    json(res, 200, {
      ok: true,
      entities_md: memory.readEntities(),
      rules_md: memory.readRules(),
      episodes: db.listEpisodes(50),
      suggestions: db.listRuleSuggestions("pending"),
    });
    return;
  }

  if (req.method === "PUT" && url.pathname === "/api/review/memory") {
    const payload = await readPayload(req);
    if (typeof payload.entities_md === "string") {
      memory.writeEntities(payload.entities_md);
    }
    if (typeof payload.rules_md === "string") {
      memory.writeRules(payload.rules_md);
    }
    db.audit("memory.updated", null, {
      entities: typeof payload.entities_md === "string",
      rules: typeof payload.rules_md === "string",
    });
    json(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/memory/distill") {
    if (!deepseek.isReady()) {
      json(res, 400, { ok: false, error: "请先配置并启用 DeepSeek Flash API Key。" });
      return;
    }
    const episodes = db.listEpisodes(40);
    if (episodes.length < 2) {
      json(res, 200, { ok: true, count: 0, message: "历史判例少于 2 条，积累后再提纯。" });
      return;
    }
    const { suggestions } = await deepseek.distillWeeklyRules({
      episodes,
      currentRulesMd: memory.readRules(),
    });
    let added = 0;
    for (const s of suggestions) {
      db.insertRuleSuggestion(s);
      added += 1;
    }
    db.audit("memory.distilled", null, { count: added });
    json(res, 200, { ok: true, count: added });
    return;
  }

  const sugMatch = url.pathname.match(
    /^\/api\/review\/memory\/suggestions\/(\d+)\/(accept|reject)$/,
  );
  if (req.method === "POST" && sugMatch) {
    const sugId = Number(sugMatch[1]);
    const action = sugMatch[2];
    const pending = db.listRuleSuggestions("pending");
    const target = pending.find((s) => s.id === sugId);
    if (!target) {
      json(res, 404, { ok: false, error: "未找到该候选规则。" });
      return;
    }
    if (action === "accept") {
      memory.appendRule(target.rule_text);
      db.decideRuleSuggestion(sugId, "accepted");
    } else {
      db.decideRuleSuggestion(sugId, "rejected");
    }
    json(res, 200, { ok: true });
    return;
  }

  // ---- Privacy Vault API ----
  if (req.method === "GET" && url.pathname === "/api/review/vault") {
    json(res, 200, { ok: true, vault: vault.load(), stats: vault.stats() });
    return;
  }

  if (req.method === "PUT" && url.pathname === "/api/review/vault") {
    const payload = await readPayload(req);
    const saved = vault.save(payload);
    db.audit("vault.updated", null, vault.stats());
    json(res, 200, { ok: true, vault: saved, stats: vault.stats() });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/vault/test") {
    const payload = await readPayload(req);
    const resObj = sanitizeForCloud(String(payload.text ?? ""), {
      vault: vault.load(),
      level: config.privacy.level,
    });
    json(res, 200, {
      ok: true,
      redacted_text: resObj.text,
      findings: resObj.findings,
      blocked_l0: resObj.blockedL0,
      l0_reasons: resObj.l0Reasons,
    });
    return;
  }

  // ---- Settings API ----
  if (req.method === "PUT" && url.pathname === "/api/review/settings") {
    const payload = await readPayload(req);
    const patch = { privacy: {}, llm: {} };
    if (typeof payload.cloud_enabled === "boolean") {
      patch.privacy.cloud_enabled = payload.cloud_enabled;
    }
    if (payload.high_confidence_threshold !== undefined) {
      patch.privacy.high_confidence_threshold = Number(
        payload.high_confidence_threshold,
      );
    }
    if (payload.keep_images_days !== undefined) {
      patch.privacy.keep_images_days = Number(payload.keep_images_days);
    }
    if (typeof payload.model === "string" && payload.model.trim()) {
      patch.llm.model = payload.model.trim();
    }
    if (typeof payload.base_url === "string" && payload.base_url.trim()) {
      patch.llm.base_url = payload.base_url.trim().replace(/\/+$/, "");
    }
    if (typeof payload.api_key === "string" && payload.api_key.trim()) {
      patch.llm.api_key = payload.api_key.trim();
      if (payload.cloud_enabled === undefined) {
        patch.privacy.cloud_enabled = true;
      }
      try {
        syncDeepSeekKeyToHermesEnv(payload.api_key.trim());
      } catch {
        // ignore if hermes not installed
      }
    }
    config = updateLocalConfig(patch);
    db.audit("settings.updated", null, {
      model: config.llm.model,
      cloud_enabled: config.privacy.cloudEnabled,
      has_api_key: Boolean(config.llm.apiKey),
    });
    json(res, 200, { ok: true, config: publicConfigSnapshot() });
    return;
  }

  if (
    req.method === "POST" &&
    url.pathname === "/api/review/settings/test-deepseek"
  ) {
    const testRes = await deepseek.testConnection();
    json(res, 200, testRes);
    return;
  }

  // ---- Proactive Agent & Today Cockpit API ----
  if (req.method === "GET" && url.pathname === "/api/review/proactive/state") {
    await proactiveAgent.syncTodayCalendar();
    json(res, 200, {
      ok: true,
      plan: proactiveAgent.getPlan(),
      config: publicConfigSnapshot().proactive,
      calendar_name: config.calendar.calendarName || "默认日历",
      logs: db.listProactiveLogs(25),
      done_tasks: db.listTasks({ status: "done", limit: 15 }),
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/proactive/sync") {
    const syncRes = await proactiveAgent.syncRemindersStatus();
    const calRes = await proactiveAgent.syncTodayCalendar({ force: true });
    json(res, 200, {
      ok: true,
      sync: syncRes,
      calendar_count: calRes.events.length,
      calendar_error: calRes.error,
      plan: proactiveAgent.getPlan(),
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/proactive/events") {
    const payload = await readPayload(req);
    const ev = await proactiveAgent.createQuickCalendarEvent(payload);
    json(res, 200, { ok: true, event: ev, plan: proactiveAgent.getPlan() });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/review/calendar/calendars") {
    const calendars = await calendar.listCalendars();
    json(res, 200, { ok: true, calendars });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/proactive/notify") {
    const payload = await readPayload(req);
    const kind = String(payload.kind ?? "crunch_alert");
    const result = await proactiveAgent.sendAlert(kind, { force: true });
    json(res, 200, { ok: true, result });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/proactive/tasks") {
    const payload = await readPayload(req);
    const task = await proactiveAgent.createQuickTask(payload);
    json(res, 200, { ok: true, task, plan: proactiveAgent.getPlan() });
    return;
  }

  const taskMatch = url.pathname.match(/^\/api\/review\/proactive\/tasks\/([^/]+)$/);
  if (req.method === "PUT" && taskMatch) {
    const taskId = decodeURIComponent(taskMatch[1]);
    const payload = await readPayload(req);
    const updated = db.updateTask(taskId, {
      title: payload.title,
      due_at: payload.due_at,
      estimated_minutes: payload.estimated_minutes,
      status: payload.status,
    });
    if (!updated) {
      json(res, 404, { ok: false, error: "未找到该任务。" });
      return;
    }
    if (updated.status === "done" && updated.reminder_id) {
      await reminders
        .complete(updated.reminder_id, {
          listName: config.reminders.listName,
          title: updated.title,
        })
        .catch(() => {});
    }
    db.audit("task.updated", taskId, {
      estimated_minutes: updated.estimated_minutes,
      status: updated.status,
    });
    json(res, 200, { ok: true, task: updated, plan: proactiveAgent.getPlan() });
    return;
  }

  if (req.method === "PUT" && url.pathname === "/api/review/proactive/settings") {
    const payload = await readPayload(req);
    const p = {};
    if (typeof payload.enabled === "boolean") p.enabled = payload.enabled;
    if (typeof payload.desktop_notifications === "boolean") {
      p.desktop_notifications = payload.desktop_notifications;
    }
    if (typeof payload.use_ai_copy === "boolean") p.use_ai_copy = payload.use_ai_copy;
    if (typeof payload.morning_brief_time === "string") {
      p.morning_brief_time = payload.morning_brief_time;
    }
    if (typeof payload.evening_review_time === "string") {
      p.evening_review_time = payload.evening_review_time;
    }
    if (typeof payload.day_end_time === "string") p.day_end_time = payload.day_end_time;
    if (typeof payload.quiet_hours_start === "string") {
      p.quiet_hours_start = payload.quiet_hours_start;
    }
    if (typeof payload.quiet_hours_end === "string") {
      p.quiet_hours_end = payload.quiet_hours_end;
    }
    if (payload.crunch_check_minutes !== undefined) {
      p.crunch_check_minutes = Number(payload.crunch_check_minutes);
    }
    if (payload.buffer_minutes !== undefined) {
      p.buffer_minutes = Number(payload.buffer_minutes);
    }
    if (payload.default_estimated_minutes !== undefined) {
      p.default_estimated_minutes = Number(payload.default_estimated_minutes);
    }
    config = updateLocalConfig({ proactive: p });
    db.audit("proactive.settings_updated", null, p);
    json(res, 200, { ok: true, config: publicConfigSnapshot().proactive });
    return;
  }

  // ---- Finance & Weekly Digest Local API ----
  if (req.method === "GET" && url.pathname === "/api/review/finance/state") {
    json(res, 200, {
      ok: true,
      aggregate: financeService.computeWeeklyAggregate(),
      expenses: db.listExpenses(80),
      reports: db.listFinanceReports(8),
      merchant_rules: db.listMerchantRules(),
      bills_inbox_dir: config.finance.billsInboxDir,
      monthly_budget: config.finance.monthlyBudget,
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/finance/import") {
    const payload = await readPayload(req, MAX_UPLOAD_BODY_BYTES);
    if (!payload.file_base64 || !payload.filename) {
      json(res, 400, { ok: false, error: "缺少账单文件数据。" });
      return;
    }
    const buf = Buffer.from(String(payload.file_base64), "base64");
    const summary = financeService.importBillBuffer(buf, String(payload.filename));
    json(res, 200, { ok: true, summary });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/finance/scan-inbox") {
    const results = await financeService.scanBillsInbox();
    json(res, 200, { ok: true, results });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/finance/report") {
    const report = await financeService.generateWeeklyReport();
    json(res, 200, { ok: true, report });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/finance/expenses") {
    const payload = await readPayload(req);
    const amount = Number(payload.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      json(res, 400, { ok: false, error: "金额必须大于 0。" });
      return;
    }
    const exp = db.insertExpense({
      id: crypto.randomUUID(),
      occurred_at: payload.occurred_at || new Date().toISOString(),
      amount: Math.round(amount * 100) / 100,
      merchant: String(payload.merchant ?? "").trim(),
      category: String(payload.category ?? "其他").trim() || "其他",
      source: "manual-web",
      notes: String(payload.notes ?? "").trim(),
      direction: payload.direction === "income" ? "income" : "expense",
      platform: "manual",
      is_subscription: Boolean(payload.is_subscription),
    });
    json(res, 200, { ok: true, expense: exp });
    return;
  }

  const expMatch = url.pathname.match(/^\/api\/review\/finance\/expenses\/([^/]+)$/);
  if (expMatch && req.method === "PUT") {
    const id = decodeURIComponent(expMatch[1]);
    const payload = await readPayload(req);
    const updated = db.updateExpense(id, {
      category: payload.category,
      is_subscription: payload.is_subscription,
      notes: payload.notes,
    });
    if (!updated) {
      json(res, 404, { ok: false, error: "未找到该笔账单。" });
      return;
    }
    if (payload.remember_merchant && updated.merchant) {
      db.upsertMerchantRule(
        updated.merchant,
        updated.category,
        updated.is_subscription,
      );
    }
    json(res, 200, { ok: true, expense: updated });
    return;
  }

  if (expMatch && req.method === "DELETE") {
    const id = decodeURIComponent(expMatch[1]);
    db.markExpenseUndone(id);
    json(res, 200, { ok: true });
    return;
  }

  const expRestoreMatch = url.pathname.match(/^\/api\/review\/finance\/expenses\/([^/]+)\/restore$/);
  if (expRestoreMatch && req.method === "POST") {
    const id = decodeURIComponent(expRestoreMatch[1]);
    const restored = db.restoreExpense(id);
    if (!restored) {
      json(res, 404, { ok: false, error: "未找到该笔账单。" });
      return;
    }
    db.audit("finance.expense_restored", id, {});
    json(res, 200, { ok: true, expense: restored });
    return;
  }

  if (req.method === "PUT" && url.pathname === "/api/review/finance/budget") {
    const payload = await readPayload(req);
    config = updateLocalConfig({
      finance: { monthly_budget: Math.max(0, Number(payload.monthly_budget) || 0) },
    });
    json(res, 200, { ok: true, monthly_budget: config.finance.monthlyBudget });
    return;
  }

  // ---- Scripted Watchers Local API ----
  if (req.method === "GET" && url.pathname === "/api/review/watchers/state") {
    json(res, 200, {
      ok: true,
      watchers: db.listWatchers(),
      events: db.listWatcherEvents(30),
      capabilities: {
        scrapling_ready: Boolean(findScraplingBinary(config.tools?.scraplingPath)),
        agent_reach_ready: Boolean(findAgentReachBinary(config.tools?.agentReachPath)),
      },
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review/watchers") {
    const payload = await readPayload(req);
    const created = watcherEngine.createWatcher(payload);
    // Run an immediate baseline check so user sees status right away
    const check = await watcherEngine.checkWatcher(created.id);
    json(res, 200, { ok: true, watcher: check.watcher, check });
    return;
  }

  const watcherAction = url.pathname.match(
    /^\/api\/review\/watchers\/([^/]+)(?:\/(check|toggle))?$/,
  );
  if (watcherAction) {
    const wId = decodeURIComponent(watcherAction[1]);
    const act = watcherAction[2];
    if (req.method === "POST" && act === "check") {
      const resObj = await watcherEngine.checkWatcher(wId);
      json(res, 200, { ok: true, ...resObj });
      return;
    }
    if (req.method === "POST" && act === "toggle") {
      const cur = db.getWatcher(wId);
      if (!cur) {
        json(res, 404, { ok: false, error: "未找到该监控任务。" });
        return;
      }
      const updated = db.updateWatcher(wId, { enabled: !cur.enabled });
      json(res, 200, { ok: true, watcher: updated });
      return;
    }
    if (req.method === "DELETE" && !act) {
      db.deleteWatcher(wId);
      json(res, 200, { ok: true });
      return;
    }
  }

  json(res, 404, { ok: false, error: "Not found" });
}

const server = http.createServer(async (req, res) => {
  const requestStartedAt = Date.now();
  let requestPath = "/";
  res.on("finish", () => {
    console.log(
      `[request] ${req.method} ${requestPath} -> ${res.statusCode} (${Date.now() - requestStartedAt}ms)`,
    );
  });
  try {
    const url = new URL(req.url, `http://${req.headers.host ?? "localhost"}`);
    requestPath = url.pathname;

    if (req.method === "GET" && url.pathname === "/health") {
      json(res, 200, {
        ok: true,
        service: "personal-agent-mvp",
        version: "0.2.0",
        started_at: startedAt,
      });
      return;
    }

    // Local-only static workbench assets
    if (
      req.method === "GET" &&
      (url.pathname === "/assets/review.css" || url.pathname === "/assets/review.js")
    ) {
      const trust = isTrustedLocalReviewRequest(req, config.port);
      if (!trust.ok) {
        json(res, 403, { ok: false, error: trust.reason });
        return;
      }
      const filename = path.basename(url.pathname);
      const assetPath = path.join(PROJECT_ROOT, "public", filename);
      if (!fs.existsSync(assetPath)) {
        json(res, 404, { ok: false, error: "Asset not found" });
        return;
      }
      const buf = fs.readFileSync(assetPath);
      const contentType = filename.endsWith(".css")
        ? "text/css; charset=utf-8"
        : "application/javascript; charset=utf-8";
      res.writeHead(200, {
        "content-type": contentType,
        "content-length": buf.length,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      res.end(buf);
      return;
    }

    // Local-only /review Web Workbench
    if (
      req.method === "GET" &&
      (url.pathname === "/" || url.pathname === "/review")
    ) {
      const trust = isTrustedLocalReviewRequest(req, config.port);
      if (!trust.ok) {
        json(res, 403, {
          ok: false,
          error: trust.reason,
        });
        return;
      }
      html(res, 200, renderReviewPage());
      return;
    }

    if (url.pathname.startsWith("/api/review")) {
      await handleLocalReviewApi(req, res, url);
      return;
    }

    if (!url.pathname.startsWith("/v1/")) {
      json(res, 404, { ok: false, error: "Not found" });
      return;
    }
    if (!isPrivateOrLoopbackAddress(req.socket.remoteAddress)) {
      json(res, 403, {
        ok: false,
        error: "只允许本机、私有局域网和 Tailscale 私网地址访问。",
      });
      return;
    }
    if (!isAuthorized(req)) {
      json(res, 401, { ok: false, error: "Unauthorized" });
      return;
    }

    if (req.method === "GET" && url.pathname === "/v1/status") {
      json(res, 200, {
        ok: true,
        reminders_list: config.reminders.listName,
        cloud_enabled: config.privacy.cloudEnabled,
        cloud_require_confirmation: config.privacy.requireConfirmation,
        llm_model: config.llm.model,
        llm_ready: deepseek.isReady(),
        inbox: inboxWatcher.status(),
        vault: vault.stats(),
        stats: db.stats(),
        capabilities: {
          scrapling_ready: Boolean(findScraplingBinary(config.tools?.scraplingPath)),
          agent_reach_ready: Boolean(findAgentReachBinary(config.tools?.agentReachPath)),
        },
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/links/read") {
      const payload = await readPayload(req);
      const targetUrl = String(payload.url ?? "").trim();
      if (!targetUrl) {
        json(res, 400, { ok: false, error: "缺少要读取的链接 url。" });
        return;
      }
      const resObj = await runAgentReachRead(targetUrl, {
        binPath: config.tools?.agentReachPath || "",
        timeoutMs: 18000,
      });
      json(res, resObj.ok ? 200 : 422, resObj);
      return;
    }

    if (req.method === "GET" && url.pathname === "/v1/proactive/brief") {
      await proactiveAgent.syncRemindersStatus();
      await proactiveAgent.syncTodayCalendar({ force: true });
      json(res, 200, {
        ok: true,
        plan: proactiveAgent.getPlan(),
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/v1/finance/summary") {
      const days = Number(url.searchParams.get("days") ?? 7);
      json(res, 200, {
        ok: true,
        summary: db.getFinanceSummary(days),
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/finance/weekly-report") {
      const payload = await readPayload(req);
      const latestOnly = payload.refresh === false;
      const existing = latestOnly ? db.listFinanceReports(1)[0] : null;
      const report = existing || (await financeService.generateWeeklyReport());
      json(res, 200, { ok: true, report });
      return;
    }

    if (req.method === "GET" && url.pathname === "/v1/watchers") {
      json(res, 200, {
        ok: true,
        watchers: db.listWatchers(),
        recent_events: db.listWatcherEvents(10),
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/watchers") {
      const payload = await readPayload(req);
      const created = watcherEngine.createWatcher(payload);
      const check = await watcherEngine.checkWatcher(created.id);
      json(res, 200, { ok: true, watcher: check.watcher });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/watchers/check") {
      const payload = await readPayload(req);
      if (payload.watcher_id) {
        const r = await watcherEngine.checkWatcher(String(payload.watcher_id));
        json(res, 200, { ok: true, result: r });
      } else {
        const all = db.listWatchers().filter((w) => w.enabled);
        const results = [];
        for (const w of all) {
          results.push(await watcherEngine.checkWatcher(w.id));
        }
        json(res, 200, { ok: true, checked: results.length, results });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/wechat/direct-todo") {
      const payload = await readPayload(req);
      const task = await proactiveAgent.createQuickTask({
        title: payload.title,
        due_at: payload.due_at || null,
        remind_at: payload.remind_at || null,
        estimated_minutes: payload.estimated_minutes || config.proactive.defaultEstimatedMinutes,
        priority: payload.priority ?? 0,
        notes: payload.notes || "",
        source: "wechat-direct",
      });
      const action = db.insertWechatAction({
        id: crypto.randomUUID(),
        action_type: "todo",
        target_id: task.id,
        external_id: task.reminder_id,
        summary: `待办：${task.title}（预计${task.estimated_minutes}分钟）`,
        marker: `task-${task.id}:0`,
      });
      json(res, 200, {
        ok: true,
        action_id: action.id,
        task,
        undo_hint: "如需撤销，直接回复「撤销」即可删除这条提醒。",
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/wechat/direct-calendar") {
      const payload = await readPayload(req);
      const ev = await proactiveAgent.createQuickCalendarEvent({
        title: payload.title,
        start_at: payload.start_at,
        end_at: payload.end_at || null,
        all_day: Boolean(payload.all_day),
        location: payload.location || "",
        calendar: payload.calendar || "",
        notes: payload.notes || "来源：微信亲口安排日程",
      });
      const action = db.insertWechatAction({
        id: crypto.randomUUID(),
        action_type: "calendar",
        target_id: ev.id,
        external_id: ev.event_id,
        summary: `日程：${ev.title} (${ev.start_at})`,
        marker: `cal-${ev.id}`,
      });
      json(res, 200, {
        ok: true,
        action_id: action.id,
        event: ev,
        undo_hint: "如需撤销，直接回复「撤销」即可从 Apple 日历删除。",
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/wechat/direct-expense") {
      const payload = await readPayload(req);
      const amount = Number(payload.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        json(res, 400, { ok: false, error: "记账金额必须大于 0。" });
        return;
      }
      const expId = crypto.randomUUID();
      const expense = db.insertExpense({
        id: expId,
        occurred_at: payload.occurred_at || new Date().toISOString(),
        amount: Math.round(amount * 100) / 100,
        currency: payload.currency || "CNY",
        merchant: String(payload.merchant ?? "").trim(),
        category: String(payload.category ?? "其他").trim() || "其他",
        account_label: String(payload.account_label ?? "").trim(),
        source: "wechat-direct",
        notes: String(payload.notes ?? "").trim(),
      });
      const action = db.insertWechatAction({
        id: crypto.randomUUID(),
        action_type: "expense",
        target_id: expId,
        summary: `记账：¥${expense.amount} ${expense.merchant || expense.category}`,
      });
      db.audit("wechat.direct_expense", expId, { amount: expense.amount, category: expense.category });
      json(res, 200, {
        ok: true,
        action_id: action.id,
        expense,
        undo_hint: "如需撤销，直接回复「撤销」即可删除这笔记账。",
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/wechat/complete-todo") {
      const payload = await readPayload(req);
      const openTasks = db.listTasks({ status: "open", limit: 100 });
      let target = null;
      if (payload.task_id) {
        target = openTasks.find((t) => t.id === payload.task_id) || null;
      } else if (payload.title_keyword) {
        const kw = String(payload.title_keyword).trim().toLowerCase();
        target = openTasks.find((t) => t.title.toLowerCase().includes(kw)) || null;
      }
      if (!target) {
        json(res, 404, { ok: false, error: "未在未完成待办中找到匹配的任务。" });
        return;
      }
      const updated = db.updateTask(target.id, { status: "done" });
      let reminderCompleted = false;
      if (updated?.reminder_id) {
        const comp = await reminders
          .complete(updated.reminder_id, {
            listName: config.reminders.listName,
            title: updated.title,
          })
          .catch(() => ({ ok: false }));
        reminderCompleted = Boolean(comp?.ok);
      }
      db.audit("wechat.complete_todo", target.id, {
        title: target.title,
        reminder_completed: reminderCompleted,
      });
      json(res, 200, { ok: true, task: updated, reminder_completed: reminderCompleted });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/wechat/undo-last") {
      const payload = await readPayload(req);
      const action = db.getLatestActiveWechatAction(payload.action_id || null);
      if (!action) {
        json(res, 404, { ok: false, error: "没有可撤销的最近微信写入动作。" });
        return;
      }
      if (action.action_type === "todo") {
        if (action.external_id) {
          const existing = await reminders.get(action.external_id);
          const notes = existing?.reminder?.notes ?? "";
          if (!action.marker || notes.includes(`[personal-agent-id:${action.marker}]`)) {
            await reminders.delete(action.external_id);
          }
        }
        db.updateTask(action.target_id, { status: "undone" });
      } else if (action.action_type === "calendar") {
        if (action.external_id) {
          const existing = await calendar.getEvent(action.external_id);
          const notes = existing?.event?.notes ?? "";
          if (!action.marker || notes.includes(`[personal-agent-id:${action.marker}]`)) {
            await calendar.deleteEvent(action.external_id);
          }
        }
        db.markCalendarEventUndone(action.target_id);
        await proactiveAgent.syncTodayCalendar({ force: true });
      } else if (action.action_type === "expense") {
        db.markExpenseUndone(action.target_id);
      }
      db.markWechatActionUndone(action.id);
      db.audit("wechat.undo", action.target_id, { action_type: action.action_type, action_id: action.id });
      json(res, 200, {
        ok: true,
        undone: {
          action_id: action.id,
          action_type: action.action_type,
          summary: action.summary,
        },
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/wechat/queue-review") {
      const payload = await readPayload(req, MAX_UPLOAD_BODY_BYTES);
      const allowedImageRoots = [
        path.join(os.homedir(), ".hermes"),
        os.tmpdir(),
        "/private/tmp",
        config.inbox.icloudDir,
      ];
      let imagePath = null;
      if (payload.image_path) {
        try {
          imagePath = validateAllowedImagePath(payload.image_path, allowedImageRoots);
        } catch (err) {
          json(res, 400, { ok: false, error: err.message });
          return;
        }
      }
      const imageBuffer = payload.image_base64
        ? Buffer.from(String(payload.image_base64), "base64")
        : null;
      const resObj = await triageService.ingestItem({
        text: String(payload.text ?? ""),
        imagePath,
        imageBuffer,
        imageExt: String(payload.image_ext ?? ".png"),
        source: String(payload.source ?? "wechat-forward"),
      });
      json(res, 200, {
        ok: true,
        review_item_id: resObj.item.id,
        status: resObj.item.status,
        blocked_l0: resObj.item.blocked_l0,
        category: resObj.item.ai_category,
        confidence: resObj.item.ai_confidence,
        summary: resObj.item.ai_summary,
        review_url: `http://127.0.0.1:${config.port}/review`,
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/inbox") {
      const payload = await readPayload(req, MAX_UPLOAD_BODY_BYTES);
      const imageBuffer = payload.image_base64
        ? Buffer.from(String(payload.image_base64), "base64")
        : null;
      const resObj = await triageService.ingestItem({
        text: String(payload.text ?? ""),
        imageBuffer,
        imageExt: String(payload.image_ext ?? ".png"),
        source: String(payload.source ?? "v1-inbox"),
        capturedAt: payload.captured_at || new Date().toISOString(),
        idempotencyKey: payload.idempotency_key || null,
      });
      json(res, 200, {
        ok: true,
        deduplicated: resObj.deduplicated,
        review_item_id: resObj.item.id,
        status: resObj.item.status,
        category: resObj.item.ai_category,
        confidence: resObj.item.ai_confidence,
        summary: resObj.item.ai_summary,
        blocked_l0: resObj.item.blocked_l0,
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/suggest") {
      const payload = await readPayload(req);
      json(res, 200, await suggest(payload));
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/capture") {
      const payload = await readPayload(req);
      if (payload.dry_run === true) {
        json(res, 200, await suggest(payload));
        return;
      }
      const response = await capture(payload);
      json(res, response.ok ? 200 : 422, response);
      return;
    }

    if (req.method === "POST" && url.pathname === "/v1/undo") {
      const payload = await readPayload(req);
      if (!payload.capture_id) {
        json(res, 400, { ok: false, error: "capture_id is required" });
        return;
      }
      const response = await undoCapture(String(payload.capture_id));
      json(res, response.ok ? 200 : 409, response);
      return;
    }

    json(res, 404, { ok: false, error: "Not found" });
  } catch (error) {
    console.error(`[error] ${error.name}: ${error.message}`);
    json(res, 500, { ok: false, error: error.message });
  }
});

server.on("error", (error) => {
  console.error(`[server] ${error.message}`);
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  console.log(
    `Personal Agent Core v0.2 listening on http://${config.host}:${config.port}`,
  );
  console.log(`Local Review Workbench: http://127.0.0.1:${config.port}/review`);
  console.log(`Reminders list: ${config.reminders.listName}`);
  console.log(
    `Privacy: level=${config.privacy.level}, cloud=${config.privacy.cloudEnabled ? "enabled" : "disabled"}, model=${config.llm.model}`,
  );
  inboxWatcher.start();
  proactiveAgent.start();
  financeService.startWatcher();
  watcherEngine.start();
});

function shutdown() {
  inboxWatcher.stop();
  proactiveAgent.stop();
  financeService.stopWatcher();
  watcherEngine.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
