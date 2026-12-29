import crypto from "node:crypto";
import { spawn } from "node:child_process";
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { isPrivateOrLoopbackAddress } from "./network.mjs";
import { sendMacNotification } from "./proactive.mjs";

const MAX_WATCH_BODY_BYTES = 2 * 1024 * 1024; // 2MB hard cap
const MAX_REDIRECTS = 3;
const ALLOWED_ENGINES = new Set(["fetch", "scrapling_get", "scrapling_fetch"]);

export function findScraplingBinary(configuredPath = "") {
  const candidates = [
    configuredPath,
    path.join(os.homedir(), ".local", "venvs", "personal-agent-scrapling", "bin", "scrapling"),
    path.join(os.homedir(), ".local", "bin", "scrapling"),
    "/opt/homebrew/bin/scrapling",
    "/usr/local/bin/scrapling",
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  return null;
}

export function fetchWithScraplingCli(
  url,
  { mode = "get", cssSelector = "", binPath = "", timeoutMs = 35000 } = {},
) {
  const resolvedBin = findScraplingBinary(binPath);
  if (!resolvedBin) {
    return Promise.reject(
      new Error("未检测到本机 Scrapling 运行环境，请先安装 scrapling[all] 或改用标准 HTTP 引擎。"),
    );
  }
  const tmpFile = path.join(os.tmpdir(), `pa-watch-${crypto.randomUUID()}.txt`);
  const subcmd = mode === "fetch" ? "fetch" : "get";
  const args = ["extract", subcmd, url, tmpFile, "--ai-targeted"];
  if (subcmd === "fetch") {
    args.push("--network-idle", "--timeout", String(Math.min(45000, timeoutMs)));
  } else {
    args.push("--timeout", String(Math.max(5, Math.round(timeoutMs / 1000))));
  }
  if (cssSelector) {
    args.push("-s", String(cssSelector));
  }

  return new Promise((resolve, reject) => {
    const child = spawn(resolvedBin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, SCRAPLING_INTERNAL_REQUESTS: "0" },
    });
    let stderr = "";
    let settled = false;
    const cleanup = () => {
      try {
        if (fs.existsSync(tmpFile)) fs.rmSync(tmpFile, { force: true });
      } catch {
        // ignore
      }
    };
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(val);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      cleanup();
      finish(reject, new Error("Scrapling 抓取超时"));
    }, timeoutMs + 5000);

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d) => {
      if (stderr.length < 32 * 1024) stderr += d;
    });
    child.on("error", (err) => {
      cleanup();
      finish(reject, err);
    });
    child.on("close", (code) => {
      try {
        if (code !== 0 || !fs.existsSync(tmpFile)) {
          finish(
            reject,
            new Error(`Scrapling 抓取失败（退出码 ${code}）：${stderr.trim().slice(0, 220)}`),
          );
          return;
        }
        const stat = fs.statSync(tmpFile);
        if (stat.size > MAX_WATCH_BODY_BYTES) {
          finish(reject, new Error("Scrapling 返回正文超过 2MB 限制。"));
          return;
        }
        const content = fs.readFileSync(tmpFile, "utf8");
        finish(resolve, content);
      } catch (err) {
        finish(reject, err);
      } finally {
        cleanup();
      }
    });
  });
}

export async function assertPublicWatchTarget(rawUrl, dnsLookupFn = dns.lookup) {
  const safeUrl = validatePublicWatchUrl(rawUrl);
  const parsed = new URL(safeUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    if (isPrivateOrLoopbackAddress(host)) {
      throw new Error("安全策略禁止监控本机或内网 IP。");
    }
    return safeUrl;
  }
  const records = await dnsLookupFn(host, { all: true });
  const list = Array.isArray(records) ? records : records ? [records] : [];
  if (list.length === 0) {
    throw new Error(`无法解析目标域名：${host}`);
  }
  for (const rec of list) {
    const ip = typeof rec === "string" ? rec : rec?.address;
    if (!ip || isPrivateOrLoopbackAddress(ip)) {
      throw new Error(`安全策略拦截：域名 ${host} 解析到内网或本机地址。`);
    }
  }
  return safeUrl;
}

