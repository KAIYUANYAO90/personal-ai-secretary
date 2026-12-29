import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.mjs";

const projectRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const config = loadConfig();
const label = "local.personal-agent.gateway";
const uid = process.getuid();
const launchAgentsDir = path.join(os.homedir(), "Library", "LaunchAgents");
const plistPath = path.join(launchAgentsDir, `${label}.plist`);
const uninstall = process.argv.includes("--uninstall");

function xmlEscape(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function run(command, args, allowFailure = false) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: "pipe",
  });
  if (result.status !== 0 && !allowFailure) {
    const detail = result.stderr || result.stdout || `exit ${result.status}`;
    throw new Error(`${command} 失败：${detail}`);
  }
  return result;
}

if (uninstall) {
  run("launchctl", ["bootout", `gui/${uid}/${label}`], true);
  if (fs.existsSync(plistPath)) fs.rmSync(plistPath);
  console.log("Personal Agent LaunchAgent 已卸载。");
  process.exit(0);
}

fs.mkdirSync(launchAgentsDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlEscape(process.execPath)}</string>
    <string>${xmlEscape(path.join(projectRoot, "src", "server.mjs"))}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(projectRoot)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>TZ</key>
    <string>${xmlEscape(config.timezone)}</string>
    <key>PERSONAL_AGENT_CONFIG</key>
    <string>${xmlEscape(config.configPath)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>StandardOutPath</key>
  <string>${xmlEscape(path.join(config.dataDir, "server.log"))}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(path.join(config.dataDir, "server-error.log"))}</string>
</dict>
</plist>
`;

fs.writeFileSync(plistPath, plist, { encoding: "utf8", mode: 0o600 });
fs.chmodSync(plistPath, 0o600);

run("launchctl", ["bootout", `gui/${uid}/${label}`], true);
run("launchctl", ["bootstrap", `gui/${uid}`, plistPath]);
run("launchctl", ["enable", `gui/${uid}/${label}`], true);
run("launchctl", ["kickstart", "-k", `gui/${uid}/${label}`]);

console.log(`已安装并启动：${plistPath}`);
console.log(`日志：${path.join(config.dataDir, "server.log")}`);
console.log(`错误日志：${path.join(config.dataDir, "server-error.log")}`);
