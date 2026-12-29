import crypto from "node:crypto";
import { spawn } from "node:child_process";

function parseHHMM(str, fallbackHour, fallbackMin) {
  const m = String(str ?? "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return { hour: fallbackHour, minute: fallbackMin };
  const hour = Math.max(0, Math.min(23, Number(m[1])));
  const minute = Math.max(0, Math.min(59, Number(m[2])));
  return { hour, minute };
}

function toLocalDateKey(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatDuration(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if (m < 60) return `${m}分钟`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}小时${rem}分钟` : `${h}小时`;
}

export function isWithinQuietHours(now, startStr = "23:00", endStr = "07:30") {
  const s = parseHHMM(startStr, 23, 0);
  const e = parseHHMM(endStr, 7, 30);
  const cur = now.getHours() * 60 + now.getMinutes();
  const start = s.hour * 60 + s.minute;
  const end = e.hour * 60 + e.minute;
  if (start === end) return false;
  if (start < end) {
    return cur >= start && cur < end;
  }
  // Spans midnight (e.g. 23:00 -> 07:30)
  return cur >= start || cur < end;
}

export function evaluateTaskUrgency(task, now = new Date(), bufferMinutes = 15) {
  const est = Math.max(5, Number(task.estimated_minutes) || 30);
  const nowMs = now.getTime();
  const endOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999,
  ).getTime();

  if (!task.due_at) {
    return {
      ...task,
      estimated_minutes: est,
      urgency: "unscheduled",
      urgency_rank: 4,
      is_today_scope: false,
      remaining_minutes: null,
      slack_minutes: null,
      must_start_at: null,
      crunch_hint: `预计需 ${formatDuration(est)}（未设截止时间）`,
    };
  }

  const dueMs = new Date(task.due_at).getTime();
  if (Number.isNaN(dueMs)) {
    return {
      ...task,
      estimated_minutes: est,
      urgency: "unscheduled",
      urgency_rank: 4,
      is_today_scope: false,
      remaining_minutes: null,
      slack_minutes: null,
      must_start_at: null,
      crunch_hint: `预计需 ${formatDuration(est)}`,
    };
  }

  const remainingMinutes = Math.round((dueMs - nowMs) / 60000);
  const slackMinutes = remainingMinutes - est;
  const mustStartMs = dueMs - (est + bufferMinutes) * 60000;
  const mustStartAt = new Date(mustStartMs).toISOString();
  const isToday = dueMs <= endOfToday;

  let urgency = "upcoming";
  let urgencyRank = 3;
  let crunchHint = "";

  if (remainingMinutes <= 0) {
    urgency = "overdue";
    urgencyRank = 0;
    crunchHint = `已逾期 ${formatDuration(Math.abs(remainingMinutes))}！预计还需 ${formatDuration(est)}，立刻处理`;
  } else if (slackMinutes <= 0) {
    urgency = "critical";
    urgencyRank = 0;
    crunchHint = `时间已经不够了！距截止仅剩 ${formatDuration(remainingMinutes)}，但预计要做 ${formatDuration(est)}，马上动手！`;
  } else if (slackMinutes <= 30) {
    urgency = "critical";
    urgencyRank = 1;
    crunchHint = `再拖 ${formatDuration(slackMinutes)} 就做不完了（预计耗时 ${formatDuration(est)}）`;
  } else if (slackMinutes <= 120) {
    urgency = "urgent";
    urgencyRank = 2;
    crunchHint = `工期吃紧：最晚 ${formatDuration(slackMinutes)} 内开工（预计耗时 ${formatDuration(est)}）`;
  } else if (isToday) {
    urgency = "today";
    urgencyRank = 2;
    crunchHint = `今日截止 · 预计 ${formatDuration(est)} · 剩余余裕 ${formatDuration(slackMinutes)}`;
  } else {
    urgency = "upcoming";
    urgencyRank = 3;
    crunchHint = `预计 ${formatDuration(est)} · 距截止还有 ${formatDuration(remainingMinutes)}`;
  }

  return {
    ...task,
    estimated_minutes: est,
    urgency,
    urgency_rank: urgencyRank,
    is_today_scope: isToday || remainingMinutes <= 0 || urgency === "critical",
    remaining_minutes: remainingMinutes,
    slack_minutes: slackMinutes,
    must_start_at: mustStartAt,
    crunch_hint: crunchHint,
  };
}

export function computeBusyMinutesInWindow(events, windowStartMs, windowEndMs) {
  if (!Array.isArray(events) || windowEndMs <= windowStartMs) return 0;
  const intervals = [];
  for (const ev of events) {
    if (ev.all_day) continue;
    const s = new Date(ev.start_at).getTime();
    const e = new Date(ev.end_at).getTime();
    if (Number.isNaN(s) || Number.isNaN(e) || e <= s) continue;
    const clampedStart = Math.max(windowStartMs, s);
    const clampedEnd = Math.min(windowEndMs, e);
    if (clampedEnd > clampedStart) {
      intervals.push([clampedStart, clampedEnd]);
    }
  }
  if (intervals.length === 0) return 0;
  intervals.sort((a, b) => a[0] - b[0]);
  let mergedMinutes = 0;
  let [curStart, curEnd] = intervals[0];
  for (let i = 1; i < intervals.length; i += 1) {
    const [ns, ne] = intervals[i];
    if (ns <= curEnd) {
      curEnd = Math.max(curEnd, ne);
    } else {
      mergedMinutes += (curEnd - curStart) / 60000;
      curStart = ns;
      curEnd = ne;
    }
  }
  mergedMinutes += (curEnd - curStart) / 60000;
  return Math.round(mergedMinutes);
}

export function buildDailyPlan(openTasks, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const dayEndTime = options.dayEndTime ?? "23:00";
  const bufferMinutes = options.bufferMinutes ?? 15;
  const pendingReviewCount = Number(options.pendingReviewCount ?? 0);
  const calendarEvents = Array.isArray(options.calendarEvents)
    ? options.calendarEvents
    : [];
  const calendarError = options.calendarError ?? null;

  const evaluated = openTasks
    .map((t) => evaluateTaskUrgency(t, now, bufferMinutes))
    .sort((a, b) => {
      if (a.urgency_rank !== b.urgency_rank) return a.urgency_rank - b.urgency_rank;
      const aSlack = a.slack_minutes ?? Number.POSITIVE_INFINITY;
      const bSlack = b.slack_minutes ?? Number.POSITIVE_INFINITY;
      return aSlack - bSlack;
    });

  const todayTasks = evaluated.filter((t) => t.is_today_scope);
  const unscheduledTasks = evaluated.filter((t) => t.urgency === "unscheduled");
  const criticalTasks = evaluated.filter(
    (t) => t.urgency === "overdue" || t.urgency === "critical",
  );
  const urgentTasks = evaluated.filter((t) => t.urgency === "urgent");

  const todayEstimatedMinutes = todayTasks.reduce(
    (sum, t) => sum + t.estimated_minutes,
    0,
  );
  const allOpenEstimatedMinutes = evaluated.reduce(
    (sum, t) => sum + t.estimated_minutes,
    0,
  );

  const endParsed = parseHHMM(dayEndTime, 23, 0);
  const dayEndDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    endParsed.hour,
    endParsed.minute,
    0,
    0,
  );
  const remainingDayMinutes = Math.max(
    0,
    Math.round((dayEndDate.getTime() - now.getTime()) / 60000),
  );
  const calendarBusyMinutes = computeBusyMinutesInWindow(
    calendarEvents,
    now.getTime(),
    dayEndDate.getTime(),
  );
  const netFreeMinutes = Math.max(0, remainingDayMinutes - calendarBusyMinutes);

  const workloadRatio =
    netFreeMinutes > 0
      ? Math.round((todayEstimatedMinutes / netFreeMinutes) * 100) / 100
      : todayEstimatedMinutes > 0
        ? 2
        : 0;

  let capacityLevel = "relaxed";
  let headline = "今日节奏轻松，暂无紧急工期冲突。";
  if (criticalTasks.length > 0 || workloadRatio >= 1) {
    capacityLevel = "danger";
    if (criticalTasks.length > 0) {
      headline = `有 ${criticalTasks.length} 件事快做不完了！首推立刻做「${criticalTasks[0].title}」（预计 ${formatDuration(criticalTasks[0].estimated_minutes)}）`;
    } else if (calendarBusyMinutes > 0) {
      headline = `扣掉今日日历已占的 ${formatDuration(calendarBusyMinutes)}，你净空闲仅剩 ${formatDuration(netFreeMinutes)}，但待办共需 ${formatDuration(todayEstimatedMinutes)}，快抓紧做！`;
    } else {
      headline = `今日待办总耗时 ${formatDuration(todayEstimatedMinutes)}，已超过距 ${dayEndTime} 的剩余时间（${formatDuration(remainingDayMinutes)}），快抓紧！`;
    }
  } else if (urgentTasks.length > 0 || workloadRatio >= 0.7) {
    capacityLevel = "tight";
    headline =
      calendarBusyMinutes > 0
        ? `今日工期偏紧：日历已占 ${formatDuration(calendarBusyMinutes)}，净空闲 ${formatDuration(netFreeMinutes)}，待办需 ${formatDuration(todayEstimatedMinutes)}，建议现在开动。`
        : `今日工期偏紧：${todayTasks.length} 项待办共需 ${formatDuration(todayEstimatedMinutes)}，距 ${dayEndTime} 剩 ${formatDuration(remainingDayMinutes)}，建议现在开工。`;
  } else if (todayTasks.length > 0 || calendarEvents.length > 0) {
    capacityLevel = "normal";
    const parts = [];
    if (calendarEvents.length > 0) {
      parts.push(`今日日历 ${calendarEvents.length} 项日程（剩余占用 ${formatDuration(calendarBusyMinutes)}）`);
    }
    if (todayTasks.length > 0) {
      parts.push(`${todayTasks.length} 项待办（预计 ${formatDuration(todayEstimatedMinutes)}）`);
    }
    headline = `${parts.join(" · ")}，净空闲 ${formatDuration(netFreeMinutes)}。`;
  } else if (unscheduledTasks.length > 0) {
    capacityLevel = "normal";
    headline = `今日无硬性日程或截止，有 ${unscheduledTasks.length} 项待办清单（共预计 ${formatDuration(allOpenEstimatedMinutes)}）。`;
  }

  return {
    generated_at: now.toISOString(),
    day_end_time: dayEndTime,
    remaining_day_minutes: remainingDayMinutes,
    calendar_busy_minutes: calendarBusyMinutes,
    net_free_minutes: netFreeMinutes,
    calendar_events: calendarEvents,
    calendar_error: calendarError,
    today_count: todayTasks.length,
    today_estimated_minutes: todayEstimatedMinutes,
    all_open_count: evaluated.length,
    all_open_estimated_minutes: allOpenEstimatedMinutes,
    critical_count: criticalTasks.length,
    urgent_count: urgentTasks.length,
    pending_review_count: pendingReviewCount,
    workload_ratio: workloadRatio,
    capacity_level: capacityLevel,
    headline,
    tasks: evaluated,
  };
}

function escapeAppleScriptString(str) {
  return String(str ?? "")
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\r", " ")
    .replaceAll("\n", " ");
}

export function sendMacNotification({ title, subtitle = "", body, sound = "Glass" }) {
  return new Promise((resolve) => {
    const t = escapeAppleScriptString(title);
    const s = escapeAppleScriptString(subtitle);
    const b = escapeAppleScriptString(body);
    const snd = escapeAppleScriptString(sound);
    const script = `display notification "${b}" with title "${t}"${s ? ` subtitle "${s}"` : ""} sound name "${snd}"`;
    const child = spawn("osascript", ["-e", script], { stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

export class ProactiveAgent {
  constructor({
    getConfig,
    db,
    reminders,
    calendar = null,
    deepseek,
    notifyFn = sendMacNotification,
    onLog = console.log,
  }) {
    this.getConfig = getConfig;
    this.db = db;
    this.reminders = reminders;
    this.calendar = calendar;
    this.deepseek = deepseek;
    this.notifyFn = notifyFn;
    this.onLog = onLog;
    this.timer = null;
    this.ticking = false;
    this.cachedCalendarEvents = [];
    this.lastCalendarSyncAt = 0;
    this.lastCalendarError = null;
  }

  async syncTodayCalendar({ force = false, now = new Date() } = {}) {
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    if (!force && Date.now() - this.lastCalendarSyncAt < 60000 && this.lastCalendarSyncAt > 0) {
      return { events: this.cachedCalendarEvents, error: this.lastCalendarError };
    }

    const localEvents = this.db.listActiveCalendarEventsInRange(
      startOfDay.toISOString(),
      endOfDay.toISOString(),
    );

    if (!this.calendar) {
      this.cachedCalendarEvents = localEvents;
      this.lastCalendarSyncAt = Date.now();
      return { events: localEvents, error: null };
    }

    try {
      const appleEvents = await this.calendar.listEvents(
        startOfDay.toISOString(),
        endOfDay.toISOString(),
      );
      this.cachedCalendarEvents = appleEvents;
      this.lastCalendarError = null;
      this.lastCalendarSyncAt = Date.now();
      return { events: appleEvents, error: null };
    } catch (err) {
      this.lastCalendarError = err.message;
      this.cachedCalendarEvents = localEvents;
      this.lastCalendarSyncAt = Date.now();
      return { events: localEvents, error: err.message };
    }
  }

  async createQuickCalendarEvent({
    title,
    start_at,
    end_at,
    all_day = false,
    location = "",
    notes = "",
    calendar = "",
  }) {
    const cfg = this.getConfig();
    const cleanedTitle = String(title ?? "").trim();
    if (!cleanedTitle) throw new Error("日程标题不能为空。");
    if (!start_at) throw new Error("日程必须指定开始时间。");
    const startMs = new Date(start_at).getTime();
    if (Number.isNaN(startMs)) throw new Error("无效的开始时间。");
    const endMs = end_at ? new Date(end_at).getTime() : startMs + 60 * 60000;
    const finalEnd = Number.isNaN(endMs) || endMs <= startMs
      ? new Date(startMs + 60 * 60000).toISOString()
      : new Date(endMs).toISOString();
    const finalStart = new Date(startMs).toISOString();

    const id = crypto.randomUUID();
    const marker = `cal-${id}`;
    let appleEventId = null;
    let calendarTitle = calendar || cfg.calendar?.calendarName || "默认日历";

    if (this.calendar) {
      const created = await this.calendar.createEvent({
        calendar: calendar || cfg.calendar?.calendarName || "",
        title: cleanedTitle,
        start_at: finalStart,
        end_at: finalEnd,
        all_day: Boolean(all_day),
        location,
        notes: notes || "来源：今日作战台快速新建",
        agent_id: marker,
      });
      appleEventId = created.event_id;
      calendarTitle = created.calendar_title || calendarTitle;
    }

    const saved = this.db.insertCalendarEvent({
      id,
      title: cleanedTitle,
      start_at: finalStart,
      end_at: finalEnd,
      all_day: Boolean(all_day),
      location,
      calendar_name: calendarTitle,
      event_id: appleEventId,
      review_item_id: null,
      source: "cockpit-manual",
      notes,
    });
    await this.syncTodayCalendar({ force: true });
    this.db.audit("calendar.created_quick", id, { start_at: finalStart, end_at: finalEnd });
    return saved;
  }

  start() {
    if (this.timer) return;
    // Check every 60 seconds
    this.timer = setInterval(() => {
      this.tick().catch((err) => {
        this.onLog(`[proactive] 巡检异常：${err.message}`);
      });
    }, 60 * 1000);
    // Initial light sync after startup
    setTimeout(() => {
      this.syncRemindersStatus().catch(() => {});
    }, 3000);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async syncRemindersStatus() {
    const openTasks = this.db.listTasks({ status: "open", limit: 100 });
    let syncedCompleted = 0;
    let syncedUpdated = 0;

    for (const task of openTasks) {
      if (!task.reminder_id) continue;
      try {
        const res = await this.reminders.get(task.reminder_id);
        const rem = res?.reminder;
        if (!rem) continue;
        if (rem.completed) {
          this.db.updateTask(task.id, { status: "done" });
          syncedCompleted += 1;
        } else if (
          rem.title !== task.title ||
          (rem.due_at ?? null) !== (task.due_at ?? null)
        ) {
          this.db.updateTask(task.id, {
            title: rem.title,
            due_at: rem.due_at ?? null,
          });
          syncedUpdated += 1;
        }
      } catch (err) {
        // If user deleted the reminder directly in Apple Reminders, mark undone so we stop nagging
        if (/not found/i.test(err.message)) {
          this.db.updateTask(task.id, { status: "done" });
          syncedCompleted += 1;
        }
      }
    }
    return { syncedCompleted, syncedUpdated };
  }

  async createQuickTask({
    title,
    due_at = null,
    remind_at = null,
    estimated_minutes = 30,
    priority = 0,
    notes = "",
    source = "cockpit-manual",
  }) {
    const cfg = this.getConfig();
    const cleanedTitle = String(title ?? "").trim();
    if (!cleanedTitle) throw new Error("任务标题不能为空。");
    const est = Math.max(
      5,
      Math.min(1440, Math.round(Number(estimated_minutes) || 30)),
    );
    const bufferMin = cfg.proactive?.bufferMinutes ?? 15;
    let finalRemindAt = remind_at || null;
    if (due_at && !finalRemindAt) {
      const startMs = new Date(due_at).getTime() - (est + bufferMin) * 60000;
      if (Number.isFinite(startMs) && startMs > Date.now()) {
        finalRemindAt = new Date(startMs).toISOString();
      }
    }

    const taskId = crypto.randomUUID();
    const marker = `task-${taskId}:0`;
    const fullNotes = `${notes ? `${notes}\n` : ""}来源：${source}\n[预计耗时: ${est}分钟]`;

    await this.reminders.ensureList(cfg.reminders.listName);
    const created = await this.reminders.create(
      cfg.reminders.listName,
      {
        title: cleanedTitle,
        due_at,
        remind_at: finalRemindAt,
        priority,
        notes: fullNotes,
      },
      marker,
    );

    const task = this.db.insertTask({
      id: taskId,
      title: created.title,
      due_at,
      remind_at: finalRemindAt,
      estimated_minutes: est,
      priority,
      status: "open",
      reminder_id: created.reminder_id,
      review_item_id: null,
      source,
      notes: fullNotes,
    });
    this.db.audit("task.created_quick", taskId, {
      estimated_minutes: est,
      due_at,
    });
    return task;
  }

  getPlan(now = new Date()) {
    const cfg = this.getConfig();
    const openTasks = this.db.listTasks({ status: "open", limit: 100 });
    const stats = this.db.stats();
    return buildDailyPlan(openTasks, {
      now,
      dayEndTime: cfg.proactive.dayEndTime,
      bufferMinutes: cfg.proactive.bufferMinutes,
      pendingReviewCount: stats.reviewPending + stats.reviewBlockedL0,
      calendarEvents: this.cachedCalendarEvents,
      calendarError: this.lastCalendarError,
    });
  }

  async composeMessage(kind, plan) {
    const cfg = this.getConfig();
    const topTasks = plan.tasks.slice(0, 4).map((t) => ({
      title: t.title,
      urgency: t.urgency,
      estimated_minutes: t.estimated_minutes,
      slack_minutes: t.slack_minutes,
      crunch_hint: t.crunch_hint,
    }));

    // Try DeepSeek Flash for warm, punchy proactive copy when enabled
    if (cfg.proactive.useAiCopy && this.deepseek?.isReady?.()) {
      try {
        const aiMsg = await this.deepseek.composeProactiveMessage({
          kind,
          summaryData: {
            today_count: plan.today_count,
            today_estimated_minutes: plan.today_estimated_minutes,
            remaining_day_minutes: plan.remaining_day_minutes,
            pending_review_count: plan.pending_review_count,
            capacity_level: plan.capacity_level,
            top_tasks: topTasks,
          },
        });
        if (aiMsg.title && aiMsg.body) return aiMsg;
      } catch {
        // fallback cleanly to deterministic copy
      }
    }

    if (kind === "morning_brief") {
      if (plan.today_count === 0 && plan.all_open_count === 0) {
        return {
          title: "☀️ 今日待办清空",
          body: "目前没有待办事项，轻松安排今天吧！",
        };
      }
      const first = plan.tasks[0];
      return {
        title: `☀️ 今日 ${plan.today_count || plan.all_open_count} 项待办（约 ${formatDuration(plan.today_estimated_minutes || plan.all_open_estimated_minutes)}）`,
        body: first
          ? `首推先做「${first.title}」（预计 ${formatDuration(first.estimated_minutes)}）。${plan.capacity_level !== "relaxed" ? "今天工期偏紧，早点开动！" : ""}`
          : plan.headline,
      };
    }

    if (kind === "evening_review") {
      return {
        title: `🌙 今晚有 ${plan.pending_review_count} 条截图待审核`,
        body: `打开本机审核台 http://127.0.0.1:${cfg.port}/review ，15 秒批完并沉淀记忆。`,
      };
    }

    // crunch_alert or manual_brief
    const top = plan.tasks[0];
    if (plan.critical_count > 0 && top) {
      return {
        title: `🚨 快做不完了：${top.title.slice(0, 12)}`,
        body: `${top.crunch_hint}。今日共剩 ${plan.today_count} 项（共需 ${formatDuration(plan.today_estimated_minutes)}）。`,
      };
    }
    return {
      title: `⏰ 今日工期提醒（共需 ${formatDuration(plan.today_estimated_minutes || plan.all_open_estimated_minutes)}）`,
      body: plan.headline,
    };
  }

  async sendAlert(kind, { force = false, now = new Date() } = {}) {
    const cfg = this.getConfig();
    if (!force && isWithinQuietHours(now, cfg.proactive.quietHoursStart, cfg.proactive.quietHoursEnd)) {
      return { sent: false, reason: "quiet_hours" };
    }

    const plan = this.getPlan(now);
    const { title, body } = await this.composeMessage(kind, plan);
    let delivered = false;

    if (cfg.proactive.desktopNotifications) {
      const sound = kind === "crunch_alert" ? "Sosumi" : "Glass";
      delivered = await this.notifyFn({
        title,
        subtitle: "个人 Agent · Proactive 秘书",
        body,
        sound,
      });
    }

    const logId = this.db.insertProactiveLog({
      kind,
      title,
      body,
      channel: cfg.proactive.desktopNotifications ? "desktop" : "in-app",
      delivered,
      meta: {
        today_count: plan.today_count,
        today_estimated_minutes: plan.today_estimated_minutes,
        critical_count: plan.critical_count,
        capacity_level: plan.capacity_level,
      },
    });

    this.onLog(`[proactive] 已发出 ${kind}：${title} | ${body}`);
    return { sent: true, log_id: logId, title, body, delivered, plan };
  }

  alreadySentToday(kind, now) {
    const latest = this.db.getLatestProactiveLogByKind(kind);
    if (!latest) return false;
    return toLocalDateKey(new Date(latest.created_at)) === toLocalDateKey(now);
  }

  async tick(now = new Date()) {
    const cfg = this.getConfig();
    if (!cfg.proactive.enabled || this.ticking) return { actions: [] };
    this.ticking = true;
    const actions = [];

    try {
      if (isWithinQuietHours(now, cfg.proactive.quietHoursStart, cfg.proactive.quietHoursEnd)) {
        return { actions: ["skipped_quiet_hours"] };
      }

      await this.syncRemindersStatus();
      await this.syncTodayCalendar({ now });
      const plan = this.getPlan(now);
      const curMin = now.getHours() * 60 + now.getMinutes();

      // 1. Morning brief (within 30-min window after scheduled time, once per day)
      const morning = parseHHMM(cfg.proactive.morningBriefTime, 8, 30);
      const morningMin = morning.hour * 60 + morning.minute;
      if (
        curMin >= morningMin &&
        curMin <= morningMin + 30 &&
        !this.alreadySentToday("morning_brief", now) &&
        (plan.today_count > 0 || plan.all_open_count > 0)
      ) {
        await this.sendAlert("morning_brief", { now });
        actions.push("morning_brief");
      }

      // 2. Evening review nudge (only when there are pending screenshots)
      const evening = parseHHMM(cfg.proactive.eveningReviewTime, 21, 0);
      const eveningMin = evening.hour * 60 + evening.minute;
      if (
        curMin >= eveningMin &&
        curMin <= eveningMin + 30 &&
        plan.pending_review_count > 0 &&
        !this.alreadySentToday("evening_review", now)
      ) {
        await this.sendAlert("evening_review", { now });
        actions.push("evening_review");
      }

      // 3. Deadline Crunch Alert (when critical tasks exist or daily capacity is tight/danger)
      const needsCrunch =
        plan.critical_count > 0 ||
        plan.workload_ratio >= 0.85 ||
        (plan.urgent_count > 0 && plan.workload_ratio >= 0.7);
      if (needsCrunch) {
        const latestCrunch = this.db.getLatestProactiveLogByKind("crunch_alert");
        const cooldownMs = cfg.proactive.crunchCheckMinutes * 60 * 1000;
        const elapsed = latestCrunch
          ? now.getTime() - new Date(latestCrunch.created_at).getTime()
          : Number.POSITIVE_INFINITY;
        if (elapsed >= cooldownMs) {
          await this.sendAlert("crunch_alert", { now });
          actions.push("crunch_alert");
        }
      }

      return { actions };
    } finally {
      this.ticking = false;
    }
  }
}