async function readResponseTextWithLimit(res, maxBytes = MAX_WATCH_BODY_BYTES) {
  const contentLen = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    throw new Error(`目标页面体积超过 ${Math.round(maxBytes / 1024 / 1024)}MB 限制。`);
  }
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`目标页面体积超过 ${Math.round(maxBytes / 1024 / 1024)}MB 限制。`);
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  const raw = await res.text();
  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    throw new Error(`目标页面体积超过 ${Math.round(maxBytes / 1024 / 1024)}MB 限制。`);
  }
  return raw;
}

export function validatePublicWatchUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? "").trim());
  } catch {
    throw new Error("无效的监控网址 URL。");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("仅支持 http:// 或 https:// 公开网页。");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    isPrivateOrLoopbackAddress(host)
  ) {
    throw new Error("安全策略禁止监控本机或内网地址。");
  }
  return parsed.toString();
}

export function stripHtmlToText(html) {
  return String(html ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function evaluateWatchSnapshot(watcher, plainText) {
  const cfg = watcher.config ?? {};
  const kind = watcher.kind;
  const text = String(plainText ?? "");

  if (kind === "url_keyword") {
    const keyword = String(cfg.keyword ?? "").trim();
    if (!keyword) throw new Error("关键词监控缺少 keyword 配置。");
    const mode = cfg.mode === "disappear" ? "disappear" : "appear";
    const found = text.toLowerCase().includes(keyword.toLowerCase());
    const conditionMet = mode === "appear" ? found : !found;
    const prevValue = watcher.last_value;
    const curValue = found ? "found" : "absent";
    // Alert only on transition to conditionMet (or first time if already met on appear)
    const triggered =
      conditionMet &&
      (prevValue === null || prevValue === undefined
        ? mode === "appear"
        : prevValue !== curValue);

    let snippet = "";
    if (found) {
      const idx = text.toLowerCase().indexOf(keyword.toLowerCase());
      snippet = text.slice(Math.max(0, idx - 30), Math.min(text.length, idx + keyword.length + 50));
    }
    return {
      status: found ? `命中「${keyword}」` : `未出现「${keyword}」`,
      value: curValue,
      hash: crypto.createHash("sha256").update(curValue).digest("hex").slice(0, 16),
      triggered,
      summary: triggered
        ? mode === "appear"
          ? `盯梢命中：页面已出现关键词「${keyword}」`
          : `盯梢命中：关键词「${keyword}」已从页面消失`
        : "",
      detail: snippet || text.slice(0, 120),
    };
  }

  if (kind === "price_below") {
    const threshold = Number(cfg.threshold);
    if (!Number.isFinite(threshold) || threshold <= 0) {
      throw new Error("价格监控缺少有效的 threshold 目标阈值。");
    }
    let price = null;
    if (cfg.regex) {
      const re = new RegExp(String(cfg.regex), "i");
      const m = text.match(re);
      if (m) {
        const rawNum = m[1] ?? m[0];
        const parsed = Number(String(rawNum).replace(/[^\d.]/g, ""));
        if (Number.isFinite(parsed)) price = parsed;
      }
    } else {
      const m = text.match(/(?:¥|￥|RMB|CNY|价格[:：\s]*)\s*(\d+(?:\.\d{1,2})?)/i);
      if (m) {
        const parsed = Number(m[1]);
        if (Number.isFinite(parsed)) price = parsed;
      }
    }
    if (price === null) {
      return {
        status: "未提取到价格数值",
        value: watcher.last_value ?? "",
        hash: watcher.last_hash ?? "",
        triggered: false,
        summary: "",
        detail: "未匹配到价格格式，可在设置里补充正则提取规则。",
      };
    }
    const curVal = String(price);
    const below = price <= threshold;
    const prevPrice = watcher.last_value ? Number(watcher.last_value) : null;
    // Trigger if newly dropped below threshold or dropped even lower than previous alerted value
    const triggered =
      below && (prevPrice === null || !Number.isFinite(prevPrice) || prevPrice > threshold || price < prevPrice);
    return {
      status: `当前 ¥${price}（目标 ≤ ¥${threshold}）`,
      value: curVal,
      hash: curVal,
      triggered,
      summary: triggered ? `降价命中！当前 ¥${price}，已低于目标 ¥${threshold}` : "",
      detail: `提取价格：¥${price}，设定阈值：≤ ¥${threshold}`,
    };
  }

  // Default: url_change
  let sample = text;
  if (cfg.anchor_text) {
    const idx = text.indexOf(String(cfg.anchor_text));
    if (idx >= 0) sample = text.slice(idx, idx + 800);
  } else {
    sample = text.slice(0, 4000);
  }
  const hash = crypto.createHash("sha256").update(sample).digest("hex").slice(0, 20);
  const isBaseline = !watcher.last_hash;
  const triggered = !isBaseline && watcher.last_hash !== hash;
  return {
    status: isBaseline ? "已建立基线（无变化静默）" : triggered ? "检测到内容更新" : "无变化",
    value: sample.slice(0, 120),
    hash,
    triggered,
    summary: triggered ? `盯梢变动：「${watcher.name}」页面内容已更新` : "",
    detail: sample.slice(0, 180),
  };
}

export class WatcherEngine {
  constructor({
    getConfig,
    db,
    fetchFn = fetch,
    dnsLookupFn = null,
    scraplingFn = fetchWithScraplingCli,
    notifyFn = sendMacNotification,
    onLog = console.log,
  }) {
    this.getConfig = getConfig;
    this.db = db;
    this.fetchFn = fetchFn;
    this.scraplingFn = scraplingFn;
    // Use real DNS lookup in production; allow offline unit tests with mocked fetchFn unless explicit dnsLookupFn is given.
    this.dnsLookupFn =
      dnsLookupFn ||
      (fetchFn === fetch
        ? dns.lookup
        : async () => [{ address: "93.184.216.34", family: 4 }]);
    this.notifyFn = notifyFn;
    this.onLog = onLog;
    this.timer = null;
    this.running = false;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) => {
        this.onLog(`[watcher] 巡检异常：${err.message}`);
      });
    }, 60 * 1000);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  createWatcher({ name, kind, url, config = {}, interval_minutes = 30 }) {
    const safeUrl = validatePublicWatchUrl(url);
    const allowedKinds = new Set(["url_keyword", "url_change", "price_below"]);
    if (!allowedKinds.has(kind)) {
      throw new Error("监控类型仅支持 url_keyword / url_change / price_below。");
    }
    const cleanedName = String(name ?? "").trim();
    if (!cleanedName) throw new Error("请填写监控任务名称。");
    const engine = config.engine ? String(config.engine).trim() : "fetch";
    if (!ALLOWED_ENGINES.has(engine)) {
      throw new Error("抓取引擎仅支持 fetch / scrapling_get / scrapling_fetch。");
    }
    config.engine = engine;
    if (config.css_selector !== undefined) {
      const sel = String(config.css_selector ?? "").trim();
      if (sel.length > 200 || /[\r\n\0]/.test(sel)) {
        throw new Error("CSS 选择器格式无效或超过 200 字符。");
      }
      if (sel) config.css_selector = sel;
      else delete config.css_selector;
    }
    if (kind === "url_keyword" && !String(config.keyword ?? "").trim()) {
      throw new Error("关键词监控必须填写 keyword。");
    }
    if (kind === "price_below") {
      const th = Number(config.threshold);
      if (!Number.isFinite(th) || th <= 0) {
        throw new Error("降价监控必须填写大于 0 的目标价格阈值。");
      }
      if (config.regex) {
        const pattern = String(config.regex);
        if (pattern.length > 200) throw new Error("自定义价格正则长度不能超过 200 字符。");
        try {
          new RegExp(pattern, "i");
        } catch {
          throw new Error("自定义价格正则表达式语法无效。");
        }
      }
    }

    const w = this.db.insertWatcher({
      id: crypto.randomUUID(),
      name: cleanedName,
      kind,
      url: safeUrl,
      config,
      interval_minutes,
      enabled: true,
    });
    this.db.audit("watcher.created", w.id, { name: w.name, kind: w.kind });
    return w;
  }

  async checkWatcher(id) {
    const watcher = this.db.getWatcher(id);
    if (!watcher) throw new Error("未找到该监控任务。");
    const nowIso = new Date().toISOString();

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      let bodyText = "";
      try {
        let currentUrl = await assertPublicWatchTarget(watcher.url, this.dnsLookupFn);
        const engine = watcher.config?.engine || "fetch";
        if (engine === "scrapling_get" || engine === "scrapling_fetch") {
          const raw = await this.scraplingFn(currentUrl, {
            mode: engine === "scrapling_fetch" ? "fetch" : "get",
            cssSelector: watcher.config?.css_selector || "",
            binPath: this.getConfig().tools?.scraplingPath || "",
            timeoutMs: engine === "scrapling_fetch" ? 35000 : 25000,
          });
          bodyText = raw.trim().startsWith("{") || raw.trim().startsWith("[")
            ? raw
            : stripHtmlToText(raw);
        } else {
          let res = null;
          for (let hops = 0; hops <= MAX_REDIRECTS; hops += 1) {
            res = await this.fetchFn(currentUrl, {
              method: "GET",
              redirect: "manual",
              headers: {
                "user-agent":
                  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) PersonalAgentWatcher/1.0",
                accept: "text/html,application/json,text/plain,*/*",
              },
              signal: controller.signal,
            });
            if (res.status >= 300 && res.status < 400) {
              const loc = res.headers?.get?.("location");
              if (!loc) throw new Error(`HTTP ${res.status} 缺少重定向目标`);
              if (hops === MAX_REDIRECTS) throw new Error("重定向次数过多（超过 3 次）。");
              const nextUrl = new URL(loc, currentUrl).toString();
              currentUrl = await assertPublicWatchTarget(nextUrl, this.dnsLookupFn);
              continue;
            }
            break;
          }
          if (!res || !res.ok) {
            throw new Error(`HTTP ${res?.status ?? "unknown"}`);
          }
          const raw = await readResponseTextWithLimit(res, MAX_WATCH_BODY_BYTES);
          bodyText = raw.trim().startsWith("{") || raw.trim().startsWith("[")
            ? raw
            : stripHtmlToText(raw);
        }
      } finally {
        clearTimeout(timer);
      }

      const evalRes = evaluateWatchSnapshot(watcher, bodyText);
      const updated = this.db.updateWatcher(watcher.id, {
        last_checked_at: nowIso,
        last_status: evalRes.status,
        last_hash: evalRes.hash,
        last_value: evalRes.value,
        last_triggered_at: evalRes.triggered ? nowIso : watcher.last_triggered_at,
        last_error: null,
      });

      let eventId = null;
      if (evalRes.triggered) {
        let notified = false;
        if (this.getConfig().proactive?.desktopNotifications !== false) {
          notified = await this.notifyFn({
            title: `盯梢提醒：${watcher.name}`,
            subtitle: "Personal Agent · 0 Token 后台监控",
            body: evalRes.summary,
            sound: "Ping",
          });
        }
        eventId = this.db.insertWatcherEvent({
          watcher_id: watcher.id,
          watcher_name: watcher.name,
          summary: evalRes.summary,
          detail: evalRes.detail,
          notified,
        });
        this.onLog(`[watcher] 触发报警 ${watcher.name}：${evalRes.summary}`);
      }

      return { watcher: updated, evalRes, eventId };
    } catch (err) {
      const updated = this.db.updateWatcher(watcher.id, {
        last_checked_at: nowIso,
        last_error: err.message,
      });
      return { watcher: updated, error: err.message };
    }
  }

  async tick(now = new Date()) {
    if (this.running) return { checked: 0 };
    this.running = true;
    let checked = 0;
    try {
      const all = this.db.listWatchers().filter((w) => w.enabled);
      for (const w of all) {
        const lastMs = w.last_checked_at ? new Date(w.last_checked_at).getTime() : 0;
        const dueMs = w.interval_minutes * 60 * 1000;
        if (now.getTime() - lastMs >= dueMs) {
          await this.checkWatcher(w.id);
          checked += 1;
        }
      }
      return { checked };
    } finally {
      this.running = false;
    }
  }
}
