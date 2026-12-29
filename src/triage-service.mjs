import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fallbackLocalTriage } from "./deepseek.mjs";
import { enrichTextWithLinks } from "./link-enricher.mjs";
import { runLocalVisionOCR } from "./ocr.mjs";
import { restorePlaceholders, sanitizeForCloud } from "./redaction.mjs";

const ALLOWED_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".heic", ".webp"]);

export class TriageService {
  constructor({ getConfig, db, vault, memory, deepseek, reminders, calendar = null }) {
    this.getConfig = getConfig;
    this.db = db;
    this.vault = vault;
    this.memory = memory;
    this.deepseek = deepseek;
    this.reminders = reminders;
    this.calendar = calendar;
    this.imagesDir = path.join(this.getConfig().dataDir, "images");
    fs.mkdirSync(this.imagesDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.imagesDir, 0o700);
  }

  saveLocalImage(sourceImagePath, itemId) {
    if (!sourceImagePath || !fs.existsSync(sourceImagePath)) return null;
    const ext = path.extname(sourceImagePath).toLowerCase() || ".png";
    const safeExt = ALLOWED_IMAGE_EXTS.has(ext) ? ext : ".png";
    const fileName = `${itemId}${safeExt}`;
    const destPath = path.join(this.imagesDir, fileName);
    fs.copyFileSync(sourceImagePath, destPath);
    fs.chmodSync(destPath, 0o600);
    return fileName;
  }

  saveImageBuffer(buffer, ext, itemId) {
    const safeExt = ALLOWED_IMAGE_EXTS.has(ext.toLowerCase())
      ? ext.toLowerCase()
      : ".png";
    const fileName = `${itemId}${safeExt}`;
    const destPath = path.join(this.imagesDir, fileName);
    fs.writeFileSync(destPath, buffer, { mode: 0o600 });
    fs.chmodSync(destPath, 0o600);
    return fileName;
  }

  resolveImagePath(relPath) {
    if (!relPath) return null;
    const base = path.basename(String(relPath));
    const full = path.join(this.imagesDir, base);
    return fs.existsSync(full) ? full : null;
  }

  async runTriageEngine({ rawText, source, capturedAt }) {
    const cfg = this.getConfig();
    const vaultData = this.vault.load();
    const sanitized = sanitizeForCloud(rawText, {
      vault: vaultData,
      level: cfg.privacy.level,
    });

    if (sanitized.blockedL0) {
      const local = fallbackLocalTriage(sanitized.text, {
        blockedL0: true,
        l0Reasons: sanitized.l0Reasons,
        source,
      });
      return { sanitized, triage: local, status: "l0_blocked" };
    }

    if (!sanitized.text.trim()) {
      const empty = fallbackLocalTriage("", { source });
      return { sanitized, triage: empty, status: "pending" };
    }

    if (this.deepseek.isReady()) {
      try {
        const entitiesMd = this.memory.readEntities();
        const rulesMd = this.memory.readRules();
        const episodes = this.memory.retrieveSimilarEpisodes(
          sanitized.text,
          source,
          4,
        );
        const triage = await this.deepseek.triage({
          redactedText: sanitized.text,
          source,
          capturedAt,
          entitiesMd,
          rulesMd,
          episodes,
        });
        return { sanitized, triage, status: "pending" };
      } catch (error) {
        const fallback = fallbackLocalTriage(sanitized.text, { source });
        fallback.engine = "local_fallback_error";
        fallback.reason = `DeepSeek 调用失败已降级本地处理：${error.message}`;
        return { sanitized, triage: fallback, status: "pending" };
      }
    }

    const local = fallbackLocalTriage(sanitized.text, { source });
    return { sanitized, triage: local, status: "pending" };
  }

