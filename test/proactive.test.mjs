import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AgentDatabase } from "../src/db.mjs";
import {
  buildDailyPlan,
  computeBusyMinutesInWindow,
  evaluateTaskUrgency,
  isWithinQuietHours,
  ProactiveAgent,
} from "../src/proactive.mjs";

test("evaluateTaskUrgency flags critical crunch when remaining time barely covers estimated minutes", () => {
  const now = new Date(2026, 11, 28, 16, 0, 0);
  // Due in 80 mins, needs 60 mins -> slack = 20 mins -> critical!
  const criticalTask = evaluateTaskUrgency(
    {
      id: "t1",
      title: "交实验报告",
      due_at: new Date(2026, 11, 28, 17, 20, 0).toISOString(),
      estimated_minutes: 60,
    },
    now,
    15,
  );
  assert.equal(criticalTask.urgency, "critical");
  assert.equal(criticalTask.slack_minutes, 20);
  assert.match(criticalTask.crunch_hint, /再拖 20分钟 就做不完了/);

  // Due in 40 mins, needs 90 mins -> slack = -50 -> critical (not enough time!)
  const impossible = evaluateTaskUrgency(
    {
      id: "t2",
      title: "写大作业",
      due_at: new Date(2026, 11, 28, 16, 40, 0).toISOString(),
      estimated_minutes: 90,
    },
    now,
  );
  assert.equal(impossible.urgency, "critical");
  assert.match(impossible.crunch_hint, /时间已经不够了/);
});

test("buildDailyPlan detects daily workload overload when sum of estimated minutes exceeds remaining day", () => {
  const now = new Date(2026, 11, 28, 19, 0, 0); // 4h left until 23:00
  const plan = buildDailyPlan(
    [
      {
        id: "a",
        title: "任务A",
        due_at: new Date(2026, 11, 28, 22, 30, 0).toISOString(),
        estimated_minutes: 150,
      },
      {
        id: "b",
        title: "任务B",
        due_at: new Date(2026, 11, 28, 23, 0, 0).toISOString(),
        estimated_minutes: 120,
      },
    ],
    { now, dayEndTime: "23:00", bufferMinutes: 15, pendingReviewCount: 2 },
  );
  assert.equal(plan.today_count, 2);
  assert.equal(plan.today_estimated_minutes, 270);
  assert.equal(plan.remaining_day_minutes, 240);
  assert.equal(plan.capacity_level, "danger");
  assert.equal(plan.pending_review_count, 2);
});

test("isWithinQuietHours handles midnight wrap-around correctly", () => {
  assert.equal(isWithinQuietHours(new Date(2026, 11, 28, 23, 30), "23:00", "07:30"), true);
  assert.equal(isWithinQuietHours(new Date(2026, 11, 28, 6, 45), "23:00", "07:30"), true);
  assert.equal(isWithinQuietHours(new Date(2026, 11, 28, 16, 0), "23:00", "07:30"), false);
});

test("ProactiveAgent tick fires crunch alert once and respects cooldown + syncs completed reminders", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "personal-agent-proactive-"));
  const db = new AgentDatabase(tmp);
  const now = new Date(2026, 11, 28, 16, 0, 0);

  db.insertTask({
    id: "task-1",
    title: "提交周报",
    due_at: new Date(2026, 11, 28, 17, 0, 0).toISOString(),
    estimated_minutes: 45, // slack = 15m -> critical
    reminder_id: "rem-1",
  });

  const sentAlerts = [];
  let reminderCompleted = false;
  const agent = new ProactiveAgent({
    getConfig: () => ({
      port: 47321,
      reminders: { listName: "Agent 收件箱" },
      proactive: {
        enabled: true,
        desktopNotifications: true,
        morningBriefTime: "08:30",
        eveningReviewTime: "21:00",
        dayEndTime: "23:00",
        quietHoursStart: "23:00",
        quietHoursEnd: "07:30",
        crunchCheckMinutes: 30,
        bufferMinutes: 15,
        defaultEstimatedMinutes: 30,
        useAiCopy: false,
      },
    }),
    db,
    reminders: {
      get: async () => ({
        ok: true,
        reminder: {
          id: "rem-1",
          title: "提交周报",
          completed: reminderCompleted,
          due_at: new Date(2026, 11, 28, 17, 0, 0).toISOString(),
        },
      }),
    },
    deepseek: { isReady: () => false },
    notifyFn: async (msg) => {
      sentAlerts.push(msg);
      return true;
    },
    onLog: () => {},
  });

  // First tick should fire crunch_alert
  const r1 = await agent.tick(now);
  assert.deepEqual(r1.actions, ["crunch_alert"]);
  assert.equal(sentAlerts.length, 1);
  assert.match(sentAlerts[0].title, /快做不完了/);

  // Second tick 5 minutes later should respect 30-min cooldown
  const r2 = await agent.tick(new Date(now.getTime() + 5 * 60000));
  assert.deepEqual(r2.actions, []);
  assert.equal(sentAlerts.length, 1);

  // When user checks off the reminder in Apple Reminders, sync marks task done and stops nagging
  reminderCompleted = true;
  const r3 = await agent.tick(new Date(now.getTime() + 35 * 60000));
  assert.deepEqual(r3.actions, []);
  assert.equal(db.getTask("task-1").status, "done");

  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("computeBusyMinutesInWindow merges overlapping calendar events and buildDailyPlan deducts calendar time from net free time", () => {
  const now = new Date(2026, 11, 28, 17, 0, 0); // 6h (360m) left until 23:00
  const events = [
    {
      id: "e1",
      title: "专业课",
      start_at: new Date(2026, 11, 28, 17, 30, 0).toISOString(),
      end_at: new Date(2026, 11, 28, 19, 30, 0).toISOString(), // 120m
      all_day: false,
    },
    {
      id: "e2",
      title: "重叠组会",
      start_at: new Date(2026, 11, 28, 19, 0, 0).toISOString(),
      end_at: new Date(2026, 11, 28, 20, 30, 0).toISOString(), // extends by 60m -> merged 180m
      all_day: false,
    },
    {
      id: "e3",
      title: "全天提醒不扣工时",
      start_at: new Date(2026, 11, 28, 0, 0, 0).toISOString(),
      end_at: new Date(2026, 11, 28, 23, 59, 0).toISOString(),
      all_day: true,
    },
  ];
  const dayEnd = new Date(2026, 11, 28, 23, 0, 0);
  const busy = computeBusyMinutesInWindow(events, now.getTime(), dayEnd.getTime());
  assert.equal(busy, 180);

  // Remaining day = 360m, calendar busy = 180m -> net free = 180m.
  // Tasks need 210m -> exceeds net free -> danger!
  const plan = buildDailyPlan(
    [
      {
        id: "t1",
        title: "复习并交作业",
        due_at: new Date(2026, 11, 28, 22, 50, 0).toISOString(),
        estimated_minutes: 210,
      },
    ],
    { now, dayEndTime: "23:00", calendarEvents: events },
  );
  assert.equal(plan.remaining_day_minutes, 360);
  assert.equal(plan.calendar_busy_minutes, 180);
  assert.equal(plan.net_free_minutes, 180);
  assert.equal(plan.capacity_level, "danger");
  assert.match(plan.headline, /扣掉今日日历已占的 3小时/);
});
