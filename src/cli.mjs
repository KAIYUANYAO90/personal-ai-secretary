import { loadConfig } from "./config.mjs";

const config = loadConfig();
const [command = "health", ...args] = process.argv.slice(2);
const connectHost =
  config.host === "0.0.0.0" || config.host === "::" ? "127.0.0.1" : config.host;
const baseUrl = `http://${connectHost}:${config.port}`;

async function request(pathname, options = {}, authorized = true) {
  const headers = {
    "content-type": "application/json",
    ...(authorized ? { authorization: `Bearer ${config.token}` } : {}),
    ...(options.headers ?? {}),
  };
  const response = await fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers,
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { ok: false, error: text };
  }
  console.log(JSON.stringify(data, null, 2));
  if (!response.ok) process.exitCode = response.status === 409 ? 2 : 1;
}

if (command === "health") {
  await request("/health", {}, false);
} else if (command === "status") {
  await request("/v1/status");
} else if (command === "suggest") {
  const text = args.join(" ").trim();
  if (!text) throw new Error('Usage: npm run cli -- suggest "明天下午3点提醒我交合同"');
  await request("/v1/suggest", {
    method: "POST",
    body: JSON.stringify({ text, source: "cli" }),
  });
} else if (command === "capture") {
  const text = args.join(" ").trim();
  if (!text) throw new Error('Usage: npm run cli -- capture "明天下午3点提醒我交合同"');
  await request("/v1/capture", {
    method: "POST",
    body: JSON.stringify({ text, source: "cli" }),
  });
} else if (command === "undo") {
  const captureId = args[0];
  if (!captureId) throw new Error("Usage: npm run cli -- undo <capture_id>");
  await request("/v1/undo", {
    method: "POST",
    body: JSON.stringify({ capture_id: captureId }),
  });
} else {
  throw new Error(
    "Commands: health | status | suggest <text> | capture <text> | undo <capture_id>",
  );
}