  async ingestItem({
    text = "",
    imagePath = null,
    imageBuffer = null,
    imageExt = ".png",
    source = "unknown",
    capturedAt = new Date().toISOString(),
    idempotencyKey = null,
  }) {
    if (idempotencyKey) {
      const existing = this.db.getReviewItemByKey(idempotencyKey);
      if (existing) {
        return { item: existing, deduplicated: true };
      }
    }

    const id = crypto.randomUUID();
    let imageRelPath = null;
    if (imagePath) {
      imageRelPath = this.saveLocalImage(imagePath, id);
    } else if (imageBuffer) {
      imageRelPath = this.saveImageBuffer(imageBuffer, imageExt, id);
    }

    let rawText = String(text ?? "").trim();
    if (!rawText && imageRelPath) {
      const fullImg = this.resolveImagePath(imageRelPath);
      const ocr = await runLocalVisionOCR(
        this.getConfig().ocr.helperPath,
        fullImg,
      );
      if (ocr.ok && ocr.text.trim()) {
        rawText = ocr.text.trim();
      } else {
        rawText = `[本地图片离线 OCR 未识别到文字：${ocr.error || "空白图片"}]`;
      }
    }

    // Optional read-only social/platform link enrichment via Agent Reach (skip if already L0-sensitive)
    const cfg = this.getConfig();
    if (
      rawText &&
      cfg.tools?.agentReachEnabled !== false &&
      !sanitizeForCloud(rawText, { vault: this.vault.load(), level: cfg.privacy.level }).blockedL0
    ) {
      try {
        const enriched = await enrichTextWithLinks(rawText, {
          enabled: true,
          binPath: cfg.tools?.agentReachPath || "",
          timeoutMs: 15000,
        });
        if (enriched.enriched.length > 0) {
          rawText = enriched.text;
        }
      } catch {
        // never block ingestion on optional link enrichment failure
      }
    }

    const { sanitized, triage, status } = await this.runTriageEngine({
      rawText,
      source,
      capturedAt,
    });

    const item = this.db.insertReviewItem({
      id,
      captured_at: capturedAt,
      source,
      idempotency_key: idempotencyKey,
      status,
      raw_text: rawText,
      redacted_text: sanitized.text,
      redaction_findings: sanitized.findings,
      redaction_map: sanitized.mapping,
      privacy_level: this.getConfig().privacy.level,
      blocked_l0: sanitized.blockedL0,
      l0_reasons: sanitized.l0Reasons,
      image_rel_path: imageRelPath,
      ai_engine: triage.engine,
      ai_category: triage.category,
      ai_summary: triage.summary,
      ai_confidence: triage.confidence,
      ai_reason: triage.reason,
      ai_question: triage.question,
      ai_suggested_rule: triage.suggested_rule,
      ai_payload: {
        tasks: triage.tasks ?? [],
        event: triage.event ?? null,
        expense: triage.expense ?? null,
        usage: triage.usage ?? null,
      },
    });

    this.db.audit("review.ingested", id, {
      source,
      engine: triage.engine,
      category: triage.category,
      confidence: triage.confidence,
      blocked_l0: sanitized.blockedL0,
      redaction_findings: sanitized.findings,
      has_image: Boolean(imageRelPath),
    });

    return { item, deduplicated: false };
  }

  async reanalyzeItem(id) {
    const existing = this.db.getReviewItem(id);
    if (!existing) throw new Error("未找到该待审核条目。");
    // Optional read-only social/platform link enrichment via Agent Reach (skip if already L0-sensitive)
    const cfg = this.getConfig();
    if (
      rawText &&
      cfg.tools?.agentReachEnabled !== false &&
      !sanitizeForCloud(rawText, { vault: this.vault.load(), level: cfg.privacy.level }).blockedL0
    ) {
      try {
        const enriched = await enrichTextWithLinks(rawText, {
          enabled: true,
          binPath: cfg.tools?.agentReachPath || "",
          timeoutMs: 15000,
        });
        if (enriched.enriched.length > 0) {
          rawText = enriched.text;
        }
      } catch {
        // never block ingestion on optional link enrichment failure
      }
    }

    const { sanitized, triage, status } = await this.runTriageEngine({
      rawText: existing.raw_text,
      source: existing.source,
      capturedAt: existing.captured_at,
    });
    const updated = this.db.updateReviewItemAI(id, {
      status,
      redacted_text: sanitized.text,
      redaction_findings: sanitized.findings,
      redaction_map: sanitized.mapping,
      blocked_l0: sanitized.blockedL0,
      l0_reasons: sanitized.l0Reasons,
      ai_engine: triage.engine,
      ai_category: triage.category,
      ai_summary: triage.summary,
      ai_confidence: triage.confidence,
      ai_reason: triage.reason,
      ai_question: triage.question,
      ai_suggested_rule: triage.suggested_rule,
      ai_payload: {
        tasks: triage.tasks ?? [],
        event: triage.event ?? null,
        expense: triage.expense ?? null,
        usage: triage.usage ?? null,
      },
    });
    this.db.audit("review.reanalyzed", id, {
      engine: triage.engine,
      category: triage.category,
      confidence: triage.confidence,
      blocked_l0: sanitized.blockedL0,
    });
    return updated;
  }

