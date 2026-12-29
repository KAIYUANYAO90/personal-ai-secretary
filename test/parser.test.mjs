import assert from "node:assert/strict";
import test from "node:test";
import { parseCapture } from "../src/parser.mjs";
import { isPrivateOrLoopbackAddress } from "../src/network.mjs";
import { redactText } from "../src/redaction.mjs";

const NOW = new Date(2026, 11, 28, 10, 0, 0);

test("parses a relative date and afternoon time", () => {
  const result = parseCapture(
    {
      text: "明天下午3点提醒我给王总发合同",
      source: "test",
    },
    { now: NOW },
  );
  assert.equal(result.questions.length, 0);
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].title, "给王总发合同");
  assert.equal(result.tasks[0].precision, "exact");
  assert.match(result.tasks[0].remind_at, /^2026-12-29T07:00:00\.000Z$/);
});

test("records a task without a date as unscheduled", () => {
  const result = parseCapture(
    { text: "提醒我给妈妈买生日礼物", source: "test" },
    { now: NOW },
  );
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].title, "给妈妈买生日礼物");
  assert.equal(result.tasks[0].precision, "unscheduled");
  assert.equal(result.tasks[0].remind_at, undefined);
});

test("parses weekday deadlines", () => {
  const result = parseCapture(
    { text: "周五前交周报", source: "test" },
    { now: NOW },
  );
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].title, "交周报");
  assert.equal(result.tasks[0].precision, "deadline_date");
  assert.match(result.tasks[0].due_at, /^2027-01-01T10:00:00\.000Z$/);
  assert.match(result.tasks[0].remind_at, /^2027-01-01T01:00:00\.000Z$/);
});

test("parses next-week weekdays without adding an extra week", () => {
  const monday = parseCapture(
    { text: "下周一提醒我提交计划", source: "test" },
    { now: NOW },
  );
  assert.match(monday.tasks[0].due_at, /^2027-01-04T10:00:00\.000Z$/);

  const wednesday = parseCapture(
    { text: "下周三下午2点提醒我复盘", source: "test" },
    { now: NOW },
  );
  assert.match(wednesday.tasks[0].remind_at, /^2027-01-06T06:00:00\.000Z$/);
});

test("handles the colloquial 的时候 phrase", () => {
  const result = parseCapture(
    { text: "下午3点的时候提醒我给王总发合同", source: "test" },
    { now: NOW },
  );
  assert.equal(result.tasks[0].title, "给王总发合同");
});

test("does not turn a noisy full-screen OCR dump into one giant reminder", () => {
  const noisyScreen = [
    "快捷指令",
    "获取 URL 内容",
    "Authorization",
    "Content-Type",
    "请求体",
    "屏幕里全是菜单和其他内容",
    "这里没有明确的任务句子",
    "只是应用界面里的说明文字",
  ].join("\n");
  const result = parseCapture(
    { text: noisyScreen, source: "iphone-shortcut" },
    { now: NOW },
  );
  assert.equal(result.tasks.length, 0);
  assert.equal(result.questions.length, 1);
});

test("extracts only the explicit task line from a long OCR capture", () => {
  const screenWithOneTask = [
    "这是聊天窗口顶部",
    "今天工作很多",
    "王总：提醒我明天下午3点给客户发合同",
    "下面还有表情和输入框",
    "会议链接",
  ].join("\n");
  const result = parseCapture(
    { text: screenWithOneTask, source: "iphone-shortcut" },
    { now: NOW },
  );
  assert.equal(result.tasks.length, 1);
  assert.match(result.tasks[0].title, /给客户发合同/);
});

test("accepts explicit structured tasks", () => {
  const result = parseCapture({
    source: "shortcut",
    tasks: [
      {
        title: "提交报销单",
        due_at: "2026-12-30T18:00:00+08:00",
        remind_at: "2026-12-30T09:00:00+08:00",
        priority: "高",
      },
    ],
  });
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].priority, 1);
  assert.equal(result.tasks[0].due_at, "2026-12-30T10:00:00.000Z");
});

test("redacts common sensitive values without touching amounts", () => {
  const result = redactText(
    "电话13800138000，邮箱 me@example.com，卡号 6222 0212 3456 7890，餐费128元",
  );
  assert.equal(result.findings.phone, 1);
  assert.equal(result.findings.email, 1);
  assert.equal(result.findings.bank_card, 1);
  assert.match(result.text, /\[手机号\]/);
  assert.match(result.text, /\[邮箱\]/);
  assert.match(result.text, /\[银行卡号\]/);
  assert.match(result.text, /128元/);
});

test("only accepts loopback and private-network clients", () => {
  assert.equal(isPrivateOrLoopbackAddress("127.0.0.1"), true);
  assert.equal(isPrivateOrLoopbackAddress("::1"), true);
  assert.equal(isPrivateOrLoopbackAddress("::ffff:192.168.0.5"), true);
  assert.equal(isPrivateOrLoopbackAddress("100.64.12.5"), true);
  assert.equal(isPrivateOrLoopbackAddress("8.8.8.8"), false);
  assert.equal(isPrivateOrLoopbackAddress("2001:4860:4860::8888"), false);
});
