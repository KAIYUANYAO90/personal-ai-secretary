import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AgentDatabase } from "../src/db.mjs";

test("wechat_actions tracking and finance summary aggregation work cleanly", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "personal-agent-wechat-"));
  const db = new AgentDatabase(tmp);

  const e1 = db.insertExpense({
    id: "exp-1",
    amount: 38.5,
    merchant: "麦当劳",
    category: "餐饮",
    source: "wechat-direct",
    notes: "午饭",
  });
  const e2 = db.insertExpense({
    id: "exp-2",
    amount: 26,
    merchant: "滴滴出行",
    category: "交通",
    source: "wechat-direct",
    notes: "打车",
  });
  assert.equal(e1.amount, 38.5);
  assert.equal(e2.amount, 26);

  const act = db.insertWechatAction({
    id: "act-1",
    action_type: "expense",
    target_id: "exp-2",
    summary: "记账：¥26 滴滴出行",
  });
  assert.equal(act.action_type, "expense");

  const sumBefore = db.getFinanceSummary(7);
  assert.equal(sumBefore.count, 2);
  assert.equal(sumBefore.total_amount, 64.5);
  assert.equal(sumBefore.by_category["餐饮"], 38.5);
  assert.equal(sumBefore.by_category["交通"], 26);

  // Undo latest wechat action
  const latest = db.getLatestActiveWechatAction();
  assert.equal(latest.id, "act-1");
  db.markExpenseUndone(latest.target_id);
  db.markWechatActionUndone(latest.id);

  assert.equal(db.getLatestActiveWechatAction(), null);
  const sumAfter = db.getFinanceSummary(7);
  assert.equal(sumAfter.count, 1);
  assert.equal(sumAfter.total_amount, 38.5);

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
