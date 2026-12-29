import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const configDir = path.join(projectRoot, "config");
const configPath = path.join(configDir, "local.json");
const dataDir = path.join(projectRoot, "data");

fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
fs.chmodSync(configDir, 0o700);
fs.chmodSync(dataDir, 0o700);

if (fs.existsSync(configPath)) {
  console.log(`Config already exists: ${configPath}`);
  process.exit(0);
}

const config = {
  host: "127.0.0.1",
  port: 47321,
  token: crypto.randomBytes(32).toString("hex"),
  timezone: "Asia/Shanghai",
  data_dir: "data",
  reminders: {
    list_name: "Agent 收件箱",
    helper_path: "build/reminders-helper",
  },
  calendar: {
    calendar_name: "",
    helper_path: "build/calendar-helper",
  },
  ocr: {
    helper_path: "build/vision-ocr",
  },
  privacy: {
    level: "L1",
    cloud_enabled: false,
    require_confirmation: true,
    high_confidence_threshold: 0.85,
    keep_images_days: 7,
  },
  llm: {
    base_url: "https://api.deepseek.com",
    model: "deepseek-flash",
    api_key: "",
    thinking: false,
    timeout_ms: 35000,
  },
  proactive: {
    enabled: true,
    desktop_notifications: true,
    morning_brief_time: "08:30",
    evening_review_time: "21:00",
    day_end_time: "23:00",
    quiet_hours_start: "23:00",
    quiet_hours_end: "07:30",
    crunch_check_minutes: 30,
    buffer_minutes: 15,
    default_estimated_minutes: 30,
    use_ai_copy: true,
  },
  finance: {
    monthly_budget: 0,
  },
};

fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, {
  encoding: "utf8",
  mode: 0o600,
  flag: "wx",
});
fs.chmodSync(configPath, 0o600);

console.log(`Created local config with a random access token: ${configPath}`);
console.log("The token was not printed. Keep config/local.json private.");
