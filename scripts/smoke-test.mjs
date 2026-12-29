import { loadConfig } from "../src/config.mjs";

const config = loadConfig();
const connectHost =
  config.host === "0.0.0.0" || config.host === "::" ? "127.0.0.1" : config.host;
const baseUrl = `http://${connectHost}:${config.port}`;
const marker = `MVP-SMOKE-${Date.now()}`;
const headers = {
  authorization: `Bearer ${config.token}`,
  "content-type": "application/json",
};

async function call(pathname, payload) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || JSON.stringify(data));
  }
  return data;
}

const created = await call("/v1/capture", {
  source: "smoke-test",
  idempotency_key: marker,
  tasks: [
    {
      title: `个人 Agent 闭环测试 ${marker}`,
      remind_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      due_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      notes: "这是一条自动创建后立即撤销的验证任务。",
    },
  ],
});

if (created.created?.length !== 1) {
  throw new Error("没有创建出预期的 1 条提醒。");
}

const duplicate = await call("/v1/capture", {
  source: "smoke-test",
  idempotency_key: marker,
  tasks: [
    {
      title: `这条重复请求不应创建 ${marker}`,
      remind_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    },
  ],
});

if (
  duplicate.deduplicated !== true ||
  duplicate.created?.[0]?.reminder_id !== created.created[0].reminder_id
) {
  throw new Error("幂等去重没有按预期工作。");
}

const undone = await call("/v1/undo", {
  capture_id: created.capture_id,
});

if (undone.undone?.length !== 1 || undone.skipped?.length !== 0) {
  throw new Error("撤销没有完整成功，请检查提醒事项。");
}

console.log(
  JSON.stringify(
    {
      ok: true,
      created_reminder_id: created.created[0].reminder_id,
      list: created.created[0].list,
      idempotency_verified: true,
      undone: true,
      cloud_used: created.cloud_used,
    },
    null,
    2,
  ),
);
