import fs from "node:fs";
import { spawn } from "node:child_process";

function runJxa(script, payload, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    const child = spawn("osascript", ["-l", "JavaScript", "-e", script], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PA_CAL_PAYLOAD: JSON.stringify(payload ?? {}) },
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(val);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(reject, new Error("Apple Calendar JXA 超时"));
    }, timeoutMs);

    child.on("error", (err) => finish(reject, err));
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("close", (code) => {
      const text = stdout.trim();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        finish(
          reject,
          new Error(`Apple Calendar JXA 返回异常（${code}）：${stderr || text}`),
        );
        return;
      }
      if (code !== 0 || !parsed.ok) {
        finish(
          reject,
          new Error(parsed.error || stderr || `Apple Calendar JXA 失败 (${code})`),
        );
        return;
      }
      finish(resolve, parsed);
    });
  });
}

const JXA_SCRIPT = `
ObjC.import("Foundation");
function readPayload() {
  const env = $.NSProcessInfo.processInfo.environment;
  const raw = env.objectForKey("PA_CAL_PAYLOAD");
  return raw ? JSON.parse(ObjC.unwrap(raw)) : {};
}
const SKIP_CALS = new Set(["计划的提醒事项", "Siri建议"]);
const READONLY_HINTS = new Set(["生日", "中国大陆节假日", "计划的提醒事项", "Siri建议"]);

function run() {
  try {
    const cmd = readPayload();
    const app = Application("Calendar");
    const cals = app.calendars();

    if (cmd.command === "list_calendars") {
      const list = cals.map(c => {
        const name = c.name();
        return {
          id: name,
          title: name,
          writable: !READONLY_HINTS.has(name),
          type: "apple-calendar"
        };
      });
      return JSON.stringify({ ok: true, calendars: list });
    }

    if (cmd.command === "list_events") {
      const start = new Date(cmd.start_at);
      const end = new Date(cmd.end_at);
      const out = [];
      for (const c of cals) {
        const cname = c.name();
        if (SKIP_CALS.has(cname)) continue;
        let evs = [];
        try {
          evs = c.events.whose({ _and: [{ startDate: { _lessThanEquals: end } }, { endDate: { _greaterThanEquals: start } }] })();
        } catch (e) { continue; }
        for (const ev of evs) {
          out.push({
            id: ev.uid(),
            title: ev.summary() || "",
            start_at: ev.startDate().toISOString(),
            end_at: ev.endDate().toISOString(),
            all_day: Boolean(ev.alldayEvent()),
            location: ev.location() || "",
            notes: ev.description() || "",
            calendar_id: cname,
            calendar_title: cname
          });
        }
      }
      out.sort((a, b) => a.start_at.localeCompare(b.start_at));
      return JSON.stringify({ ok: true, events: out });
    }

    if (cmd.command === "create_event") {
      let target = null;
      if (cmd.calendar) {
        target = cals.find(c => c.name() === cmd.calendar) || null;
      }
      if (!target) {
        target = cals.find(c => ["个人", "日历", "工作", "学习"].includes(c.name()))
          || cals.find(c => !READONLY_HINTS.has(c.name()))
          || cals[0];
      }
      if (!target) return JSON.stringify({ ok: false, error: "未找到可写日历" });
      const start = new Date(cmd.start_at);
      const end = new Date(cmd.end_at || (start.getTime() + 3600000));
      const parts = [];
      if (cmd.agent_id) parts.push("[personal-agent-id:" + cmd.agent_id + "]");
      if (cmd.notes) parts.push(cmd.notes);
      const props = {
        summary: String(cmd.title || ""),
        startDate: start,
        endDate: end > start ? end : new Date(start.getTime() + 3600000),
        alldayEvent: Boolean(cmd.all_day),
        description: parts.join("\\n\\n")
      };
      if (cmd.location) props.location = String(cmd.location);
      const ev = app.Event(props);
      target.events.push(ev);
      const uid = ev.uid();
      return JSON.stringify({
        ok: true,
        event_id: uid,
        title: ev.summary(),
        calendar_title: target.name(),
        event: {
          id: uid,
          title: ev.summary(),
          start_at: ev.startDate().toISOString(),
          end_at: ev.endDate().toISOString(),
          all_day: Boolean(ev.alldayEvent()),
          location: ev.location() || "",
          notes: ev.description() || "",
          calendar_id: target.name(),
          calendar_title: target.name()
        }
      });
    }

    if (cmd.command === "get_event" || cmd.command === "delete_event") {
      for (const c of cals) {
        const cname = c.name();
        if (SKIP_CALS.has(cname)) continue;
        let matches = [];
        try {
          matches = c.events.whose({ uid: cmd.id })();
        } catch (e) { continue; }
        if (matches && matches.length > 0) {
          const ev = matches[0];
          const info = {
            id: ev.uid(),
            title: ev.summary() || "",
            start_at: ev.startDate().toISOString(),
            end_at: ev.endDate().toISOString(),
            all_day: Boolean(ev.alldayEvent()),
            location: ev.location() || "",
            notes: ev.description() || "",
            calendar_id: cname,
            calendar_title: cname
          };
          if (cmd.command === "delete_event") {
            app.delete(ev);
            return JSON.stringify({ ok: true, event_id: cmd.id, title: info.title });
          }
          return JSON.stringify({ ok: true, event: info });
        }
      }
      return JSON.stringify({ ok: false, error: "Event not found: " + cmd.id });
    }

    return JSON.stringify({ ok: false, error: "Unknown command: " + cmd.command });
  } catch (err) {
    return JSON.stringify({ ok: false, error: String(err) });
  }
}
run();
`;

