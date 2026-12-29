import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CalendarClient } from "../src/calendar.mjs";
import { loadConfig } from "../src/config.mjs";
import { AgentDatabase } from "../src/db.mjs";
import { FinanceService } from "../src/finance.mjs";
import { MemoryStore } from "../src/memory.mjs";
import { isTrustedLocalReviewRequest } from "../src/network.mjs";
import { sanitizeForCloud } from "../src/redaction.mjs";
import { TriageService } from "../src/triage-service.mjs";
import { PrivateVault } from "../src/vault.mjs";
import { assertPublicWatchTarget, WatcherEngine } from "../src/watcher.mjs";

function makeTempDir(prefix = "personal-agent-fix-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("#1 isTrustedLocalReviewRequest blocks cross-site CSRF and DNS rebinding hosts", () => {
  assert.equal(
    isTrustedLocalReviewRequest(
      {
        socket: { remoteAddress: "127.0.0.1" },
        headers: { host: "127.0.0.1:47321", "sec-fetch-site": "same-origin" },
      },
      47321,
    ).ok,
    true,
  );
  assert.equal(
    isTrustedLocalReviewRequest(
      {
        socket: { remoteAddress: "127.0.0.1" },
        headers: { host: "evil.rebind.example:47321" },
      },
      47321,
    ).ok,
    false,
  );
  assert.equal(
    isTrustedLocalReviewRequest(
      {
        socket: { remoteAddress: "127.0.0.1" },
        headers: { host: "127.0.0.1:47321", "sec-fetch-site": "cross-site" },
      },
      47321,
    ).ok,
    false,
  );
  assert.equal(
    isTrustedLocalReviewRequest(
      {
        socket: { remoteAddress: "127.0.0.1" },
        headers: { host: "127.0.0.1:47321", origin: "https://evil.example" },
      },
      47321,
    ).ok,
    false,
  );
});

