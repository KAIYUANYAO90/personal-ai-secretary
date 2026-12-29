import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AgentDatabase } from "../src/db.mjs";
import { FinanceService } from "../src/finance.mjs";
import { validatePublicWatchUrl, WatcherEngine } from "../src/watcher.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "personal-agent-p3-"));
}

test("FinanceService parses Alipay & Bank CSVs, deduplicates cross-platform & manual logs, filters transfers/refunds, detects subscriptions, and sends only aggregated stats to DeepSeek", async () => {
  const tmp = makeTempDir();
  const db = new AgentDatabase(tmp);
  const now = new Date("2026-12-28T14:00:00+08:00");

  // Pre-seed a manual quick log from WeChat: McDonald's 38.5 at 12:10
  db.insertExpense({
    id: "manual-1",
    occurred_at: new Date("2026-12-28T12:10:00+08:00").toISOString(),
    amount: 38.5,
    merchant: "麦当劳",
    category: "餐饮",
    source: "wechat-direct",
    platform: "manual",
  });

  let cloudPayload = "";
  const mockDeepSeek = {
    isReady: () => true,
    chatJSON: async (messages) => {
      cloudPayload = messages[1].content;
      return {
        model: "deepseek-flash",
        parsed: {
          headline: "本周消费以餐饮和订阅为主",
          highlights: ["餐饮占比最高", "iCloud 订阅即将续费"],
          advice: ["控制咖啡外卖频次"],
          summary_md: "本周共支出 ¥158.50，建议留意 iCloud 续费。",
        },
      };
    },
  };

  const finance = new FinanceService({
    getConfig: () => ({
      dataDir: tmp,
      finance: { billsInboxDir: path.join(tmp, "bills"), monthlyBudget: 3000 },
    }),
    db,
    deepseek: mockDeepSeek,
    onLog: () => {},
  });

  // 1. Import Alipay CSV containing:
  // - Duplicate of manual McDonald's 38.5 (should merge, not double count!)
  // - Normal expense: iCloud 21.00 (subscription)
  // - Normal expense: Didi 99.00 (transport)
  // - Refunded order (should filter)
  // - Yu'e Bao internal transfer (should filter)
  const alipayCsv = [
    "支付宝交易记录明细查询",
    "导出时间: 2026-12-28",
    "交易时间,交易分类,交易对方,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号",
    "2026-12-28 12:12:00,餐饮美食,麦当劳餐厅,巨无霸套餐,支出,38.50,招商银行储蓄卡(6222021234567890),交易成功,ALI001",
    "2026-12-26 09:00:00,数码电器,Apple.com/bill,iCloud+ 200GB自动续费,支出,21.00,余额,交易成功,ALI002",
    "2026-12-27 18:30:00,交通出行,滴滴出行,快车,支出,99.00,招商银行,交易成功,ALI003",
    "2026-12-27 10:00:00,日用百货,某网店,退款商品,支出,200.00,余额,已全额退款,ALI004",
    "2026-12-27 11:00:00,投资理财,余额宝,转入余额宝,不计收支,500.00,银行卡,交易成功,ALI005",
  ].join("\n");

  const r1 = finance.importBillBuffer(Buffer.from(alipayCsv, "utf8"), "alipay.csv");
  assert.equal(r1.platform, "alipay");
  assert.equal(r1.imported, 2); // iCloud + Didi
  assert.equal(r1.merged_duplicates, 1); // McDonald's merged with manual-1
  assert.equal(r1.filtered_refund_or_transfer, 2); // Refund + Yu'e Bao

  // Re-importing same CSV should be 100% idempotent
  const r1Again = finance.importBillBuffer(Buffer.from(alipayCsv, "utf8"), "alipay.csv");
  assert.equal(r1Again.imported, 0);

  // 2. Import Bank CSV containing duplicate third-party Alipay charge for Didi 99.00
  const bankCsv = [
    "交易日期,商户名称,收支,交易金额,备注",
    "2026-12-27 18:31:00,支付宝-快捷支付,支出,99.00,财付通/支付宝代扣",
  ].join("\n");
  const r2 = finance.importBillBuffer(Buffer.from(bankCsv, "utf8"), "bank.csv");
  assert.equal(r2.merged_duplicates, 1);
  assert.equal(r2.imported, 0);

  // 3. Weekly report uses Aggregation-before-LLM (no card numbers, accurate total = 38.5 + 21 + 99 = 158.5)
  const report = await finance.generateWeeklyReport(now);
  assert.equal(report.aggregate.week_spend, 158.5);
  assert.equal(report.aggregate.transaction_count, 3);
  assert.equal(report.aggregate.subscriptions.length, 1);
  assert.doesNotMatch(cloudPayload, /6222021234567890/);
  assert.doesNotMatch(cloudPayload, /ALI001/);
  assert.match(report.summary_md, /158\.50/);

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("WatcherEngine blocks private/loopback SSRF URLs and triggers silently only on real condition change", async () => {
  assert.throws(() => validatePublicWatchUrl("http://127.0.0.1:47321/review"));
  assert.throws(() => validatePublicWatchUrl("http://192.168.0.1/admin"));
  assert.throws(() => validatePublicWatchUrl("http://169.254.169.254/latest/meta-data"));

  const tmp = makeTempDir();
  const db = new AgentDatabase(tmp);
  let pageBody = "<html><body><h1>通知列表</h1><p>当前价格 ¥680，暂未开放</p></body></html>";
  const notifications = [];

  const engine = new WatcherEngine({
    getConfig: () => ({ proactive: { desktopNotifications: true } }),
    db,
    fetchFn: async () => ({ ok: true, status: 200, text: async () => pageBody }),
    notifyFn: async (n) => {
      notifications.push(n);
      return true;
    },
    onLog: () => {},
  });

  // 1. Price watcher (target <= 500)
  const pw = engine.createWatcher({
    name: "机票降价监控",
    kind: "price_below",
    url: "https://example.com/flight",
    config: { threshold: 500 },
  });
  const c1 = await engine.checkWatcher(pw.id);
  assert.equal(c1.evalRes.triggered, false); // 680 > 500 -> silent!
  assert.equal(notifications.length, 0);

  pageBody = "<html><body><h1>通知列表</h1><p>特价 ¥450，立即抢购</p></body></html>";
  const c2 = await engine.checkWatcher(pw.id);
  assert.equal(c2.evalRes.triggered, true); // 450 <= 500 -> alert!
  assert.equal(notifications.length, 1);

  // Same price again -> stay silent!
  const c3 = await engine.checkWatcher(pw.id);
  assert.equal(c3.evalRes.triggered, false);
  assert.equal(notifications.length, 1);

  // 2. Keyword watcher
  const kw = engine.createWatcher({
    name: "教务处报名通知",
    kind: "url_keyword",
    url: "https://example.com/jwc",
    config: { keyword: "报名开始", mode: "appear" },
  });
  const k1 = await engine.checkWatcher(kw.id);
  assert.equal(k1.evalRes.triggered, false);
  pageBody = "<html><body>最新公告：2027春季选课报名开始！</body></html>";
  const k2 = await engine.checkWatcher(kw.id);
  assert.equal(k2.evalRes.triggered, true);
  assert.equal(notifications.length, 2);
  assert.equal(db.listWatcherEvents(10).length, 2);

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
