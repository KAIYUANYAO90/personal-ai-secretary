import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AgentDatabase } from "../src/db.mjs";
import { ICloudInboxWatcher } from "../src/inbox-watcher.mjs";
import { MemoryStore } from "../src/memory.mjs";
import { isLoopbackAddress } from "../src/network.mjs";
import { restorePlaceholders, sanitizeForCloud } from "../src/redaction.mjs";
import { TriageService } from "../src/triage-service.mjs";
import { PrivateVault } from "../src/vault.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "personal-agent-p1-"));
}

test("sanitizeForCloud redacts vault addresses/bank hints, regex PII, and spares order numbers", () => {
  const vaultData = {
    addresses: ["阳光花园3栋502"],
    bank_hints: ["招行尾号8899"],
    identities: ["姚测试"],
    custom: [],
  };
  const input =
    "请姚测试明天下午3点把快递送到阳光花园3栋502，用招行尾号8899付款38.5元，订单号：202612281234567890，电话 138 0013 8000，卡号 6222 0212 3456 7890。";
  const res = sanitizeForCloud(input, { vault: vaultData, level: "L1" });

  assert.equal(res.blockedL0, false);
  assert.doesNotMatch(res.text, /阳光花园3栋502/);
  assert.doesNotMatch(res.text, /招行尾号8899/);
  assert.doesNotMatch(res.text, /姚测试/);
  assert.doesNotMatch(res.text, /138 0013 8000/);
  assert.doesNotMatch(res.text, /6222 0212 3456 7890/);
  assert.match(res.text, /\[家庭住址#1\]/);
  assert.match(res.text, /\[银行线索#1\]/);
  assert.match(res.text, /\[私密身份#1\]/);
  assert.match(res.text, /\[银行卡号#1\]/);
  // Order number should NOT be misclassified as a bank card
  assert.match(res.text, /202612281234567890/);
  assert.match(res.text, /38\.5元/);

  // Reversible restoration works locally
  const restored = restorePlaceholders("送到[家庭住址#1]", res.mapping);
  assert.equal(restored, "送到阳光花园3栋502");
});

test("sanitizeForCloud triggers L0 hard block for ID card documents or payment PIN/CVV", () => {
  const idDoc = sanitizeForCloud(
    "中华人民共和国居民身份证 姓名 张三 公民身份号码 110101199001011234 住址 北京市朝阳区建国路88号",
  );
  assert.equal(idDoc.blockedL0, true);
  assert.ok(idDoc.l0Reasons.length >= 1);

  const secretPin = sanitizeForCloud("我的银行卡支付密码是123456，CVV 888");
  assert.equal(secretPin.blockedL0, true);
});

test("isLoopbackAddress strictly allows only local loopback", () => {
  assert.equal(isLoopbackAddress("127.0.0.1"), true);
  assert.equal(isLoopbackAddress("::1"), true);
  assert.equal(isLoopbackAddress("::ffff:127.0.0.1"), true);
  assert.equal(isLoopbackAddress("192.168.1.50"), false);
  assert.equal(isLoopbackAddress("100.64.1.2"), false);
});

test("TriageService end-to-end: L0 blocks cloud, normal calls DeepSeek, approve writes reminder & memory, rollback deletes it", async () => {
  const tmp = makeTempDir();
  const db = new AgentDatabase(tmp);
  const vault = new PrivateVault(tmp);
  vault.save({ addresses: ["幸福小区8栋"], bank_hints: [], identities: [], custom: [] });
  const memory = new MemoryStore(tmp, db);

  let llmCalls = 0;
  let lastTextSentToCloud = "";
  const mockDeepSeek = {
    isReady: () => true,
    triage: async ({ redactedText }) => {
      llmCalls += 1;
      lastTextSentToCloud = redactedText;
      return {
        engine: "deepseek:deepseek-flash",
        category: "todo",
        summary: "明天交高数作业",
        confidence: 0.91,
        reason: "识别到明确的作业截止时间",
        question: "",
        suggested_rule: "高数群通知默认提取作业截止日期",
        tasks: [
          {
            title: "交高数作业到[家庭住址#1]",
            due_at: "2026-12-29T10:00:00.000Z",
            remind_at: "2026-12-29T01:00:00.000Z",
            priority: 1,
            notes: "mock",
          },
        ],
        expense: null,
        usage: { prompt_tokens: 100, completion_tokens: 40 },
      };
    },
  };

  const createdStore = new Map();
  const mockReminders = {
    ensureList: async () => ({ ok: true }),
    create: async (listName, task, marker) => {
      const id = `rem-${createdStore.size + 1}`;
      createdStore.set(id, {
        reminder_id: id,
        title: task.title,
        list_name: listName,
        notes: `${task.notes}\n[personal-agent-id:${marker}]`,
      });
      return { reminder_id: id, title: task.title, list_name: listName };
    },
    get: async (id) => ({ ok: true, reminder: createdStore.get(id) }),
    delete: async (id) => {
      createdStore.delete(id);
      return { ok: true };
    },
  };

  const service = new TriageService({
    getConfig: () => ({
      dataDir: tmp,
      reminders: { listName: "Agent 收件箱" },
      ocr: { helperPath: "/nonexistent" },
      privacy: { level: "L1", keepImagesDays: 7 },
    }),
    db,
    vault,
    memory,
    deepseek: mockDeepSeek,
    reminders: mockReminders,
  });

  // 1. L0 item MUST NOT call DeepSeek
  const l0Res = await service.ingestItem({
    text: "居民身份证 公民身份号码 110101199001011234",
    source: "test",
  });
  assert.equal(l0Res.item.status, "l0_blocked");
  assert.equal(llmCalls, 0);

  // 2. Normal item redacts vault address before calling DeepSeek
  const normalRes = await service.ingestItem({
    text: "张老师：明天把作业送到幸福小区8栋",
    source: "wechat-screenshot",
  });
  assert.equal(llmCalls, 1);
  assert.doesNotMatch(lastTextSentToCloud, /幸福小区8栋/);
  assert.match(lastTextSentToCloud, /\[家庭住址#1\]/);
  assert.equal(normalRes.item.ai_confidence, 0.91);

  // 3. Approve restores placeholder locally, creates reminder, records episode & appends rule
  const approved = await service.approveItem(normalRes.item.id, {
    category: "todo",
    summary: "明天交高数作业",
    tasks: normalRes.item.ai_payload.tasks,
    remember_rule: true,
    rule_text: "高数群通知默认提取作业截止日期",
  });
  assert.equal(approved.createdReminders.length, 1);
  assert.equal(approved.createdReminders[0].title, "交高数作业到幸福小区8栋");
  assert.equal(approved.ruleAdded, true);
  assert.match(memory.readRules(), /高数群通知默认提取作业截止日期/);
  assert.equal(db.listEpisodes(10).length, 1);

  // Similar episode retrieval works
  const similar = memory.retrieveSimilarEpisodes("张老师说高数作业明天交", "wechat-screenshot", 4);
  assert.equal(similar.length, 1);

  // 4. Rollback removes reminder cleanly
  const rolled = await service.rollbackItem(normalRes.item.id);
  assert.equal(rolled.undoneReminders.length, 1);
  assert.equal(createdStore.size, 0);
  assert.equal(rolled.item.status, "undone");

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("ICloudInboxWatcher imports settled files and cleans up cloud staging", async () => {
  const tmp = makeTempDir();
  const icloudDir = path.join(tmp, "icloud-inbox");
  fs.mkdirSync(icloudDir, { recursive: true });

  const db = new AgentDatabase(path.join(tmp, "data"));
  const vault = new PrivateVault(path.join(tmp, "data"));
  const memory = new MemoryStore(path.join(tmp, "data"), db);
  const service = new TriageService({
    getConfig: () => ({
      dataDir: path.join(tmp, "data"),
      reminders: { listName: "Agent 收件箱" },
      ocr: { helperPath: "/nonexistent" },
      privacy: { level: "L1", keepImagesDays: 7 },
    }),
    db,
    vault,
    memory,
    deepseek: { isReady: () => false },
    reminders: {},
  });

  const samplePath = path.join(icloudDir, "shot-001.txt");
  fs.writeFileSync(samplePath, "明天下午3点提醒我交实验报告", "utf8");
  const past = new Date(Date.now() - 5000);
  fs.utimesSync(samplePath, past, past);

  const watcher = new ICloudInboxWatcher({
    getConfig: () => ({
      inbox: {
        enabled: true,
        icloudDir,
        pollIntervalMs: 60000,
        removeCloudAfterImport: true,
      },
    }),
    triageService: service,
    onLog: () => {},
  });

  const scanRes = await watcher.scanNow();
  assert.equal(scanRes.imported, 1);
  assert.equal(fs.existsSync(samplePath), false);
  const openItems = db.listReviewItems({ status: "open" });
  assert.equal(openItems.length, 1);
  assert.equal(openItems[0].ai_category, "todo");

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