export class CalendarClient {
  constructor(helperPath) {
    this.helperPath = helperPath;
    this.jxaFallbackUntil = 0;
  }

  callNative(command, timeoutMs = 6000) {
    return new Promise((resolve, reject) => {
      if (!fs.existsSync(this.helperPath)) {
        reject(new Error(`日历助手未编译：${this.helperPath}`));
        return;
      }
      const child = spawn(this.helperPath, [], {
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env },
      });
      let stdout = "";
      let stderr = "";
      let settled = false;

      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(value);
      };

      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish(reject, new Error("Calendar helper timeout"));
      }, timeoutMs);

      child.on("error", (err) => finish(reject, err));
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (d) => {
        stdout += d;
      });
      child.stderr.on("data", (d) => {
        stderr += d;
      });
      child.on("close", (code) => {
        const text = stdout.trim();
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch {
          finish(
            reject,
            new Error(`日历助手返回异常（${code}）：${stderr || text}`),
          );
          return;
        }
        if (code !== 0 || !parsed.ok) {
          finish(
            reject,
            new Error(parsed.error || stderr || `日历助手退出码 ${code}`),
          );
          return;
        }
        finish(resolve, parsed);
      });

      child.stdin.end(JSON.stringify(command));
    });
  }

  async call(command) {
    if (Date.now() < this.jxaFallbackUntil) {
      return runJxa(JXA_SCRIPT, command);
    }
    try {
      const res = await this.callNative(command);
      this.jxaFallbackUntil = 0;
      return res;
    } catch (err) {
      if (/access was denied|未编译|timeout/i.test(String(err.message))) {
        this.jxaFallbackUntil = Date.now() + 5 * 60 * 1000;
        return runJxa(JXA_SCRIPT, command);
      }
      throw err;
    }
  }

  async listCalendars() {
    const res = await this.call({ command: "list_calendars" });
    return res.calendars ?? [];
  }

  async listEvents(startIso, endIso) {
    const res = await this.call({
      command: "list_events",
      start_at: startIso,
      end_at: endIso,
    });
    return res.events ?? [];
  }

  async createEvent({
    calendar = "",
    title,
    start_at,
    end_at,
    all_day = false,
    location = "",
    notes = "",
    agent_id = "",
  }) {
    const res = await this.call({
      command: "create_event",
      calendar: calendar || undefined,
      title,
      start_at,
      end_at,
      all_day: Boolean(all_day),
      location: location || undefined,
      notes: notes || undefined,
      agent_id: agent_id || undefined,
    });
    return {
      event_id: res.event_id,
      title: res.title,
      calendar_title: res.calendar_title,
      event: res.event,
    };
  }

  async getEvent(eventId) {
    return this.call({ command: "get_event", id: eventId });
  }

  async deleteEvent(eventId) {
    return this.call({ command: "delete_event", id: eventId });
  }
}