  async approveItem(id, decision = {}) {
    const item = this.db.getReviewItem(id);
    if (!item) throw new Error("未找到该待审核条目。");
    if (item.status === "approved") {
      return { item, alreadyApproved: true };
    }

    const cfg = this.getConfig();
    const category = ["todo", "calendar", "expense", "memo", "ignore"].includes(
      decision.category,
    )
      ? decision.category
      : item.ai_category;
    const summary = String(decision.summary ?? item.ai_summary ?? "").trim();
    const userNote = String(decision.user_note ?? "").trim();
    const tasksInput = Array.isArray(decision.tasks)
      ? decision.tasks
      : item.ai_payload?.tasks ?? [];
    const eventInput =
      decision.event !== undefined
        ? decision.event
        : item.ai_payload?.event ?? null;
    const expenseInput =
      decision.expense !== undefined
        ? decision.expense
        : item.ai_payload?.expense ?? null;

    const createdReminders = [];
    let createdCalendarEvent = null;
    let expenseId = null;

    if (category === "todo") {
      const defaultEst = cfg.proactive?.defaultEstimatedMinutes ?? 30;
      const bufferMin = cfg.proactive?.bufferMinutes ?? 15;
      const normalizedTasks = tasksInput
        .map((t) => {
          const estNum = Number(t?.estimated_minutes);
          const estimated_minutes =
            Number.isFinite(estNum) && estNum > 0
              ? Math.max(5, Math.min(1440, Math.round(estNum)))
              : defaultEst;
          const due_at = t?.due_at || null;
          let remind_at = t?.remind_at || null;
          // Auto backward-schedule reminder if due_at exists but remind_at is empty
          if (due_at && !remind_at) {
            const dueMs = new Date(due_at).getTime();
            const startMs = dueMs - (estimated_minutes + bufferMin) * 60000;
            if (Number.isFinite(startMs) && startMs > Date.now()) {
              remind_at = new Date(startMs).toISOString();
            }
          }
          const baseNotes = restorePlaceholders(
            String(t?.notes ?? "").trim() ||
              `来源：${item.source}；经人工审核批准。`,
            item.redaction_map,
          );
          return {
            title: restorePlaceholders(
              String(t?.title ?? "").trim(),
              item.redaction_map,
            ).slice(0, 300),
            due_at,
            remind_at,
            estimated_minutes,
            priority: Number(t?.priority ?? 0) || 0,
            notes: `${baseNotes}\n[预计耗时: ${estimated_minutes}分钟]`,
          };
        })
        .filter((t) => t.title.length > 0);

      if (normalizedTasks.length === 0) {
        throw new Error("转为待办时至少需要填写 1 条任务标题。");
      }

      await this.reminders.ensureList(cfg.reminders.listName);
      try {
        for (let idx = 0; idx < normalizedTasks.length; idx += 1) {
          const task = normalizedTasks[idx];
          const marker = `review-${id}:${idx}`;
          const created = await this.reminders.create(
            cfg.reminders.listName,
            task,
            marker,
          );
          createdReminders.push({
            reminder_id: created.reminder_id,
            title: created.title,
            list_name: created.list_name,
            marker,
            estimated_minutes: task.estimated_minutes,
          });
          this.db.insertTask({
            id: crypto.randomUUID(),
            title: created.title,
            due_at: task.due_at,
            remind_at: task.remind_at,
            estimated_minutes: task.estimated_minutes,
            priority: task.priority,
            status: "open",
            reminder_id: created.reminder_id,
            review_item_id: id,
            source: item.source,
            notes: task.notes,
          });
        }
      } catch (error) {
        for (const r of createdReminders) {
          try {
            await this.reminders.delete(r.reminder_id);
          } catch {
            // best-effort rollback
          }
        }
        this.db.markTasksUndoneByReviewItem(id);
        throw new Error(`写入 Apple 提醒事项失败：${error.message}`);
      }
    } else if (category === "calendar") {
      const evTitle = restorePlaceholders(
        String(eventInput?.title ?? summary ?? "").trim(),
        item.redaction_map,
      ).slice(0, 200);
      const startAt = eventInput?.start_at;
      if (!evTitle || !startAt) {
        throw new Error("写入日历时必须填写日程标题和开始时间。");
      }
      const startMs = new Date(startAt).getTime();
      if (Number.isNaN(startMs)) {
        throw new Error("无效的日程开始时间。");
      }
      const endAt =
        eventInput?.end_at && !Number.isNaN(new Date(eventInput.end_at).getTime())
          ? eventInput.end_at
          : new Date(startMs + 60 * 60000).toISOString();
      const location = restorePlaceholders(
        String(eventInput?.location ?? "").trim(),
        item.redaction_map,
      ).slice(0, 200);
      const evNotes = restorePlaceholders(
        String(eventInput?.notes ?? "").trim() ||
          `来源：${item.source}；经人工审核批准。`,
        item.redaction_map,
      );
      const marker = `review-cal-${id}`;
      let appleEventId = null;
      let calendarTitle = cfg.calendar?.calendarName || "默认日历";

      if (this.calendar) {
        const created = await this.calendar.createEvent({
          calendar: cfg.calendar?.calendarName || "",
          title: evTitle,
          start_at: new Date(startMs).toISOString(),
          end_at: new Date(endAt).toISOString(),
          all_day: Boolean(eventInput?.all_day),
          location,
          notes: evNotes,
          agent_id: marker,
        });
        appleEventId = created.event_id;
        calendarTitle = created.calendar_title || calendarTitle;
      }

      createdCalendarEvent = this.db.insertCalendarEvent({
        id: crypto.randomUUID(),
        title: evTitle,
        start_at: new Date(startMs).toISOString(),
        end_at: new Date(endAt).toISOString(),
        all_day: Boolean(eventInput?.all_day),
        location,
        calendar_name: calendarTitle,
        event_id: appleEventId,
        review_item_id: id,
        source: item.source,
        notes: evNotes,
      });
    } else if (category === "expense") {
      const amount = Number(expenseInput?.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("记录账单时必须填写大于 0 的金额。");
      }
      expenseId = crypto.randomUUID();
      this.db.insertExpense({
        id: expenseId,
        occurred_at: expenseInput.occurred_at || item.captured_at,
        amount: Math.round(amount * 100) / 100,
        currency: expenseInput.currency || "CNY",
        merchant: restorePlaceholders(
          String(expenseInput.merchant ?? "").trim(),
          item.redaction_map,
        ),
        category: String(expenseInput.category ?? "其他").trim() || "其他",
        account_label: String(expenseInput.account_label ?? "").trim(),
        source: item.source,
        review_item_id: id,
        notes: restorePlaceholders(
          String(expenseInput.notes ?? summary).trim(),
          item.redaction_map,
        ),
      });
    }

    const nextStatus = category === "ignore" ? "rejected" : "approved";
    const finalPayload = {
      category,
      summary,
      tasks: category === "todo" ? tasksInput : [],
      event: category === "calendar" ? eventInput : null,
      expense: category === "expense" ? expenseInput : null,
      user_note: userNote,
    };

    const updated = this.db.updateReviewItemDecision(id, {
      status: nextStatus,
      final_payload: finalPayload,
      reminder_ids: createdReminders,
      expense_id: expenseId,
    });

    // Check if user corrected AI's category or title/amount to weight episodic memory.
    const aiFirstTitle = item.ai_payload?.tasks?.[0]?.title ?? "";
    const finalFirstTitle = finalPayload.tasks?.[0]?.title ?? "";
    const wasCorrected =
      category !== item.ai_category ||
      (category === "todo" && aiFirstTitle !== finalFirstTitle) ||
      Boolean(userNote);

    if (!item.blocked_l0) {
      this.memory.recordEpisode({
        reviewItemId: id,
        source: item.source,
        redactedText: item.redacted_text,
        aiCategory: item.ai_category,
        finalCategory: category,
        finalSummary: summary || finalFirstTitle,
        finalPayload,
        userNote,
        wasCorrected,
      });
    }

    let ruleAdded = false;
    if (decision.remember_rule && String(decision.rule_text ?? "").trim()) {
      ruleAdded = this.memory.appendRule(decision.rule_text);
    }

    this.db.audit(`review.${nextStatus}`, id, {
      category,
      reminders_created: createdReminders.length,
      expense_id: expenseId,
      was_corrected: wasCorrected,
      rule_added: ruleAdded,
    });

    return {
      item: updated,
      createdReminders,
      createdCalendarEvent,
      expenseId,
      ruleAdded,
    };
  }

