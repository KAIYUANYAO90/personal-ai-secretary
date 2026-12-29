import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function syncDeepSeekKeyToHermesEnv(apiKey) {
  const key = String(apiKey ?? "").replace(/[\r\n]+/g, "").trim();
  if (!key) return { synced: false, reason: "empty_key" };
  const hermesDir = path.join(os.homedir(), ".hermes");
  if (!fs.existsSync(hermesDir)) {
    return { synced: false, reason: "hermes_not_installed" };
  }
  const envPath = path.join(hermesDir, ".env");
  let content = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  const lines = content.split(/\r?\n/);
  const hasActiveKey = lines.some((l) => /^\s*DEEPSEEK_API_KEY\s*=/.test(l));
  let replacedKey = false;
  let foundDm = false;
  let foundGroup = false;

  const updated = [];
  for (const line of lines) {
    if (/^\s*DEEPSEEK_API_KEY\s*=/.test(line)) {
      if (!replacedKey) {
        updated.push(`DEEPSEEK_API_KEY=${key}`);
        replacedKey = true;
      }
      continue;
    }
    if (!hasActiveKey && !replacedKey && /^\s*#\s*DEEPSEEK_API_KEY\s*=/.test(line)) {
      updated.push(`DEEPSEEK_API_KEY=${key}`);
      replacedKey = true;
      continue;
    }
    if (/^\s*WEIXIN_DM_POLICY\s*=/.test(line)) {
      foundDm = true;
    }
    if (/^\s*WEIXIN_GROUP_POLICY\s*=/.test(line)) {
      foundGroup = true;
    }
    updated.push(line);
  }

  if (!replacedKey) updated.push(`DEEPSEEK_API_KEY=${key}`);
  if (!foundDm) updated.push("WEIXIN_DM_POLICY=pairing");
  if (!foundGroup) updated.push("WEIXIN_GROUP_POLICY=disabled");

  const finalText = `${updated.join("\n").replace(/\n+$/, "")}\n`;
  const tmp = `${envPath}.tmp`;
  fs.writeFileSync(tmp, finalText, { encoding: "utf8", mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, envPath);
  fs.chmodSync(envPath, 0o600);
  return { synced: true };
}
