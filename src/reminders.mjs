import { spawn } from "node:child_process";

export class RemindersClient {
  constructor(helperPath) {
    this.helperPath = helperPath;
  }

  call(command, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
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
        finish(
          reject,
          new Error(
            "提醒事项助手超时。首次运行可能需要你在系统弹窗中允许提醒事项权限。",
          ),
        );
      }, timeoutMs);

      child.on("error", (error) => finish(reject, error));
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.on("close", (code) => {
        const text = stdout.trim();
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch {
          finish(
            reject,
            new Error(
              `提醒事项助手返回了无法解析的内容（退出码 ${code}）：${stderr || text}`,
            ),
          );
          return;
        }
        if (code !== 0 || !parsed.ok) {
          finish(
            reject,
            new Error(parsed.error || stderr || `提醒事项助手退出码 ${code}`),
          );
          return;
        }
        finish(resolve, parsed);
      });

      child.stdin.end(JSON.stringify(command));
    });
  }

  async ensureList(listName) {
    return this.call({ command: "ensure_list", name: listName });
  }

  async create(listName, task, marker) {
    const response = await this.call({
      command: "create",
      list: listName,
      title: task.title,
      notes: task.notes,
      agent_id: marker,
      due_at: task.due_at,
      remind_at: task.remind_at,
      priority: task.priority ?? 0,
    });
    return {
      reminder_id: response.reminder_id,
      title: response.title,
      completed: response.completed,
      list_name: listName,
    };
  }

  async get(reminderId) {
    return this.call({ command: "get", id: reminderId });
  }

  async delete(reminderId) {
    return this.call({ command: "delete", id: reminderId });
  }

  // Best-effort completion sync via AppleScript JXA so we never re-sign build/reminders-helper (preserving TCC).
  async complete(reminderId, { listName = "", title = "" } = {}, timeoutMs = 4000) {
    const script = `
ObjC.import("Foundation");
function run() {
  try {
    const raw = $.NSProcessInfo.processInfo.environment.objectForKey("PA_REM_COMPLETE");
    const p = raw ? JSON.parse(ObjC.unwrap(raw)) : {};
    const app = Application("Reminders");
    const lists = p.listName ? app.lists.whose({ name: p.listName })() : app.lists();
    for (const l of lists) {
      let target = null;
      if (p.id) {
        try {
          const byId = l.reminders.whose({ id: { _contains: p.id } })();
          if (byId && byId.length > 0) target = byId[0];
        } catch (e) {}
      }
      if (!target && p.title) {
        try {
          const byName = l.reminders.whose({ name: p.title, completed: false })();
          if (byName && byName.length > 0) target = byName[0];
        } catch (e) {}
      }
      if (target) {
        target.completed = true;
        return JSON.stringify({ ok: true, completed: true });
      }
    }
    return JSON.stringify({ ok: false, error: "Reminder not found" });
  } catch (err) {
    return JSON.stringify({ ok: false, error: String(err) });
  }
}
run();`;
    return new Promise((resolve) => {
      const child = spawn("osascript", ["-l", "JavaScript", "-e", script], {
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          PA_REM_COMPLETE: JSON.stringify({ id: reminderId || "", listName, title }),
        },
      });
      let stdout = "";
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        finish({ ok: false, error: "Apple Reminders JXA timeout" });
      }, timeoutMs);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (d) => {
        stdout += d;
      });
      child.on("error", (err) => finish({ ok: false, error: err.message }));
      child.on("close", () => {
        try {
          finish(JSON.parse(stdout.trim()));
        } catch {
          finish({ ok: false, error: "Reminders complete failed" });
        }
      });
    });
  }
}