  async rollbackItem(id) {
    const item = this.db.getReviewItem(id);
    if (!item) throw new Error("未找到该条目。");
    const undoneReminders = [];
    const undoneCalendarEvents = [];
    const skipped = [];

    for (const r of item.reminder_ids ?? []) {
      try {
        const existing = await this.reminders.get(r.reminder_id);
        const notes = existing.reminder?.notes ?? "";
        const expectedMarker = `[personal-agent-id:${r.marker}]`;
        if (!notes.includes(expectedMarker)) {
          skipped.push({
            reminder_id: r.reminder_id,
            reason: "提醒正文中的 Agent 标记已变化，拒绝删除。",
          });
          continue;
        }
        await this.reminders.delete(r.reminder_id);
        undoneReminders.push(r);
      } catch (error) {
        skipped.push({ reminder_id: r.reminder_id, reason: error.message });
      }
    }

    const calEvents = this.db.listCalendarEventsByReviewItem(id);
    for (const ev of calEvents) {
      if (ev.event_id && this.calendar) {
        try {
          const existing = await this.calendar.getEvent(ev.event_id);
          const notes = existing?.event?.notes ?? "";
          if (!notes.includes(`[personal-agent-id:review-cal-${id}]`)) {
            skipped.push({
              event_id: ev.event_id,
              reason: "日历事件中的 Agent 标记已变化，拒绝删除。",
            });
            continue;
          }
          await this.calendar.deleteEvent(ev.event_id);
          this.db.markCalendarEventUndone(ev.id);
          undoneCalendarEvents.push(ev);
        } catch (error) {
          skipped.push({ event_id: ev.event_id, reason: error.message });
        }
      } else {
        this.db.markCalendarEventUndone(ev.id);
        undoneCalendarEvents.push(ev);
      }
    }

    if (item.expense_id) {
      this.db.markExpenseUndone(item.expense_id);
    }
    this.db.markTasksUndoneByReviewItem(id);

    const updated = this.db.updateReviewItemDecision(id, {
      status: "undone",
      reminder_ids: [],
    });

    this.db.audit("review.rollback", id, {
      undone_reminders: undoneReminders.length,
      undone_calendar_events: undoneCalendarEvents.length,
      skipped: skipped.length,
      undone_expense: Boolean(item.expense_id),
    });

    return { item: updated, undoneReminders, undoneCalendarEvents, skipped };
  }

  cleanupOldImages() {
    const days = this.getConfig().privacy.keepImagesDays || 7;
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const oldRows = this.db.listOldReviewedImages(cutoff);
    let removed = 0;
    for (const row of oldRows) {
      const full = this.resolveImagePath(row.image_rel_path);
      if (full && fs.existsSync(full)) {
        try {
          fs.rmSync(full);
        } catch {
          // ignore
        }
      }
      this.db.clearReviewItemImage(row.id);
      removed += 1;
    }
    return removed;
  }
}