test("#2 WatcherEngine blocks DNS-resolved private IPs, 302 redirects to loopback, oversized bodies, and bad regex", async () => {
  // DNS resolves public hostname to loopback -> blocked
  await assert.rejects(
    () =>
      assertPublicWatchTarget("https://rebind.example.com/secret", async () => [
        { address: "127.0.0.1", family: 4 },
      ]),
    /内网或本机/,
  );

  const tmp = makeTempDir();
  const db = new AgentDatabase(tmp);

  // Invalid regex rejected on create
  const badEngine = new WatcherEngine({
    getConfig: () => ({ proactive: { desktopNotifications: false } }),
    db,
    fetchFn: async () => ({ ok: true, status: 200, text: async () => "" }),
    onLog: () => {},
  });
  assert.throws(() =>
    badEngine.createWatcher({
      name: "坏正则",
      kind: "price_below",
      url: "https://example.com/item",
      config: { threshold: 100, regex: "[unclosed" },
    }),
  );

  // 302 redirect to localhost blocked
  const redirectEngine = new WatcherEngine({
    getConfig: () => ({ proactive: { desktopNotifications: false } }),
    db,
    fetchFn: async () => ({
      ok: false,
      status: 302,
      headers: new Headers({ location: "http://127.0.0.1:47321/api/review/vault" }),
      text: async () => "",
    }),
    onLog: () => {},
  });
  const w1 = redirectEngine.createWatcher({
    name: "跳转测试",
    kind: "url_change",
    url: "https://example.com/start",
  });
  const r1 = await redirectEngine.checkWatcher(w1.id);
  assert.match(r1.error, /禁止监控本机或内网/);

  // Oversized response (> 2MB) rejected
  const hugeEngine = new WatcherEngine({
    getConfig: () => ({ proactive: { desktopNotifications: false } }),
    db,
    fetchFn: async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => "A".repeat(2 * 1024 * 1024 + 128),
    }),
    onLog: () => {},
  });
  const w2 = hugeEngine.createWatcher({
    name: "超大页面测试",
    kind: "url_change",
    url: "https://example.com/huge",
  });
  const r2 = await hugeEngine.checkWatcher(w2.id);
  assert.match(r2.error, /2MB/);

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("#3 XLSX parser preserves column positions when optional cells are omitted", () => {
  const tmp = makeTempDir();
  const xlsxPath = path.join(tmp, "wechat-sparse.xlsx");

  // Build a real minimal .xlsx where column C (商品) is omitted in row 2
  const pyBuild = `
import sys, zipfile
sheet = '''<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>交易时间</t></is></c>
      <c r="B1" t="inlineStr"><is><t>交易对方</t></is></c>
      <c r="C1" t="inlineStr"><is><t>商品</t></is></c>
      <c r="D1" t="inlineStr"><is><t>收/支</t></is></c>
      <c r="E1" t="inlineStr"><is><t>金额(元)</t></is></c>
      <c r="F1" t="inlineStr"><is><t>当前状态</t></is></c>
      <c r="G1" t="inlineStr"><is><t>交易单号</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="inlineStr"><is><t>2026-12-28 19:20:00</t></is></c>
      <c r="B2" t="inlineStr"><is><t>瑞幸咖啡</t></is></c>
      <c r="D2" t="inlineStr"><is><t>支出</t></is></c>
      <c r="E2" t="inlineStr"><is><t>¥19.90</t></is></c>
      <c r="F2" t="inlineStr"><is><t>支付成功</t></is></c>
      <c r="G2" t="inlineStr"><is><t>WX998877</t></is></c>
    </row>
  </sheetData>
</worksheet>'''
with zipfile.ZipFile(sys.argv[1], 'w') as z:
    z.writestr('xl/worksheets/sheet1.xml', sheet)
`;
  const buildRes = spawnSync("python3", ["-c", pyBuild, xlsxPath], { encoding: "utf8" });
  assert.equal(buildRes.status, 0, buildRes.stderr);

  const db = new AgentDatabase(tmp);
  const finance = new FinanceService({
    getConfig: () => ({ dataDir: tmp, finance: { billsInboxDir: path.join(tmp, "bills"), monthlyBudget: 0 } }),
    db,
    deepseek: { isReady: () => false },
    onLog: () => {},
  });

  const summary = finance.importBillFile(xlsxPath, "wechat-sparse.xlsx");
  assert.equal(summary.platform, "wechat_pay");
  assert.equal(summary.imported, 1);
  const items = db.listExpenses(10);
  assert.equal(items.length, 1);
  assert.equal(items[0].merchant, "瑞幸咖啡");
  assert.equal(items[0].amount, 19.9);
  assert.equal(items[0].direction, "expense");
  assert.equal(items[0].external_tx_id, "WX998877");

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("#4 & #5 timezone normalization deduplicates +08:00 manual logs and bank split/signed CSVs keep income vs expense accurate", () => {
  const tmp = makeTempDir();
  const db = new AgentDatabase(tmp);

  // Manual expense inserted with raw +08:00 offset (like Hermes MCP sends)
  db.insertExpense({
    id: "wechat-tz-1",
    occurred_at: "2026-12-28T12:10:00+08:00",
    amount: 38.5,
    merchant: "麦当劳",
    category: "餐饮",
    source: "wechat-direct",
    platform: "manual",
  });

  const finance = new FinanceService({
    getConfig: () => ({ dataDir: tmp, finance: { billsInboxDir: path.join(tmp, "bills"), monthlyBudget: 0 } }),
    db,
    deepseek: { isReady: () => false },
    onLog: () => {},
  });

  // Official Alipay CSV at 12:12 (+08:00 -> UTC) MUST merge instead of double-counting
  const alipayCsv = [
    "交易时间,交易分类,交易对方,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号",
    "2026-12-28 12:12:00,餐饮美食,麦当劳餐厅,午餐,支出,38.50,余额,交易成功,ALI_TZ_1",
  ].join("\n");
  const rAli = finance.importBillBuffer(Buffer.from(alipayCsv, "utf8"), "ali.csv");
  assert.equal(rAli.merged_duplicates, 1);
  assert.equal(rAli.imported, 0);

  // Bank CSV with split 收入金额 / 支出金额 + 账户余额 column
  const splitBankCsv = [
    "交易日期,对方户名,收入金额,支出金额,账户余额,摘要",
    "2026-12-28 09:00:00,奖学金发放,2000.00,,5000.00,补助",
    "2026-12-28 10:30:00,校园书店,,65.00,4935.00,购书",
  ].join("\n");
  const rSplit = finance.importBillBuffer(Buffer.from(splitBankCsv, "utf8"), "bank-split.csv");
  assert.equal(rSplit.imported, 2);

  // Bank CSV with signed amount and no 收/支 column
  const signedBankCsv = [
    "交易日期,商户名称,交易金额,备注",
    "2026-12-28 15:00:00,兼职稿费,+300.00,入账",
    "2026-12-28 16:00:00,海底捞,-188.00,聚餐",
  ].join("\n");
  const rSigned = finance.importBillBuffer(Buffer.from(signedBankCsv, "utf8"), "bank-signed.csv");
  assert.equal(rSigned.imported, 2);

  const all = db.listExpenses(20);
  const incomes = all.filter((x) => x.direction === "income");
  const expenses = all.filter((x) => x.direction === "expense");
  assert.equal(incomes.length, 2);
  assert.equal(incomes.reduce((s, x) => s + x.amount, 0), 2300);
  assert.equal(expenses.length, 3); // 38.5 + 65 + 188
  assert.equal(expenses.reduce((s, x) => s + x.amount, 0), 291.5);

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("#6 L0 hard block catches multiline bank card + PIN OCR text", () => {
  const res = sanitizeForCloud("招行银行卡 6222 0202 1234 5678\n密码：884822");
  assert.equal(res.blockedL0, true);
  assert.ok(res.l0Reasons.length >= 1);
});

test("#8 CalendarClient recovers to native helper after JXA fallback TTL expires", async () => {
  const client = new CalendarClient("/nonexistent");
  let nativeAttempts = 0;
  client.callNative = async () => {
    nativeAttempts += 1;
    if (nativeAttempts === 1) throw new Error("Calendar access was denied");
    return { ok: true, calendars: [{ id: "个人", title: "个人" }] };
  };
  // Force short-circuit failure to verify fallback TTL is set instead of permanent boolean
  await assert.rejects(() => client.call({ command: "list_calendars" }).catch((e) => { throw e; })).catch(() => {});
  assert.ok(client.jxaFallbackUntil > Date.now());
  // Simulate TTL expiry
  client.jxaFallbackUntil = Date.now() - 1;
  const recovered = await client.listCalendars();
  assert.equal(nativeAttempts, 2);
  assert.equal(recovered[0].title, "个人");
});

test("#9 TriageService restores privacy placeholders in notes and expense merchant/notes", async () => {
  const tmp = makeTempDir();
  const db = new AgentDatabase(tmp);
  const vault = new PrivateVault(tmp);
  vault.save({ addresses: ["阳光花园3栋502"], bank_hints: [], identities: ["姚测试"], custom: [] });
  const memory = new MemoryStore(tmp, db);

  let savedReminderNotes = "";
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
    deepseek: { isReady: () => false },
    reminders: {
      ensureList: async () => ({ ok: true }),
      create: async (listName, task) => {
        savedReminderNotes = task.notes;
        return { reminder_id: "r1", title: task.title, list_name: listName };
      },
    },
  });

  const ing = await service.ingestItem({
    text: "通知：姚测试明天去阳光花园3栋502拿包裹",
    source: "test",
  });
  await service.approveItem(ing.item.id, {
    category: "todo",
    tasks: [
      {
        title: "取包裹",
        notes: "收件人：[私密身份#1]，地点：[家庭住址#1]",
      },
    ],
  });
  assert.match(savedReminderNotes, /姚测试/);
  assert.match(savedReminderNotes, /阳光花园3栋502/);
  assert.doesNotMatch(savedReminderNotes, /\[家庭住址#1\]/);

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("#12 scanBillsInbox quarantines malformed bill files into .failed/ to prevent retry loops", async () => {
  const tmp = makeTempDir();
  const billsDir = path.join(tmp, "bills");
  fs.mkdirSync(billsDir, { recursive: true });
  const badCsv = path.join(billsDir, "corrupt.csv");
  fs.writeFileSync(badCsv, "not,a,valid,bill\nfoo,bar,baz,qux\n", "utf8");
  const past = new Date(Date.now() - 5000);
  fs.utimesSync(badCsv, past, past);

  const db = new AgentDatabase(tmp);
  const finance = new FinanceService({
    getConfig: () => ({ dataDir: tmp, finance: { billsInboxDir: billsDir, monthlyBudget: 0 } }),
    db,
    deepseek: { isReady: () => false },
    onLog: () => {},
  });

  await finance.scanBillsInbox();
  assert.equal(fs.existsSync(badCsv), false);
  const failedDir = path.join(billsDir, ".failed");
  assert.equal(fs.existsSync(failedDir), true);
  assert.equal(fs.readdirSync(failedDir).length, 1);

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("#13 loadConfig guards numeric settings against NaN poisoning", () => {
  const tmp = makeTempDir();
  const cfgPath = path.join(tmp, "local.json");
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      host: "127.0.0.1",
      port: 47321,
      token: "0123456789abcdef0123456789abcdef",
      proactive: {
        crunch_check_minutes: "not-a-number",
        buffer_minutes: "",
        default_estimated_minutes: null,
      },
      finance: { monthly_budget: "abc" },
    }),
    "utf8",
  );

  const prev = process.env.PERSONAL_AGENT_CONFIG;
  process.env.PERSONAL_AGENT_CONFIG = cfgPath;
  try {
    const loaded = loadConfig();
    assert.equal(loaded.proactive.crunchCheckMinutes, 30);
    assert.equal(loaded.proactive.bufferMinutes, 15);
    assert.equal(loaded.proactive.defaultEstimatedMinutes, 30);
    assert.equal(loaded.finance.monthlyBudget, 0);
  } finally {
    if (prev === undefined) delete process.env.PERSONAL_AGENT_CONFIG;
    else process.env.PERSONAL_AGENT_CONFIG = prev;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
