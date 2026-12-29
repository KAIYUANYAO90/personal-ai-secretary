import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".heic", ".webp"]);
const SETTLE_MS = 1500;

function isIgnoredEntry(name) {
  return (
    name.startsWith(".") ||
    name.endsWith(".icloud") ||
    name.endsWith(".tmp") ||
    name.endsWith(".part")
  );
}

function fileHash(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex").slice(0, 24);
}

export class ICloudInboxWatcher {
  constructor({ getConfig, triageService, onLog = console.log }) {
    this.getConfig = getConfig;
    this.triageService = triageService;
    this.onLog = onLog;
    this.timer = null;
    this.scanning = false;
    this.lastScanAt = null;
    this.lastImportedCount = 0;
    this.lastError = null;
  }

  ensureInboxDir() {
    const dir = this.getConfig().inbox.icloudDir;
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  start() {
    const cfg = this.getConfig();
    if (!cfg.inbox.enabled) return;
    try {
      this.ensureInboxDir();
    } catch (err) {
      this.lastError = err.message;
      this.onLog(`[inbox] 初始化 iCloud 目录失败：${err.message}`);
      return;
    }
    this.scanNow().catch(() => {});
    this.timer = setInterval(() => {
      this.scanNow().catch(() => {});
    }, cfg.inbox.pollIntervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  status() {
    const cfg = this.getConfig();
    const dir = cfg.inbox.icloudDir;
    let pendingFiles = 0;
    let exists = false;
    try {
      exists = fs.existsSync(dir);
      if (exists) {
        pendingFiles = fs
          .readdirSync(dir)
          .filter((name) => !isIgnoredEntry(name)).length;
      }
    } catch {
      exists = false;
    }
    return {
      enabled: cfg.inbox.enabled,
      icloud_dir: dir,
      exists,
      pending_files: pendingFiles,
      remove_cloud_after_import: cfg.inbox.removeCloudAfterImport,
      last_scan_at: this.lastScanAt,
      last_imported_count: this.lastImportedCount,
      last_error: this.lastError,
    };
  }

  async scanNow() {
    if (this.scanning) return { imported: 0, skipped: 0, busy: true };
    this.scanning = true;
    const cfg = this.getConfig();
    let imported = 0;
    let skipped = 0;
    const errors = [];

    try {
      const dir = this.ensureInboxDir();
      const entries = fs.readdirSync(dir).filter((name) => !isIgnoredEntry(name));
      const now = Date.now();

      // Group files by stem so paired foo.png + foo.txt become one item.
      const groups = new Map();
      const readyPaths = [];

      for (const name of entries) {
        const full = path.join(dir, name);
        let stat;
        try {
          stat = fs.statSync(full);
        } catch {
          continue;
        }
        if (!stat.isFile() || stat.size === 0) {
          skipped += 1;
          continue;
        }
        if (now - stat.mtimeMs < SETTLE_MS) {
          skipped += 1;
          continue;
        }
        readyPaths.push({ name, full, stat });
      }

      for (const entry of readyPaths) {
        const ext = path.extname(entry.name).toLowerCase();
        const stem = entry.name.slice(0, entry.name.length - ext.length);
        if (!groups.has(stem)) {
          groups.set(stem, { json: null, txt: null, image: null, files: [] });
        }
        const g = groups.get(stem);
        if (ext === ".json") g.json = entry;
        else if (ext === ".txt") g.txt = entry;
        else if (IMAGE_EXTS.has(ext)) g.image = entry;
        else continue;
        g.files.push(entry);
      }

      for (const [stem, group] of groups.entries()) {
        if (group.files.length === 0) continue;
        try {
          let text = "";
          let source = "icloud-inbox";
          let capturedAt = new Date(
            Math.min(...group.files.map((f) => f.stat.mtimeMs)),
          ).toISOString();
          let imagePath = group.image?.full ?? null;
          let extraFilesToRemove = [];

          if (group.json) {
            const parsed = JSON.parse(fs.readFileSync(group.json.full, "utf8"));
            text = String(parsed.text ?? "").trim();
            source = String(parsed.source ?? "icloud-json");
            if (parsed.captured_at) capturedAt = String(parsed.captured_at);
            if (!imagePath && parsed.image_file) {
              const refImg = path.join(dir, path.basename(parsed.image_file));
              if (fs.existsSync(refImg)) {
                imagePath = refImg;
                extraFilesToRemove.push(refImg);
              }
            }
          }
          if (!text && group.txt) {
            text = fs.readFileSync(group.txt.full, "utf8").trim();
          }

          const hashBase = group.image
            ? fileHash(group.image.full)
            : group.json
              ? fileHash(group.json.full)
              : fileHash(group.txt.full);
          const idempotencyKey = `icloud:${stem}:${hashBase}`;

          const res = await this.triageService.ingestItem({
            text,
            imagePath,
            source,
            capturedAt,
            idempotencyKey,
          });

          if (!res.deduplicated) {
            imported += 1;
            this.onLog(
              `[inbox] 已导入 iCloud 条目：${stem} -> ${res.item.status} (${res.item.ai_engine}, conf=${res.item.ai_confidence})`,
            );
          }

          if (cfg.inbox.removeCloudAfterImport) {
            for (const f of group.files) {
              if (fs.existsSync(f.full)) fs.rmSync(f.full);
            }
            for (const extra of extraFilesToRemove) {
              if (fs.existsSync(extra)) fs.rmSync(extra);
            }
          }
        } catch (err) {
          errors.push(`${stem}: ${err.message}`);
          this.onLog(`[inbox] 处理 ${stem} 失败：${err.message}`);
        }
      }

      // Periodically prune old reviewed images
      this.triageService.cleanupOldImages();
      this.lastScanAt = new Date().toISOString();
      this.lastImportedCount = imported;
      this.lastError = errors.length > 0 ? errors.join("; ") : null;
      return { imported, skipped, errors };
    } finally {
      this.scanning = false;
    }
  }
}
