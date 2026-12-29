import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECT_ROOT = path.resolve(
  fileURLToPath(new URL("..", import.meta.url)),
);

export const DEFAULT_ICLOUD_INBOX = path.join(
  os.homedir(),
  "Library",
  "Mobile Documents",
  "com~apple~CloudDocs",
  "PersonalAgent",
  "Inbox",
);

export const DEFAULT_BILLS_INBOX = path.join(
  os.homedir(),
  "Library",
  "Mobile Documents",
  "com~apple~CloudDocs",
  "PersonalAgent",
  "BillsInbox",
);

function resolveFromRoot(value) {
  if (typeof value === "string" && value.startsWith("~/")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return path.isAbsolute(value) ? value : path.resolve(PROJECT_ROOT, value);
}

export function getConfigPath() {
  return process.env.PERSONAL_AGENT_CONFIG
    ? path.resolve(process.env.PERSONAL_AGENT_CONFIG)
    : path.join(PROJECT_ROOT, "config", "local.json");
}

function safeNumber(value, fallback, min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY) {
  if (value === undefined || value === null || value === "") return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function maskSecret(value) {
  const str = String(value ?? "").trim();
  if (!str) return "";
  if (str.length <= 8) return "****";
  return `${str.slice(0, 4)}****${str.slice(-4)}`;
}

export function loadConfig() {
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) {
    throw new Error(
      `Config not found at ${configPath}. Run "npm run init" first.`,
    );
  }

  const raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const token = String(raw.token ?? "");
  if (token.length < 32) {
    throw new Error("Config token must contain at least 32 characters.");
  }

  const port = Number(raw.port ?? 47321);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Config port must be an integer between 1024 and 65535.");
  }

  const helperPath = resolveFromRoot(
    raw.reminders?.helper_path ?? "build/reminders-helper",
  );
  const calendarHelperPath = resolveFromRoot(
    raw.calendar?.helper_path ?? "build/calendar-helper",
  );
  const ocrHelperPath = resolveFromRoot(
    raw.ocr?.helper_path ?? "build/vision-ocr",
  );

  const rawApiKey =
    process.env.DEEPSEEK_API_KEY?.trim() ||
    String(raw.llm?.api_key ?? "").trim();

  const highConfidenceThreshold = safeNumber(
    raw.privacy?.high_confidence_threshold,
    0.85,
    0.5,
    0.99,
  );

  const keepImagesDays = Math.trunc(
    safeNumber(raw.privacy?.keep_images_days, 7, 1, 90),
  );

  return {
    configPath,
    host: String(raw.host ?? "127.0.0.1"),
    port,
    token,
    timezone: String(raw.timezone ?? "Asia/Shanghai"),
    dataDir: resolveFromRoot(raw.data_dir ?? "data"),
    reminders: {
      listName: String(raw.reminders?.list_name ?? "Agent 收件箱"),
      helperPath,
    },
    calendar: {
      calendarName: String(raw.calendar?.calendar_name ?? ""),
      helperPath: calendarHelperPath,
    },
    ocr: {
      helperPath: ocrHelperPath,
    },
    privacy: {
      level: String(raw.privacy?.level ?? "L1"),
      cloudEnabled: Boolean(raw.privacy?.cloud_enabled ?? Boolean(rawApiKey)),
      requireConfirmation: Boolean(
        raw.privacy?.require_confirmation ?? true,
      ),
      highConfidenceThreshold,
      keepImagesDays,
    },
    llm: {
      provider: "deepseek",
      baseUrl: String(raw.llm?.base_url ?? "https://api.deepseek.com").replace(
        /\/+$/,
        "",
      ),
      model: String(raw.llm?.model ?? "deepseek-flash"),
      apiKey: rawApiKey,
      thinking: Boolean(raw.llm?.thinking ?? false),
      timeoutMs: Math.trunc(safeNumber(raw.llm?.timeout_ms, 35000, 3000, 120000)),
    },
    inbox: {
      enabled: raw.inbox?.enabled !== false,
      icloudDir: resolveFromRoot(raw.inbox?.icloud_dir ?? DEFAULT_ICLOUD_INBOX),
      pollIntervalMs: Math.trunc(
        safeNumber(raw.inbox?.poll_interval_ms, 10000, 3000, 600000),
      ),
      removeCloudAfterImport: raw.inbox?.remove_cloud_after_import !== false,
    },
    proactive: {
      enabled: raw.proactive?.enabled !== false,
      desktopNotifications: raw.proactive?.desktop_notifications !== false,
      morningBriefTime: String(raw.proactive?.morning_brief_time ?? "08:30"),
      eveningReviewTime: String(raw.proactive?.evening_review_time ?? "21:00"),
      dayEndTime: String(raw.proactive?.day_end_time ?? "23:00"),
      quietHoursStart: String(raw.proactive?.quiet_hours_start ?? "23:00"),
      quietHoursEnd: String(raw.proactive?.quiet_hours_end ?? "07:30"),
      crunchCheckMinutes: Math.trunc(
        safeNumber(raw.proactive?.crunch_check_minutes, 30, 5, 720),
      ),
      bufferMinutes: Math.trunc(
        safeNumber(raw.proactive?.buffer_minutes, 15, 0, 180),
      ),
      defaultEstimatedMinutes: Math.trunc(
        safeNumber(raw.proactive?.default_estimated_minutes, 30, 5, 480),
      ),
      useAiCopy: raw.proactive?.use_ai_copy !== false,
    },
    finance: {
      billsInboxDir: resolveFromRoot(
        raw.finance?.bills_inbox_dir ?? DEFAULT_BILLS_INBOX,
      ),
      monthlyBudget: safeNumber(raw.finance?.monthly_budget, 0, 0, 1e9),
    },
    tools: {
      agentReachEnabled: raw.tools?.agent_reach_enabled !== false,
      agentReachPath: String(
        raw.tools?.agent_reach_path ??
          path.join(os.homedir(), ".local", "bin", "agent-reach"),
      ),
      scraplingPath: String(
        raw.tools?.scrapling_path ??
          path.join(
            os.homedir(),
            ".local",
            "venvs",
            "personal-agent-scrapling",
            "bin",
            "scrapling",
          ),
      ),
    },
  };
}

export function updateLocalConfig(patch) {
  const configPath = getConfigPath();
  const current = JSON.parse(fs.readFileSync(configPath, "utf8"));

  if (patch.privacy && typeof patch.privacy === "object") {
    current.privacy = {
      ...(current.privacy ?? {}),
      ...patch.privacy,
    };
  }
  if (patch.llm && typeof patch.llm === "object") {
    current.llm = {
      ...(current.llm ?? {}),
      ...patch.llm,
    };
  }
  if (patch.inbox && typeof patch.inbox === "object") {
    current.inbox = {
      ...(current.inbox ?? {}),
      ...patch.inbox,
    };
  }
  if (patch.proactive && typeof patch.proactive === "object") {
    current.proactive = {
      ...(current.proactive ?? {}),
      ...patch.proactive,
    };
  }
  if (patch.calendar && typeof patch.calendar === "object") {
    current.calendar = {
      ...(current.calendar ?? {}),
      ...patch.calendar,
    };
  }
  if (patch.finance && typeof patch.finance === "object") {
    current.finance = {
      ...(current.finance ?? {}),
      ...patch.finance,
    };
  }

  const tmpPath = `${configPath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(current, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, configPath);
  fs.chmodSync(configPath, 0o600);
  return loadConfig();
}
