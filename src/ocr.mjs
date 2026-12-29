import fs from "node:fs";
import { spawn } from "node:child_process";

export async function runLocalVisionOCR(helperPath, imagePath, timeoutMs = 25000) {
  if (!fs.existsSync(helperPath)) {
    return { ok: false, text: "", error: `Vision OCR helper not found: ${helperPath}` };
  }
  return new Promise((resolve) => {
    const child = spawn(helperPath, [imagePath], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ ok: false, text: "", error: "本地 Vision OCR 超时" });
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("error", (err) => {
      finish({ ok: false, text: "", error: err.message });
    });
    child.on("close", (code) => {
      try {
        const parsed = JSON.parse(stdout.trim());
        finish({
          ok: Boolean(parsed.ok),
          text: String(parsed.text ?? ""),
          lineCount: parsed.line_count ?? 0,
          error: parsed.error ?? null,
        });
      } catch {
        finish({
          ok: false,
          text: "",
          error: stderr.trim() || `Vision OCR 退出码 ${code}`,
        });
      }
    });
  });
}
