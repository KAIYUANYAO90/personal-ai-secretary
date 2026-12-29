import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { validatePublicWatchUrl } from "./watcher.mjs";

const SUPPORTED_HOSTS = [
  "bilibili.com",
  "b23.tv",
  "xiaohongshu.com",
  "xhslink.com",
  "youtube.com",
  "youtu.be",
  "github.com",
  "v2ex.com",
  "reddit.com",
  "x.com",
  "twitter.com",
  "xiaoyuzhoufm.com",
  "xueqiu.com",
];

const NO_RETRY_CODES = new Set([
  "NEED_LOGIN",
  "PLATFORM_BLOCKED",
  "RATE_LIMITED",
  "BUSY",
  "NEED_SETUP",
]);

export function findAgentReachBinary(configuredPath = "") {
  const candidates = [
    configuredPath,
    path.join(os.homedir(), ".local", "bin", "agent-reach"),
    "/opt/homebrew/bin/agent-reach",
    "/usr/local/bin/agent-reach",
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

export function isSupportedSocialUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? "").trim());
  } catch {
    return false;
  }
  if (!["http:", "https:"].includes(parsed.protocol)) return false;
  const host = parsed.hostname.toLowerCase();
  return SUPPORTED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

export function extractSupportedUrls(text, maxUrls = 2) {
  const raw = String(text ?? "");
  const matches = raw.match(/https?:\/\/[^\s<>"'`\u3000-\u303F\uFF00-\uFFEF]+/gi) || [];
  const seen = new Set();
  const out = [];
  for (const m of matches) {
    const cleaned = m.replace(/[),.;:!?\]}]+$/, "");
    if (!isSupportedSocialUrl(cleaned)) continue;
    try {
      const safe = validatePublicWatchUrl(cleaned);
      if (seen.has(safe)) continue;
      seen.add(safe);
      out.push(safe);
      if (out.length >= maxUrls) break;
    } catch {
      // skip invalid/internal URLs
    }
  }
  return out;
}

export function runAgentReachRead(url, { binPath, timeoutMs = 15000 } = {}) {
  const safeUrl = validatePublicWatchUrl(url);
  const resolvedBin = findAgentReachBinary(binPath);
  if (!resolvedBin) {
    return Promise.resolve({
      ok: false,
      url: safeUrl,
      errorCode: "NOT_INSTALLED",
      message: "本机未安装 agent-reach",
    });
  }

  return new Promise((resolve) => {
    const child = spawn(resolvedBin, ["read", safeUrl], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env },
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ ok: false, url: safeUrl, errorCode: "TIMEOUT", message: "读取链接超时" });
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      if (stdout.length < 512 * 1024) stdout += d;
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < 32 * 1024) stderr += d;
    });
    child.on("error", (err) => {
      finish({ ok: false, url: safeUrl, errorCode: "EXEC_ERROR", message: err.message });
    });
    child.on("close", () => {
      const lines = stdout
        .trim()
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const jsonLine = [...lines].reverse().find((l) => l.startsWith("{"));
      if (!jsonLine) {
        finish({
          ok: false,
          url: safeUrl,
          errorCode: "PARSE_ERROR",
          message: stderr.trim().slice(0, 200) || "无法解析 agent-reach 输出",
        });
        return;
      }
      try {
        const parsed = JSON.parse(jsonLine);
        if (parsed.ok && Array.isArray(parsed.items) && parsed.items.length > 0) {
          const first = parsed.items[0];
          const textBody = String(first.text ?? first.content ?? first.description ?? "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 1400);
          finish({
            ok: true,
            url: first.url || safeUrl,
            channel: parsed.channel || "",
            title: String(first.title ?? "").trim().slice(0, 200),
            author: String(first.author ?? "").trim().slice(0, 80),
            published_at: first.published_at || null,
            text: textBody,
          });
          return;
        }
        const errCode = parsed.error?.code || "UNKNOWN";
        finish({
          ok: false,
          url: safeUrl,
          errorCode: errCode,
          noRetry: NO_RETRY_CODES.has(errCode),
          message: String(parsed.error?.message || parsed.error?.hint || "未能读取链接内容").slice(0, 240),
        });
      } catch {
        finish({ ok: false, url: safeUrl, errorCode: "JSON_ERROR", message: "JSON 解析异常" });
      }
    });
  });
}

export async function enrichTextWithLinks(
  rawText,
  {
    enabled = true,
    binPath = "",
    timeoutMs = 15000,
    maxUrls = 2,
    readerFn = runAgentReachRead,
  } = {},
) {
  const original = String(rawText ?? "");
  if (!enabled) return { text: original, enriched: [] };
  const urls = extractSupportedUrls(original, maxUrls);
  if (urls.length === 0) return { text: original, enriched: [] };

  const blocks = [];
  const enriched = [];
  for (const url of urls) {
    const res = await readerFn(url, { binPath, timeoutMs });
    if (res.ok && (res.title || res.text)) {
      enriched.push({
        url: res.url || url,
        channel: res.channel || "",
        title: res.title || "",
        author: res.author || "",
      });
      const header = [
        res.title || "无标题",
        res.author ? `作者：${res.author}` : "",
        res.channel ? `平台：${res.channel}` : "",
      ]
        .filter(Boolean)
        .join(" | ");
      blocks.push(`- ${header}\n  ${res.text || "(仅获取到标题)"}`);
    }
  }

  if (blocks.length === 0) return { text: original, enriched: [] };
  return {
    text: `${original}\n\n【链接正文只读预取】\n${blocks.join("\n")}`,
    enriched,
  };
}
