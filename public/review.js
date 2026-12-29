const state = {
  config: null,
  items: [],
  history: [],
  stats: null,
  inbox: null,
  activeTab: "proactive",
  focusedCardId: null,
  dirtyEditors: new Set(),
};

const CAT_LABELS = {
  todo: "待办清单",
  calendar: "Apple 日历",
  expense: "账单支出",
  memo: "备忘归档",
  ignore: "忽略噪音",
};
const STATUS_LABELS = {
  approved: "已落库",
  rejected: "已忽略",
  undone: "已撤回",
  pending: "待审核",
  l0_blocked: "本地隔离",
};
const URG_LABELS = {
  overdue: "已逾期",
  critical: "快做不完了",
  urgent: "工期吃紧",
  today: "今日截止",
  upcoming: "近期计划",
  unscheduled: "无截止日期",
};
const KIND_LABELS = {
  morning_brief: "每日早报",
  crunch_alert: "工期强催",
  evening_review: "晚审提醒",
};
const PLATFORM_LABELS = {
  alipay: "支付宝",
  wechat_pay: "微信支付",
  bank: "银行卡",
  manual: "随手记",
};
const SOURCE_LABELS = {
  "manual-web": "工作台手动投入",
  "icloud-inbox": "iCloud 截图",
  "icloud-json": "iCloud 队列",
  "wechat-forward": "微信转发",
  "wechat-direct": "微信指令",
  "legacy-capture": "历史捕获",
};
const FINDING_LABELS = {
  vault_address: "家庭住址",
  vault_bank: "银行线索",
  vault_identity: "私密身份",
  vault_custom: "敏感词",
  id_card: "证件号",
  bank_card: "银行卡号",
  phone: "手机号",
  email: "邮箱",
  address: "地址",
  plate: "车牌",
  url_query: "链接参数",
  credential: "凭证",
};

function labelEngine(engine) {
  const s = String(engine || "");
  if (s.startsWith("deepseek:")) return "DeepSeek Flash";
  if (s === "local_l0_blocked") return "本地安全隔离";
  if (s === "local_fallback_error") return "本地兜底";
  return "本地规则";
}

function labelFindings(findingsObj) {
  const entries = Object.entries(findingsObj || {});
  if (!entries.length) return "";
  return entries
    .map(([k, v]) => (FINDING_LABELS[k] || k) + "×" + v)
    .join("、");
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("pa_theme", theme);
  const lbl = document.getElementById("theme-label");
  if (lbl) lbl.textContent = theme === "dark" ? "切换浅色外观" : "切换深色外观";
}

applyTheme(localStorage.getItem("pa_theme") || "light");
function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "light";
  applyTheme(cur === "dark" ? "light" : "dark");
}
document.getElementById("btn-theme-toggle").addEventListener("click", toggleTheme);
document.getElementById("btn-theme-toggle-mobile").addEventListener("click", toggleTheme);

let toastUndoHandler = null;
function toast(msg, opts = {}) {
  const ms = typeof opts === "number" ? opts : (opts.ms ?? (opts.onUndo ? 6000 : 3400));
  const el = document.getElementById("toast");
  const txt = document.getElementById("toast-text");
  const undoBtn = document.getElementById("toast-undo-btn");
  txt.textContent = msg;
  toastUndoHandler = typeof opts === "object" && typeof opts.onUndo === "function" ? opts.onUndo : null;
  if (toastUndoHandler) {
    undoBtn.textContent = opts.undoLabel || "撤销";
    undoBtn.style.display = "inline-flex";
  } else {
    undoBtn.style.display = "none";
  }
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => {
    el.classList.remove("show");
    toastUndoHandler = null;
  }, ms);
}

document.getElementById("toast-undo-btn").addEventListener("click", async () => {
  const fn = toastUndoHandler;
  toastUndoHandler = null;
  document.getElementById("toast").classList.remove("show");
  if (!fn) return;
  try {
    await fn();
  } catch (err) {
    toast("撤销失败：" + err.message);
  }
});

async function api(urlPath, options = {}) {
  const res = await fetch(urlPath, {
    headers: { "content-type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({ ok: false, error: "响应解析失败" }));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || ("请求失败（HTTP " + res.status + "）"));
  }
  return data;
}

async function runAction(btn, loadingText, fn) {
  if (btn && btn.disabled) return;
  const origHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    if (loadingText) btn.textContent = loadingText;
  }
  try {
    return await fn();
  } catch (err) {
    toast("操作失败：" + (err && err.message ? err.message : "请稍后重试"), 4500);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      if (loadingText) btn.innerHTML = origHtml;
    }
  }
}

function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderSimpleMarkdown(md) {
  const safe = esc(String(md ?? ""));
  const lines = safe.split(/\r?\n/);
  const out = [];
  let inList = false;
  const inlineFmt = (line) =>
    line.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (inList) { out.push("</ul>"); inList = false; }
      continue;
    }
    if (line.startsWith("### ")) {
      if (inList) { out.push("</ul>"); inList = false; }
      out.push("<h4>" + inlineFmt(line.slice(4)) + "</h4>");
    } else if (line.startsWith("## ")) {
      if (inList) { out.push("</ul>"); inList = false; }
      out.push("<h4>" + inlineFmt(line.slice(3)) + "</h4>");
    } else if (/^[-*•]\s+/.test(line)) {
      if (!inList) { out.push("<ul>"); inList = true; }
      out.push("<li>" + inlineFmt(line.replace(/^[-*•]\s+/, "")) + "</li>");
    } else {
      if (inList) { out.push("</ul>"); inList = false; }
      out.push("<p>" + inlineFmt(line) + "</p>");
    }
  }
  if (inList) out.push("</ul>");
  return out.join("");
}

function toLocalDatetimeInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return (
    d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
    "T" + pad(d.getHours()) + ":" + pad(d.getMinutes())
  );
}

function fromLocalDatetimeInput(val) {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function fmtTime(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtHHMM(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function fmtDur(min) {
  const m = Math.max(0, Math.round(Number(min) || 0));
  if (m < 60) return m + "分钟";
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r > 0 ? h + "小时" + r + "分" : h + "小时";
}

function splitLines(val) {
  return String(val || "")
    .split(/[\r\n,，]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Init defaults
(function initQuickCalDefaults() {
  const now = new Date();
  now.setMinutes(Math.ceil(now.getMinutes() / 30) * 30, 0, 0);
  const end = new Date(now.getTime() + 60 * 60000);
  document.getElementById("qc-start").value = toLocalDatetimeInput(now.toISOString());
  document.getElementById("qc-end").value = toLocalDatetimeInput(end.toISOString());
  document.getElementById("today-date-sub").textContent =
    new Date().toLocaleDateString("zh-CN", {
      year: "numeric",
      month: "long",
      day: "numeric",
      weekday: "long",
    }) + " · 日历日程与待办清单协同，自动扣除日历占用精算净空闲";
})();

// Segmented quick capture mode
function setQuickMode(mode) {
  const isTodo = mode === "todo";
  const bTodo = document.getElementById("seg-mode-todo");
  const bCal = document.getElementById("seg-mode-cal");
  bTodo.classList.toggle("active", isTodo);
  bTodo.setAttribute("aria-selected", String(isTodo));
  bCal.classList.toggle("active", !isTodo);
  bCal.setAttribute("aria-selected", String(!isTodo));
  document.getElementById("quick-form-todo").style.display = isTodo ? "" : "none";
  document.getElementById("quick-form-cal").style.display = isTodo ? "none" : "";
}
document.getElementById("seg-mode-todo").addEventListener("click", () => setQuickMode("todo"));
document.getElementById("seg-mode-cal").addEventListener("click", () => setQuickMode("cal"));

document.querySelectorAll(".q-est-preset").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.getElementById("q-est").value = btn.dataset.min;
    document.querySelectorAll(".q-est-preset").forEach((b) => b.classList.toggle("selected", b === btn));
  });
});
document.getElementById("q-est").addEventListener("input", (e) => {
  const v = String(e.target.value);
  document.querySelectorAll(".q-est-preset").forEach((b) => b.classList.toggle("selected", b.dataset.min === v));
});

document.querySelectorAll(".qc-dur-preset").forEach((btn) => {
  btn.addEventListener("click", () => {
    const startVal = document.getElementById("qc-start").value;
    const startDate = startVal ? new Date(startVal) : new Date();
    const endDate = new Date(startDate.getTime() + Number(btn.dataset.min) * 60000);
    document.getElementById("qc-end").value = toLocalDatetimeInput(endDate.toISOString());
    document.querySelectorAll(".qc-dur-preset").forEach((b) => b.classList.toggle("selected", b === btn));
  });
});

// Enter-to-submit on quick capture inputs
document.getElementById("q-title").addEventListener("keydown", (e) => {
  if (e.key === "Enter") document.getElementById("btn-q-add").click();
});
document.getElementById("qc-title").addEventListener("keydown", (e) => {
  if (e.key === "Enter") document.getElementById("btn-qc-add").click();
});

// Dirty state tracking for long-text editors
function markDirty(key, btnId, dirty) {
  if (dirty) state.dirtyEditors.add(key);
  else state.dirtyEditors.delete(key);
  const btn = document.getElementById(btnId);
  if (!btn) return;
  let dot = btn.querySelector(".dirty-dot");
  if (dirty && !dot) {
    dot = document.createElement("span");
    dot.className = "dirty-dot";
    dot.title = "有未保存修改";
    btn.appendChild(dot);
  } else if (!dirty && dot) {
    dot.remove();
  }
}
document.getElementById("editor-entities").addEventListener("input", () => markDirty("entities", "btn-save-entities", true));
document.getElementById("editor-rules").addEventListener("input", () => markDirty("rules", "btn-save-rules", true));
["vault-addresses", "vault-banks", "vault-identities", "vault-custom"].forEach((id) => {
  document.getElementById(id).addEventListener("input", () => markDirty("vault", "btn-save-vault", true));
});

function switchTab(name, scrollTargetId = null) {
  if (state.dirtyEditors.size > 0 && name !== state.activeTab) {
    toast("提示：上一页有未保存的编辑内容，切换回来仍可继续保存", 2800);
  }
  state.activeTab = name;
  document.querySelectorAll(".nav-btn").forEach((b) => {
    const active = b.dataset.tab === name;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === "tab-" + name);
  });

  if (scrollTargetId) {
    setTimeout(() => {
      const target = document.getElementById(scrollTargetId);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  } else {
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  if (name === "proactive") loadProactiveTab().catch((e) => toast("加载今日作战台失败：" + e.message));
  if (name === "review") loadReviewState().catch((e) => toast("加载审核台失败：" + e.message));
  if (name === "finance") loadFinanceTab().catch((e) => toast("加载财务页失败：" + e.message));
  if (name === "watchers") loadWatchersTab().catch((e) => toast("加载盯梢页失败：" + e.message));
  if (name === "memory") loadMemoryTab().catch((e) => toast("加载记忆库失败：" + e.message));
  if (name === "vault") loadVaultTab().catch((e) => toast("加载隐私保险箱失败：" + e.message));
  if (name === "settings") {
    loadReviewState().catch(() => {});
    loadProactiveTab().catch(() => {});
  }
}

document.querySelectorAll(".nav-btn").forEach((btn) =>
  btn.addEventListener("click", () => switchTab(btn.dataset.tab)),
);
document.getElementById("btn-kpi-go-review").addEventListener("click", () => switchTab("review"));
document.getElementById("btn-go-review-cta").addEventListener("click", () => switchTab("review"));
document.getElementById("btn-clear-go-today").addEventListener("click", () => switchTab("proactive"));
document.getElementById("btn-go-proactive-settings").addEventListener("click", () => switchTab("settings", "panel-proactive-settings"));
document.getElementById("btn-go-proactive-settings-2").addEventListener("click", () => switchTab("settings", "panel-proactive-settings"));

// ---- TAB 0: TODAY COCKPIT ----
async function loadProactiveTab() {
  const data = await api("/api/review/proactive/state");
  const plan = data.plan;
  const cfg = data.config;

  const head = document.getElementById("proactive-headline");
  head.className = "banner" + (plan.capacity_level === "danger" ? " danger" : (plan.capacity_level === "tight" ? " tight" : ""));
  document.getElementById("proactive-headline-text").textContent = plan.headline;

  const ctaBtn = document.getElementById("btn-go-review-cta");
  if (plan.pending_review_count > 0) {
    ctaBtn.style.display = "inline-flex";
    ctaBtn.textContent = "去晚间审核 (" + plan.pending_review_count + ")";
  } else {
    ctaBtn.style.display = "none";
  }

  document.getElementById("p-kpi-free").textContent = fmtDur(plan.net_free_minutes);
  document.getElementById("p-kpi-free-sub").textContent =
    "距 " + plan.day_end_time + " 剩 " + fmtDur(plan.remaining_day_minutes) +
    (plan.calendar_busy_minutes > 0 ? " − 日历占 " + fmtDur(plan.calendar_busy_minutes) : " · 今日无日历占用");

  const pct = Math.min(100, Math.round((plan.workload_ratio || 0) * 100));
  document.getElementById("p-progress-pct").textContent = pct + "%";
  const bar = document.getElementById("p-progress-bar");
  bar.style.width = pct + "%";
  bar.className = "progress-bar" + (plan.capacity_level === "danger" ? " danger" : (plan.capacity_level === "tight" ? " tight" : ""));

  document.getElementById("p-kpi-today").textContent = plan.today_count + " 项";
  document.getElementById("p-kpi-today-min").textContent =
    "今日预计 " + fmtDur(plan.today_estimated_minutes) + " · 全部待办 " + fmtDur(plan.all_open_estimated_minutes);
  document.getElementById("p-kpi-crunch").textContent = plan.critical_count + " / " + plan.urgent_count;
  document.getElementById("p-kpi-pending-rev").textContent = plan.pending_review_count;

  document.getElementById("nav-count-tasks").textContent = plan.all_open_count;
  document.getElementById("p-badge-tasks").textContent = plan.tasks.length;
  document.getElementById("p-badge-cal").textContent = (plan.calendar_events || []).length;
  document.getElementById("p-cal-busy-pill").textContent = "剩余占用 " + fmtDur(plan.calendar_busy_minutes);

  const calErrEl = document.getElementById("p-calendar-error");
  if (plan.calendar_error) {
    calErrEl.style.display = "block";
    calErrEl.innerHTML =
      "<strong>Apple 日历暂未联通：</strong>" + esc(plan.calendar_error) +
      "（在系统设置 → 隐私与安全性 → 日历放开权限后，点右上角「同步日历与提醒」即可恢复）";
  } else {
    calErrEl.style.display = "none";
  }

  const calListEl = document.getElementById("p-calendar-list");
  const events = plan.calendar_events || [];
  if (!events.length) {
    calListEl.innerHTML = '<div class="empty">今天 Apple 日历暂无日程。<br/>有固定时间的课程、会议或模辩，可切到上方「写入 Apple 日历」。</div>';
  } else {
    calListEl.innerHTML = events
      .map((ev) =>
        '<div class="cal-row">' +
          '<div class="cal-time">' +
            (ev.all_day ? "全天" : esc(fmtHHMM(ev.start_at)) + "<span>" + esc(fmtHHMM(ev.end_at)) + "</span>") +
          "</div>" +
          "<div>" +
            '<div class="cal-title">' + esc(ev.title) + "</div>" +
            '<div class="cal-meta">' +
              "<span>" + esc(ev.calendar_title || ev.calendar_name || "日历") + "</span>" +
              (ev.location ? "<span>· " + esc(ev.location) + "</span>" : "") +
            "</div>" +
          "</div>" +
        "</div>",
      )
      .join("");
  }

  const listEl = document.getElementById("p-task-list");
  if (!plan.tasks.length) {
    listEl.innerHTML = '<div class="empty">待办清单已清空。可在上方添加带「预计耗时」的任务，或前往晚间审核台批复白天截图。</div>';
  } else {
    listEl.innerHTML = plan.tasks
      .map((t) =>
        '<div class="task-row" data-task-id="' + esc(t.id) + '">' +
          '<div class="task-main">' +
            '<div class="task-head">' +
              '<span class="pill urg-' + esc(t.urgency) + '">' + esc(URG_LABELS[t.urgency] || t.urgency) + "</span>" +
              '<span class="task-title">' + esc(t.title) + "</span>" +
            "</div>" +
            '<div class="task-meta">' +
              "<span>预计 " + fmtDur(t.estimated_minutes) + "</span>" +
              (t.due_at ? "<span>截止 " + fmtTime(t.due_at) + "</span>" : "") +
              (t.must_start_at ? "<span><strong>最晚开工 " + fmtTime(t.must_start_at) + "</strong></span>" : "") +
            "</div>" +
            '<div class="task-hint">' + esc(t.crunch_hint) + "</div>" +
            '<div class="chip-row">' +
              '<span style="font-size:11.5px; color:var(--muted);">调耗时：</span>' +
              [15, 30, 60, 90, 120]
                .map((m) =>
                  '<button type="button" class="chip-btn btn-task-est ' +
                  (t.estimated_minutes === m ? "selected" : "") +
                  '" data-min="' + m + '">' + m + "分钟</button>",
                )
                .join("") +
            "</div>" +
          "</div>" +
          '<button type="button" class="btn-primary btn-sm btn-task-done">完成</button>' +
        "</div>",
      )
      .join("");

    listEl.querySelectorAll(".task-row").forEach((el) => {
      const id = el.dataset.taskId;
      el.querySelectorAll(".btn-task-est").forEach((b) => {
        b.addEventListener("click", () =>
          runAction(b, null, async () => {
            await api("/api/review/proactive/tasks/" + encodeURIComponent(id), {
              method: "PUT",
              body: JSON.stringify({ estimated_minutes: Number(b.dataset.min) }),
            });
            toast("已更新预计耗时为 " + b.dataset.min + " 分钟");
            await loadProactiveTab();
          }),
        );
      });
      const doneBtn = el.querySelector(".btn-task-done");
      doneBtn.addEventListener("click", () =>
        runAction(doneBtn, "处理中...", async () => {
          await api("/api/review/proactive/tasks/" + encodeURIComponent(id), {
            method: "PUT",
            body: JSON.stringify({ status: "done" }),
          });
          await loadProactiveTab();
          toast("已标记任务完成", {
            undoLabel: "撤销完成",
            onUndo: async () => {
              await api("/api/review/proactive/tasks/" + encodeURIComponent(id), {
                method: "PUT",
                body: JSON.stringify({ status: "open" }),
              });
              toast("已恢复到待办清单");
              await loadProactiveTab();
            },
          });
        }),
      );
    });
  }

  // Sync proactive settings inputs (in Settings tab)
  document.getElementById("pc-morning").value = cfg.morning_brief_time;
  document.getElementById("pc-evening").value = cfg.evening_review_time;
  document.getElementById("pc-dayend").value = cfg.day_end_time;
  document.getElementById("pc-interval").value = cfg.crunch_check_minutes;
  document.getElementById("pc-qstart").value = cfg.quiet_hours_start;
  document.getElementById("pc-qend").value = cfg.quiet_hours_end;
  document.getElementById("pc-buffer").value = cfg.buffer_minutes;
  document.getElementById("pc-defest").value = cfg.default_estimated_minutes;
  document.getElementById("pc-enabled").checked = cfg.enabled;
  document.getElementById("pc-desktop").checked = cfg.desktop_notifications;
  document.getElementById("pc-aicopy").checked = cfg.use_ai_copy;

  const logsEl = document.getElementById("p-logs-list");
  logsEl.innerHTML = (data.logs || []).length
    ? data.logs
        .map(
          (l) =>
            '<tr><td style="white-space:nowrap;">' + fmtTime(l.created_at) +
            '</td><td style="white-space:nowrap;"><span class="pill">' + esc(KIND_LABELS[l.kind] || l.kind) +
            "</span></td><td><strong>" + esc(l.title) +
            '</strong><div style="font-size:12px; color:var(--muted);">' + esc(l.body) + "</div></td></tr>",
        )
        .join("")
    : '<tr><td colspan="3" style="text-align:center; color:var(--muted);">暂无主动提醒记录</td></tr>';
}

// ---- TAB 1: EVENING REVIEW WORKBENCH ----
function formatTargetPreview(item) {
  const cat = item.ai_category || "todo";
  if (cat === "todo") {
    const t = item.ai_payload?.tasks?.[0];
    const title = t?.title || item.ai_summary || "待办";
    const dur = t?.estimated_minutes ? " · 约 " + fmtDur(t.estimated_minutes) : "";
    const due = t?.due_at ? " · 截止 " + fmtTime(t.due_at) : "";
    return "加入待办：" + title + dur + due;
  }
  if (cat === "calendar") {
    const ev = item.ai_payload?.event;
    const title = ev?.title || item.ai_summary || "日程";
    const start = ev?.start_at ? fmtTime(ev.start_at) + " " : "";
    const loc = ev?.location ? " @ " + ev.location : "";
    return "写入 Apple 日历：" + start + title + loc;
  }
  if (cat === "expense") {
    const ex = item.ai_payload?.expense;
    const amt = ex?.amount ? "¥" + Number(ex.amount).toFixed(2) + " " : "";
    return "记入账本：" + amt + (ex?.merchant || item.ai_summary || "消费") + (ex?.category ? "（" + ex.category + "）" : "");
  }
  if (cat === "ignore") return "建议忽略：" + (item.ai_summary || "广告或无关信息");
  return "备忘归档：" + (item.ai_summary || "参考信息");
}

function buildCardHtml(item, isHigh) {
  const firstTask = item.ai_payload?.tasks?.[0] || {
    title: item.ai_summary || "",
    due_at: null,
    remind_at: null,
    estimated_minutes: 30,
    priority: 0,
  };
  const ev = item.ai_payload?.event || {
    title: item.ai_summary || "",
    start_at: null,
    end_at: null,
    all_day: false,
    location: "",
  };
  const exp = item.ai_payload?.expense || {
    amount: "",
    merchant: "",
    category: "餐饮",
    occurred_at: item.captured_at,
    notes: "",
  };
  const cat = item.ai_category || "todo";
  const pct = Math.round((item.ai_confidence || 0) * 100);
  const findingsText = labelFindings(item.redaction_findings);
  const isL0 = item.blocked_l0;
  const imgUrl = item.image_rel_path ? "/api/review/image/" + encodeURIComponent(item.id) : "";
  const imgHtml = imgUrl
    ? '<button type="button" class="thumb-btn" data-zoom="' + esc(imgUrl) + '" aria-label="放大查看截图原图"><img src="' + esc(imgUrl) + '" alt="截图" loading="lazy" /></button>'
    : "";
  const miniThumbHtml = imgUrl
    ? '<button type="button" class="mini-thumb" data-zoom="' + esc(imgUrl) + '" aria-label="查看截图"><img src="' + esc(imgUrl) + '" alt="" loading="lazy" /></button>'
    : "";

  const compactBar = isHigh
    ? '<div class="card-compact-bar">' +
        '<div class="card-compact-left">' +
          '<input type="checkbox" class="high-check" checked aria-label="选择此高置信项批量批准" />' +
          miniThumbHtml +
          '<div class="compact-meta">' +
            '<div class="compact-title">' + esc(formatTargetPreview(item)) + "</div>" +
            '<div class="compact-sub">' +
              '<span class="pill cat-' + esc(cat) + '">' + esc(CAT_LABELS[cat] || cat) + "</span>" +
              '<span class="pill high">置信度 ' + pct + "%</span>" +
              "<span>" + esc(SOURCE_LABELS[item.source] || item.source) + " · " + fmtTime(item.captured_at) + "</span>" +
              (findingsText ? '<span class="pill">已打码：' + esc(findingsText) + "</span>" : "") +
            "</div>" +
          "</div>" +
        "</div>" +
        '<div class="btn-group">' +
          '<button type="button" class="btn-sm btn-toggle-expand">展开修改</button>' +
          '<button type="button" class="btn-danger btn-sm btn-ignore-quick">忽略</button>' +
          '<button type="button" class="btn-primary btn-sm btn-approve-quick">批准</button>' +
        "</div>" +
      "</div>"
    : '<div class="card-top">' +
        '<div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">' +
          '<span class="pill cat-' + esc(cat) + '">' + esc(CAT_LABELS[cat] || cat) + "</span>" +
          '<span class="pill ' + (isL0 ? "l0" : "low") + '">' + (isL0 ? "本地安全隔离" : "置信度 " + pct + "%") + "</span>" +
          '<span class="pill">' + esc(labelEngine(item.ai_engine)) + "</span>" +
          (findingsText ? '<span class="pill">已打码：' + esc(findingsText) + "</span>" : "") +
        "</div>" +
        '<div style="color:var(--muted);">' + esc(SOURCE_LABELS[item.source] || item.source) + " · " + fmtTime(item.captured_at) + "</div>" +
      "</div>";

  return (
    '<article class="card ' + (isL0 ? "l0-card " : "") + (isHigh ? "collapsed" : "") + '" data-id="' + esc(item.id) + '" data-high="' + (isHigh ? "1" : "0") + '">' +
      compactBar +
      '<div class="card-body">' +
        '<div class="left-pane">' +
          imgHtml +
          '<div class="segmented" role="tablist" style="align-self:flex-start;">' +
            '<button type="button" class="seg-btn active btn-view-redacted" role="tab" aria-selected="true">脱敏文本</button>' +
            '<button type="button" class="seg-btn btn-view-raw" role="tab" aria-selected="false">本机原文</button>' +
          "</div>" +
          '<div class="ocr-box">' + esc(item.redacted_text || "(无文本)") + "</div>" +
        "</div>" +
        '<div class="right-pane">' +
          (isL0 ? '<div class="l0-box"><strong>本地安全隔离：</strong>' + esc((item.l0_reasons || []).join("；")) + "。此条内容未发往云端模型。</div>" : "") +
          (!isL0 && item.ai_question ? '<div class="question-box"><strong>需你确认：</strong>' + esc(item.ai_question) + "</div>" : "") +
          '<div style="font-size:12.5px; color:var(--muted);"><strong>初筛依据：</strong>' + esc(item.ai_reason || item.ai_summary || "-") + "</div>" +
          '<div class="form-row">' +
            '<label class="field">归类去向<select class="f-cat">' +
              '<option value="todo"' + (cat === "todo" ? " selected" : "") + ">加入待办清单（Apple 提醒）</option>" +
              '<option value="calendar"' + (cat === "calendar" ? " selected" : "") + ">写入 Apple 日历（日程块）</option>" +
              '<option value="expense"' + (cat === "expense" ? " selected" : "") + ">记入本地账本</option>" +
              '<option value="memo"' + (cat === "memo" ? " selected" : "") + ">仅作备忘归档</option>" +
              '<option value="ignore"' + (cat === "ignore" ? " selected" : "") + ">忽略噪音</option>" +
            "</select></label>" +
            '<label class="field">一句话摘要<input type="text" class="f-summary" value="' + esc(item.ai_summary || "") + '" /></label>' +
          "</div>" +
          '<div class="fields-todo" style="' + (cat === "todo" ? "" : "display:none;") + '">' +
            '<div class="form-row" style="margin-bottom:8px;">' +
              '<label class="field">待办标题<input type="text" class="f-todo-title" value="' + esc(firstTask.title || item.ai_summary || "") + '" /></label>' +
              '<label class="field">预计耗时（分钟）<input type="number" class="f-todo-est" min="5" max="1440" value="' + esc(firstTask.estimated_minutes ?? 30) + '" /></label>' +
            "</div>" +
            '<div class="form-row">' +
              '<label class="field">截止时间（可选）<input type="datetime-local" class="f-todo-due" value="' + toLocalDatetimeInput(firstTask.due_at) + '" /></label>' +
              '<label class="field">开工闹钟（留空自动倒推）<input type="datetime-local" class="f-todo-remind" value="' + toLocalDatetimeInput(firstTask.remind_at) + '" /></label>' +
            "</div>" +
          "</div>" +
          '<div class="fields-calendar" style="' + (cat === "calendar" ? "" : "display:none;") + '">' +
            '<div class="form-row" style="margin-bottom:8px;">' +
              '<label class="field">日程标题<input type="text" class="f-cal-title" value="' + esc(ev.title || item.ai_summary || "") + '" /></label>' +
              '<label class="field">地点 / 会议室（可选）<input type="text" class="f-cal-loc" value="' + esc(ev.location || "") + '" placeholder="地点或线上链接" /></label>' +
            "</div>" +
            '<div class="form-row">' +
              '<label class="field">开始时间<input type="datetime-local" class="f-cal-start" value="' + toLocalDatetimeInput(ev.start_at) + '" /></label>' +
              '<label class="field">结束时间（留空默认 +1 小时）<input type="datetime-local" class="f-cal-end" value="' + toLocalDatetimeInput(ev.end_at) + '" /></label>' +
            "</div>" +
          "</div>" +
          '<div class="fields-expense" style="' + (cat === "expense" ? "" : "display:none;") + '">' +
            '<div class="form-row" style="margin-bottom:8px;">' +
              '<label class="field">金额（元）<input type="number" step="0.01" min="0.01" class="f-exp-amount" value="' + esc(exp.amount ?? "") + '" placeholder="0.00" /></label>' +
              '<label class="field">商户名称<input type="text" class="f-exp-merchant" value="' + esc(exp.merchant || "") + '" /></label>' +
            "</div>" +
            '<div class="form-row">' +
              '<label class="field">消费分类<select class="f-exp-cat">' +
                ["餐饮", "交通", "购物", "居住", "娱乐", "医疗", "学习", "订阅", "其他"]
                  .map((c) => '<option value="' + c + '"' + ((exp.category || "其他") === c ? " selected" : "") + ">" + c + "</option>")
                  .join("") +
              "</select></label>" +
              '<label class="field">消费时间<input type="datetime-local" class="f-exp-time" value="' + toLocalDatetimeInput(exp.occurred_at || item.captured_at) + '" /></label>' +
            "</div>" +
          "</div>" +
          '<div class="rule-box">' +
            '<label><input type="checkbox" class="f-remember" /> 记住这条判断规律（写入偏好规则，以后自动按此分流）</label>' +
            '<input type="text" class="f-rule-text" value="' + esc(item.ai_suggested_rule || "") + '" placeholder="例如：约饭和课程直接放日历，作业放待办清单" />' +
          "</div>" +
          '<div class="card-actions">' +
            '<div class="btn-group">' +
              '<button type="button" class="btn-sm btn-reanalyze">重新用 AI 整理</button>' +
              '<button type="button" class="btn-danger btn-sm btn-ignore">忽略</button>' +
            "</div>" +
            '<button type="button" class="btn-primary btn-approve">确认并落库</button>' +
          "</div>" +
        "</div>" +
      "</div>" +
    "</article>"
  );
}

function collectCardDecision(cardEl, forceIgnore = false) {
  const category = forceIgnore ? "ignore" : cardEl.querySelector(".f-cat").value;
  const summary = cardEl.querySelector(".f-summary").value.trim();
  const remember_rule = cardEl.querySelector(".f-remember").checked;
  const rule_text = cardEl.querySelector(".f-rule-text").value.trim();

  if (category === "expense") {
    const rawAmt = cardEl.querySelector(".f-exp-amount").value;
    const amt = Number(rawAmt);
    if (!rawAmt || !Number.isFinite(amt) || amt <= 0) {
      throw new Error("记入账本时请填写大于 0 的金额。");
    }
  }
  if (category === "calendar") {
    const s = fromLocalDatetimeInput(cardEl.querySelector(".f-cal-start").value);
    const e = fromLocalDatetimeInput(cardEl.querySelector(".f-cal-end").value);
    if (!s) throw new Error("写入日历时请填写开始时间。");
    if (e && new Date(e).getTime() <= new Date(s).getTime()) {
      throw new Error("日程结束时间必须晚于开始时间。");
    }
  }

  const tasks = category === "todo"
    ? [{
        title: cardEl.querySelector(".f-todo-title").value.trim() || summary,
        estimated_minutes: Number(cardEl.querySelector(".f-todo-est").value) || 30,
        due_at: fromLocalDatetimeInput(cardEl.querySelector(".f-todo-due").value),
        remind_at: fromLocalDatetimeInput(cardEl.querySelector(".f-todo-remind").value),
        priority: 0,
      }]
    : [];
  const event = category === "calendar"
    ? {
        title: cardEl.querySelector(".f-cal-title").value.trim() || summary,
        location: cardEl.querySelector(".f-cal-loc").value.trim(),
        start_at: fromLocalDatetimeInput(cardEl.querySelector(".f-cal-start").value),
        end_at: fromLocalDatetimeInput(cardEl.querySelector(".f-cal-end").value),
        all_day: false,
      }
    : null;
  const expense = category === "expense"
    ? {
        amount: Number(cardEl.querySelector(".f-exp-amount").value),
        merchant: cardEl.querySelector(".f-exp-merchant").value.trim(),
        category: cardEl.querySelector(".f-exp-cat").value,
        occurred_at: fromLocalDatetimeInput(cardEl.querySelector(".f-exp-time").value),
        notes: summary,
      }
    : null;

  return { category, summary, tasks, event, expense, remember_rule, rule_text };
}

function syncBatchApproveButton() {
  const checked = [...document.querySelectorAll("#list-high .card")].filter(
    (c) => c.querySelector(".high-check")?.checked,
  );
  const btn = document.getElementById("btn-approve-all-high");
  btn.disabled = checked.length === 0;
  btn.textContent = checked.length > 0
    ? "一键批准已选 " + checked.length + " 项"
    : "一键批准已选高置信项";
}

function updateReviewCountersFromDom() {
  const highCount = document.querySelectorAll("#list-high .card").length;
  const lowCards = [...document.querySelectorAll("#list-low .card")];
  const l0Count = lowCards.filter((c) => c.classList.contains("l0-card")).length;
  const totalOpen = highCount + lowCards.length;

  document.getElementById("kpi-high").textContent = highCount;
  document.getElementById("kpi-low").textContent = lowCards.length - l0Count;
  document.getElementById("kpi-l0").textContent = l0Count;
  document.getElementById("badge-high").textContent = highCount;
  document.getElementById("badge-low").textContent = lowCards.length;
  document.getElementById("nav-count-review").textContent = totalOpen;
  document.getElementById("nav-count-review").className = "nav-count" + (totalOpen > 0 ? " warn" : "");
  document.getElementById("p-kpi-pending-rev").textContent = totalOpen;

  if (highCount === 0 && !document.querySelector("#list-high .empty")) {
    document.getElementById("list-high").innerHTML = '<div class="empty">暂无高置信度待批条目。</div>';
  }
  if (lowCards.length === 0 && !document.querySelector("#list-low .empty")) {
    document.getElementById("list-low").innerHTML = '<div class="empty">暂无需要拍板的低置信度或本地隔离条目。</div>';
  }
  document.getElementById("review-all-clear").style.display = totalOpen === 0 ? "flex" : "none";
  syncBatchApproveButton();
}

async function refreshHistoryOnly() {
  const data = await api("/api/review/state");
  state.history = data.history_items || [];
  state.stats = data.stats;
  document.getElementById("kpi-done").textContent = data.stats.reviewApproved + " / " + data.stats.episodesCount;
  document.getElementById("kpi-expenses").textContent = "已入账 " + data.stats.expensesCount + " 笔";
  document.getElementById("nav-count-episodes").textContent = data.stats.episodesCount;
  document.getElementById("nav-count-tasks").textContent = data.stats.openTasks;
  renderHistoryTable();
}

function renderHistoryTable() {
  document.getElementById("badge-history").textContent = state.history.length;
  const histEl = document.getElementById("list-history");
  histEl.innerHTML = state.history.length
    ? state.history
        .map((h) => {
          const fp = h.final_payload || {};
          const cat = fp.category || h.ai_category;
          let desc = fp.summary || h.ai_summary || "-";
          if (cat === "todo" && fp.tasks && fp.tasks[0]) desc = fp.tasks.map((t) => t.title).join("；");
          if (cat === "calendar" && fp.event) desc = fp.event.title + (fp.event.start_at ? " (" + fmtTime(fp.event.start_at) + ")" : "");
          if (cat === "expense" && fp.expense) desc = "¥" + fp.expense.amount + " · " + (fp.expense.merchant || fp.expense.category);
          const canRollback = h.status === "approved" && ((h.reminder_ids && h.reminder_ids.length > 0) || h.expense_id || cat === "calendar");
          const canReopen = h.status === "rejected" || (h.status === "approved" && !canRollback);
          let actionHtml = "-";
          if (canRollback) {
            actionHtml = '<button type="button" class="btn-danger btn-sm btn-rollback" data-id="' + esc(h.id) + '">撤回</button>';
          } else if (canReopen) {
            actionHtml = '<button type="button" class="btn-sm btn-reopen" data-id="' + esc(h.id) + '">退回待审</button>';
          }
          return (
            "<tr><td>" + fmtTime(h.reviewed_at || h.updated_at) +
            '</td><td><span class="pill cat-' + esc(cat) + '">' + esc(CAT_LABELS[cat] || cat) +
            "</span></td><td>" + esc(desc) +
            "</td><td>" + esc(STATUS_LABELS[h.status] || h.status) +
            "</td><td>" + actionHtml + "</td></tr>"
          );
        })
        .join("")
    : '<tr><td colspan="5" style="text-align:center; color:var(--muted);">暂无已处理记录</td></tr>';

  histEl.querySelectorAll(".btn-rollback").forEach((btn) => {
    btn.addEventListener("click", () =>
      runAction(btn, "撤回中...", async () => {
        await api("/api/review/items/" + encodeURIComponent(btn.dataset.id) + "/rollback", { method: "POST" });
        toast("已成功撤回该条落库操作");
        await loadReviewState();
      }),
    );
  });
  histEl.querySelectorAll(".btn-reopen").forEach((btn) => {
    btn.addEventListener("click", () =>
      runAction(btn, "恢复中...", async () => {
        await api("/api/review/items/" + encodeURIComponent(btn.dataset.id) + "/reopen", { method: "POST" });
        toast("已退回到待审核队列");
        await loadReviewState();
      }),
    );
  });
}

function bindCardEvents(container) {
  container.querySelectorAll(".card").forEach((card) => {
    const id = card.dataset.id;
    const item = state.items.find((x) => x.id === id);
    const ocrBox = card.querySelector(".ocr-box");
    const btnRedacted = card.querySelector(".btn-view-redacted");
    const btnRaw = card.querySelector(".btn-view-raw");

    card.addEventListener("click", () => setFocusedCard(id));

    btnRedacted.addEventListener("click", () => {
      btnRedacted.classList.add("active");
      btnRedacted.setAttribute("aria-selected", "true");
      btnRaw.classList.remove("active");
      btnRaw.setAttribute("aria-selected", "false");
      ocrBox.textContent = item.redacted_text || "(无文本)";
    });
    btnRaw.addEventListener("click", () => {
      btnRaw.classList.add("active");
      btnRaw.setAttribute("aria-selected", "true");
      btnRedacted.classList.remove("active");
      btnRedacted.setAttribute("aria-selected", "false");
      ocrBox.textContent = item.raw_text || "(无文本)";
    });

    card.querySelectorAll("[data-zoom]").forEach((zoomBtn) => {
      zoomBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openModal("modal-lightbox", zoomBtn);
        document.getElementById("lightbox-img").src = zoomBtn.dataset.zoom;
      });
    });

    const checkEl = card.querySelector(".high-check");
    if (checkEl) checkEl.addEventListener("change", syncBatchApproveButton);

    const toggleExpandBtn = card.querySelector(".btn-toggle-expand");
    if (toggleExpandBtn) {
      toggleExpandBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const collapsed = card.classList.toggle("collapsed");
        toggleExpandBtn.textContent = collapsed ? "展开修改" : "收起明细";
      });
    }

    const catSel = card.querySelector(".f-cat");
    catSel.addEventListener("change", () => {
      card.querySelector(".fields-todo").style.display = catSel.value === "todo" ? "" : "none";
      card.querySelector(".fields-calendar").style.display = catSel.value === "calendar" ? "" : "none";
      card.querySelector(".fields-expense").style.display = catSel.value === "expense" ? "" : "none";
    });

    const handleApprove = (triggerBtn) =>
      runAction(triggerBtn, "落库中...", async () => {
        const decision = collectCardDecision(card, false);
        const res = await api("/api/review/items/" + encodeURIComponent(id) + "/approve", {
          method: "POST",
          body: JSON.stringify(decision),
        });
        // Partial DOM removal so sibling cards keep unsaved edits
        card.remove();
        state.items = state.items.filter((x) => x.id !== id);
        updateReviewCountersFromDom();
        await refreshHistoryOnly();
        toast("已落库" + (res.ruleAdded ? "，并记住新规则" : ""));
      });

    const handleIgnore = (triggerBtn) =>
      runAction(triggerBtn, "忽略中...", async () => {
        const decision = collectCardDecision(card, true);
        await api("/api/review/items/" + encodeURIComponent(id) + "/approve", {
          method: "POST",
          body: JSON.stringify(decision),
        });
        card.remove();
        state.items = state.items.filter((x) => x.id !== id);
        updateReviewCountersFromDom();
        await refreshHistoryOnly();
        toast("已忽略并记录判例", {
          undoLabel: "撤销忽略",
          onUndo: async () => {
            await api("/api/review/items/" + encodeURIComponent(id) + "/reopen", { method: "POST" });
            toast("已恢复到待审核队列");
            await loadReviewState();
          },
        });
      });

    card.querySelector(".btn-approve").addEventListener("click", (e) => handleApprove(e.currentTarget));
    card.querySelector(".btn-ignore").addEventListener("click", (e) => handleIgnore(e.currentTarget));
    const quickApprove = card.querySelector(".btn-approve-quick");
    if (quickApprove) quickApprove.addEventListener("click", (e) => { e.stopPropagation(); handleApprove(e.currentTarget); });
    const quickIgnore = card.querySelector(".btn-ignore-quick");
    if (quickIgnore) quickIgnore.addEventListener("click", (e) => { e.stopPropagation(); handleIgnore(e.currentTarget); });

    card.querySelector(".btn-reanalyze").addEventListener("click", (e) =>
      runAction(e.currentTarget, "重跑中...", async () => {
        await api("/api/review/items/" + encodeURIComponent(id) + "/reanalyze", { method: "POST" });
        toast("已重新用 DeepSeek 整理完成");
        await loadReviewState();
      }),
    );
  });
}

function setFocusedCard(id) {
  state.focusedCardId = id;
  document.querySelectorAll("#tab-review .card").forEach((c) => {
    c.classList.toggle("is-focused", c.dataset.id === id);
  });
}

async function loadReviewState() {
  const data = await api("/api/review/state");
  state.config = data.config;
  state.items = data.open_items || [];
  state.history = data.history_items || [];
  state.stats = data.stats;
  state.inbox = data.inbox;

  const thresh = data.config.privacy.high_confidence_threshold;
  const llmReady = data.config.llm.has_api_key && data.config.privacy.cloud_enabled;
  document.getElementById("sidebar-model").textContent = "个人秘书 · 本地优先";
  document.getElementById("sidebar-llm-dot").className = "status-dot" + (llmReady ? "" : " off");
  document.getElementById("mobile-llm-dot").className = "status-dot" + (llmReady ? "" : " off");
  document.getElementById("sidebar-llm-text").textContent = llmReady
    ? "DeepSeek Flash 运行中"
    : "本地规则模式（未配密钥）";

  document.getElementById("nav-count-review").textContent = state.items.length;
  document.getElementById("nav-count-review").className = "nav-count" + (state.items.length > 0 ? " warn" : "");
  document.getElementById("nav-count-episodes").textContent = data.stats.episodesCount;
  document.getElementById("nav-count-vault").textContent = data.vault_stats.total;
  document.getElementById("nav-count-tasks").textContent = data.stats.openTasks;

  const banner = document.getElementById("api-banner");
  if (!llmReady) {
    banner.className = "banner tight";
    banner.style.display = "flex";
    banner.innerHTML = '<span>当前未启用 <strong>DeepSeek Flash</strong>（使用本地规则兜底）。前往「系统设置」填入 API Key 开启智能分流。</span><button type="button" class="btn-sm" id="btn-banner-cfg">去配置密钥</button>';
    document.getElementById("btn-banner-cfg").addEventListener("click", () => switchTab("settings"));
  } else {
    banner.className = "banner";
    banner.style.display = "flex";
    banner.innerHTML =
      '<span><strong>DeepSeek Flash</strong> 已就绪 · 敏感词库 ' + data.vault_stats.total +
      ' 条 · iCloud 离线队列监听中</span><span style="font-size:12px; color:var(--muted);">最近扫描：' +
      fmtTime(data.inbox.last_scan_at) + "</span>";
  }

  const high = state.items.filter((x) => !x.blocked_l0 && x.ai_confidence >= thresh);
  const low = state.items.filter((x) => x.blocked_l0 || x.ai_confidence < thresh);
  const l0Count = state.items.filter((x) => x.blocked_l0).length;

  document.getElementById("kpi-high").textContent = high.length;
  document.getElementById("kpi-thresh").textContent = "阈值 ≥ " + Math.round(thresh * 100) + "%";
  document.getElementById("kpi-low").textContent = low.length - l0Count;
  document.getElementById("kpi-l0").textContent = l0Count;
  document.getElementById("kpi-done").textContent = data.stats.reviewApproved + " / " + data.stats.episodesCount;
  document.getElementById("kpi-expenses").textContent = "已入账 " + data.stats.expensesCount + " 笔";
  document.getElementById("badge-high").textContent = high.length;
  document.getElementById("badge-low").textContent = low.length;
  document.getElementById("review-all-clear").style.display = state.items.length === 0 ? "flex" : "none";

  const listHigh = document.getElementById("list-high");
  const listLow = document.getElementById("list-low");
  listHigh.innerHTML = high.length
    ? high.map((item) => buildCardHtml(item, true)).join("")
    : '<div class="empty">暂无高置信度待批条目。</div>';
  listLow.innerHTML = low.length
    ? low.map((item) => buildCardHtml(item, false)).join("")
    : '<div class="empty">暂无需要拍板的低置信度或本地隔离条目。</div>';
  bindCardEvents(listHigh);
  bindCardEvents(listLow);
  syncBatchApproveButton();
  renderHistoryTable();

  // Settings sync
  document.getElementById("cfg-key-status").textContent = data.config.llm.has_api_key
    ? "已配置（" + data.config.llm.api_key_masked + "）"
    : "未配置";
  document.getElementById("cfg-model").value = data.config.llm.model;
  document.getElementById("cfg-base-url").value = data.config.llm.base_url;
  document.getElementById("cfg-threshold").value = data.config.privacy.high_confidence_threshold;
  document.getElementById("cfg-keep-days").value = data.config.privacy.keep_images_days;
  document.getElementById("cfg-cloud-enabled").checked = data.config.privacy.cloud_enabled;
  document.getElementById("cfg-icloud-info").textContent =
    "目录：" + data.inbox.icloud_dir + "\n" +
    "状态：" + (data.inbox.exists ? "已就绪" : "未创建") + "\n" +
    "云端待拉取：" + data.inbox.pending_files + " 个文件\n" +
    "拉回后清理暂存：" + (data.inbox.remove_cloud_after_import ? "开启" : "关闭") + "\n" +
    "最近扫描：" + fmtTime(data.inbox.last_scan_at);
}

// ---- TAB 2: FINANCE ----
async function loadFinanceTab() {
  const data = await api("/api/review/finance/state");
  const agg = data.aggregate;
  document.getElementById("nav-count-finance").textContent = agg.transaction_count;
  document.getElementById("f-kpi-week").textContent = "¥" + (agg.week_spend || 0).toFixed(2);
  document.getElementById("f-kpi-wow").textContent =
    agg.wow_change_pct !== null
      ? "环比上周 " + (agg.wow_change_pct >= 0 ? "+" : "") + agg.wow_change_pct + "%（上周 ¥" + agg.prev_week_spend.toFixed(2) + "）"
      : "暂无上周对比数据";
  document.getElementById("f-kpi-daily").textContent = "¥" + (agg.daily_average || 0).toFixed(2);
  document.getElementById("f-kpi-cnt").textContent = "近 7 天共 " + agg.transaction_count + " 笔支出";
  document.getElementById("f-kpi-month").textContent = "¥" + (agg.month_spend || 0).toFixed(2);
  const budget = data.monthly_budget || 0;
  document.getElementById("fin-budget-input").value = budget || "";
  if (budget > 0) {
    const bpct = Math.min(100, Math.round((agg.month_spend / budget) * 100));
    document.getElementById("f-kpi-budget").textContent = "月度预算 ¥" + budget + "（已用 " + bpct + "%）";
    const bar = document.getElementById("f-budget-bar");
    bar.style.width = bpct + "%";
    bar.className = "progress-bar" + (bpct >= 95 ? " danger" : (bpct >= 75 ? " tight" : ""));
  } else {
    document.getElementById("f-kpi-budget").textContent = "可在右侧设置月度预算";
    document.getElementById("f-budget-bar").style.width = "0%";
  }
  document.getElementById("f-kpi-subs").textContent = (agg.subscriptions || []).length;
  document.getElementById("f-kpi-subs-sub").textContent = "7天内即将续费 " + (agg.upcoming_renewals || []).length + " 项";
  document.getElementById("fin-inbox-hint").textContent = "也可把官方 CSV/XLSX 账单拖入 iCloud 账单目录：" + data.bills_inbox_dir;

  const latestReport = (data.reports || [])[0];
  const reportEl = document.getElementById("fin-report-box");
  const reportMeta = document.getElementById("fin-report-meta");
  if (latestReport) {
    reportEl.innerHTML = renderSimpleMarkdown(latestReport.summary_md);
    reportMeta.textContent = "生成于 " + fmtTime(latestReport.created_at) + " · 引擎：" + labelEngine(latestReport.ai_engine);
  } else {
    reportEl.innerHTML = "<p>暂无已生成的周报。点击右上角「生成本周财务分析」，DeepSeek Flash 会仅基于本地聚合统计生成控预算建议。</p>";
    reportMeta.textContent = "";
  }

  const cats = agg.categories || [];
  document.getElementById("fin-cat-bars").innerHTML = cats.length
    ? cats
        .map(
          (c) =>
            '<div style="margin-bottom:10px;">' +
              '<div style="display:flex; justify-content:space-between; font-size:12.5px; margin-bottom:4px;">' +
                "<strong>" + esc(c.category) + "</strong>" +
                '<span class="mono">¥' + c.amount.toFixed(2) + " (" + c.share_pct + "%)</span>" +
              "</div>" +
              '<div class="progress-track"><div class="progress-bar" style="width:' + Math.max(3, c.share_pct) + '%"></div></div>' +
            "</div>",
        )
        .join("")
    : '<div class="empty">近 7 天暂无支出分类数据。</div>';

  const subs = agg.subscriptions || [];
  document.getElementById("fin-subs-list").innerHTML = subs.length
    ? subs
        .map(
          (s) =>
            '<div class="task-row">' +
              '<div class="task-main">' +
                '<div class="task-head">' +
                  "<strong>" + esc(s.merchant) + "</strong>" +
                  '<span class="pill tnum">¥' + s.amount + "</span>" +
                  (s.upcoming_soon ? '<span class="pill low">即将续费</span>' : "") +
                "</div>" +
                '<div class="task-meta">上次扣款 ' + fmtTime(s.last_charged_at) + " · 预计下次 " +
                  (s.days_until_renewal >= 0 ? s.days_until_renewal + "天后" : "已到期") + "（" + esc(s.reason) + "）</div>" +
              "</div>" +
            "</div>",
        )
        .join("")
    : '<div class="empty">暂未检测到循环扣费或订阅服务。</div>';

  const expList = document.getElementById("fin-expenses-list");
  const allCats = ["餐饮", "交通", "购物", "居住", "娱乐", "医疗", "学习", "订阅", "其他"];
  expList.innerHTML = (data.expenses || []).length
    ? data.expenses
        .map(
          (e) =>
            '<tr data-exp-id="' + esc(e.id) + '">' +
              '<td style="white-space:nowrap;">' + fmtTime(e.occurred_at) + "</td>" +
              "<td><strong>" + esc(e.merchant || "-") + '</strong><div style="font-size:11.5px; color:var(--muted);">' +
                esc(PLATFORM_LABELS[e.platform] || SOURCE_LABELS[e.source] || e.platform || e.source) +
                (e.notes ? " · " + esc(e.notes.slice(0, 30)) : "") + "</div></td>" +
              '<td><select class="exp-cat-sel" aria-label="修改分类" style="padding:4px 6px; font-size:12px; width:84px;">' +
                allCats.map((c) => '<option value="' + c + '"' + (e.category === c ? " selected" : "") + ">" + c + "</option>").join("") +
              "</select></td>" +
              '<td class="mono" style="white-space:nowrap; font-weight:600; color:' + (e.direction === "income" ? "var(--success)" : "var(--text)") + ';">' +
                (e.direction === "income" ? "+" : "-") + "¥" + Number(e.amount).toFixed(2) + "</td>" +
              '<td><button type="button" class="btn-danger btn-sm btn-exp-del">删除</button></td>' +
            "</tr>",
        )
        .join("")
    : '<tr><td colspan="5" style="text-align:center; color:var(--muted);">暂无账单记录，可导入支付宝/微信账单或在上方记一笔</td></tr>';

  expList.querySelectorAll("tr[data-exp-id]").forEach((tr) => {
    const id = tr.dataset.expId;
    tr.querySelector(".exp-cat-sel").addEventListener("change", (ev) =>
      runAction(null, null, async () => {
        await api("/api/review/finance/expenses/" + encodeURIComponent(id), {
          method: "PUT",
          body: JSON.stringify({ category: ev.target.value, remember_merchant: true }),
        });
        toast("已改分类并记住该商户，下次导入自动归类");
        await loadFinanceTab();
      }),
    );
    const delBtn = tr.querySelector(".btn-exp-del");
    delBtn.addEventListener("click", () =>
      runAction(delBtn, "删除中...", async () => {
        await api("/api/review/finance/expenses/" + encodeURIComponent(id), { method: "DELETE" });
        await loadFinanceTab();
        toast("已删除该笔账单", {
          undoLabel: "撤销删除",
          onUndo: async () => {
            await api("/api/review/finance/expenses/" + encodeURIComponent(id) + "/restore", { method: "POST" });
            toast("已恢复该笔账单");
            await loadFinanceTab();
          },
        });
      }),
    );
  });
}

// ---- TAB 3: WATCHERS ----
async function loadWatchersTab() {
  const data = await api("/api/review/watchers/state");
  const list = data.watchers || [];
  document.getElementById("nav-count-watchers").textContent = list.filter((w) => w.enabled).length;

  const WATCH_ENGINE_LABELS = {
    fetch: "快速 HTTP",
    scrapling_get: "Scrapling 隐身",
    scrapling_fetch: "Scrapling 浏览器",
  };
  const wEl = document.getElementById("w-list");
  wEl.innerHTML = list.length
    ? list
        .map(
          (w) =>
            '<div class="task-row" data-wid="' + esc(w.id) + '">' +
              '<div class="task-main">' +
                '<div class="task-head">' +
                  '<span class="pill ' + (w.enabled ? "high" : "") + '">' + (w.enabled ? "运行中" : "已暂停") + "</span>" +
                  '<span class="task-title">' + esc(w.name) + "</span>" +
                  '<span class="pill">' + esc(WATCH_ENGINE_LABELS[w.config?.engine] || "快速 HTTP") + "</span>" +
                  '<span class="pill">每 ' + w.interval_minutes + " 分钟</span>" +
                "</div>" +
                '<div style="font-size:12px; color:var(--muted); overflow-wrap:anywhere;">' + esc(w.url) + "</div>" +
                '<div style="font-size:12.5px; margin-top:4px; color:' + (w.last_error ? "var(--danger)" : "var(--text-secondary)") + ';">' +
                  "状态：" + esc(w.last_error || w.last_status || "等待首次检查") + " · 上次检查：" + fmtTime(w.last_checked_at) +
                "</div>" +
              "</div>" +
              '<div class="btn-group">' +
                '<button type="button" class="btn-sm btn-w-check">立即检查</button>' +
                '<button type="button" class="btn-sm btn-w-toggle">' + (w.enabled ? "暂停" : "恢复") + "</button>" +
                '<button type="button" class="btn-danger btn-sm btn-w-del">删除</button>' +
              "</div>" +
            "</div>",
        )
        .join("")
    : '<div class="empty">暂无后台盯梢任务。在上方添加一个网页或价格监控，零模型费用静默运行。</div>';

  wEl.querySelectorAll("[data-wid]").forEach((el) => {
    const id = el.dataset.wid;
    const chk = el.querySelector(".btn-w-check");
    chk.addEventListener("click", () =>
      runAction(chk, "检查中...", async () => {
        const res = await api("/api/review/watchers/" + encodeURIComponent(id) + "/check", { method: "POST" });
        toast(res.error ? "检查失败：" + res.error : "检查完成：" + (res.evalRes?.status || "正常"));
        await loadWatchersTab();
      }),
    );
    const tog = el.querySelector(".btn-w-toggle");
    tog.addEventListener("click", () =>
      runAction(tog, "切换中...", async () => {
        await api("/api/review/watchers/" + encodeURIComponent(id) + "/toggle", { method: "POST" });
        await loadWatchersTab();
      }),
    );
    const del = el.querySelector(".btn-w-del");
    del.addEventListener("click", () => {
      if (del.dataset.confirm !== "1") {
        del.dataset.confirm = "1";
        del.textContent = "确认删除？";
        setTimeout(() => {
          if (del.isConnected && del.dataset.confirm === "1") {
            del.dataset.confirm = "0";
            del.textContent = "删除";
          }
        }, 4000);
        return;
      }
      runAction(del, "删除中...", async () => {
        await api("/api/review/watchers/" + encodeURIComponent(id), { method: "DELETE" });
        toast("已删除盯梢任务");
        await loadWatchersTab();
      });
    });
  });

  const evEl = document.getElementById("w-events-list");
  evEl.innerHTML = (data.events || []).length
    ? data.events
        .map(
          (ev) =>
            '<tr><td style="white-space:nowrap;">' + fmtTime(ev.created_at) +
            "</td><td><strong>" + esc(ev.watcher_name) + "</strong></td><td>" + esc(ev.summary) +
            '<div style="font-size:11.5px; color:var(--muted);">' + esc((ev.detail || "").slice(0, 120)) + "</div></td></tr>",
        )
        .join("")
    : '<tr><td colspan="3" style="text-align:center; color:var(--muted);">暂无变动报警（无变化保持静默）</td></tr>';
}

// ---- TAB 4: MEMORY ----
async function loadMemoryTab() {
  const data = await api("/api/review/memory");
  if (!state.dirtyEditors.has("entities")) {
    document.getElementById("editor-entities").value = data.entities_md || "";
  }
  if (!state.dirtyEditors.has("rules")) {
    document.getElementById("editor-rules").value = data.rules_md || "";
  }
  const sugEl = document.getElementById("rule-suggestions-list");
  if (!data.suggestions || !data.suggestions.length) {
    sugEl.innerHTML = '<div style="font-size:13px; color:var(--muted);">暂无待确认候选规则。积累几条人工判例后点右上角「从历史判例提纯新规则」。</div>';
  } else {
    sugEl.innerHTML = data.suggestions
      .map(
        (s) =>
          '<div class="task-row">' +
            '<div class="task-main">' +
              '<div class="task-title">' + esc(s.rule_text) + "</div>" +
              '<div class="task-hint">依据：' + esc(s.rationale) + "</div>" +
            "</div>" +
            '<div class="btn-group">' +
              '<button type="button" class="btn-primary btn-sm btn-sug-accept" data-id="' + s.id + '">采纳写入</button>' +
              '<button type="button" class="btn-danger btn-sm btn-sug-reject" data-id="' + s.id + '">忽略</button>' +
            "</div>" +
          "</div>",
      )
      .join("");
    sugEl.querySelectorAll(".btn-sug-accept").forEach((b) =>
      b.addEventListener("click", () =>
        runAction(b, "写入中...", async () => {
          await api("/api/review/memory/suggestions/" + b.dataset.id + "/accept", { method: "POST" });
          toast("已写入偏好规则");
          markDirty("rules", "btn-save-rules", false);
          await loadMemoryTab();
        }),
      ),
    );
    sugEl.querySelectorAll(".btn-sug-reject").forEach((b) =>
      b.addEventListener("click", () =>
        runAction(b, "忽略中...", async () => {
          await api("/api/review/memory/suggestions/" + b.dataset.id + "/reject", { method: "POST" });
          toast("已忽略该候选规则");
          await loadMemoryTab();
        }),
      ),
    );
  }

  const epEl = document.getElementById("list-episodes");
  epEl.innerHTML = (data.episodes || []).length
    ? data.episodes
        .map(
          (ep) =>
            "<tr><td>#" + ep.id + "</td><td>" + esc(SOURCE_LABELS[ep.source] || ep.source) +
            "</td><td>" + esc(CAT_LABELS[ep.ai_category] || ep.ai_category || "-") +
            " → <strong>" + esc(CAT_LABELS[ep.final_category] || ep.final_category) + "</strong>" +
            (ep.was_corrected ? ' <span class="pill low">纠偏</span>' : "") +
            '</td><td style="max-width:340px;">' + esc(ep.redacted_snippet.slice(0, 120)) +
            "</td><td>" + esc(ep.final_summary || "-") + "</td></tr>",
        )
        .join("")
    : '<tr><td colspan="5" style="text-align:center; color:var(--muted);">暂无历史判例</td></tr>';
}

// ---- TAB 5: VAULT ----
async function loadVaultTab() {
  const data = await api("/api/review/vault");
  const v = data.vault;
  const total = data.stats?.total || 0;
  const banner = document.getElementById("vault-status-banner");
  banner.className = total > 0 ? "banner" : "banner tight";
  banner.textContent = total > 0
    ? "当前已生效 " + total + " 条自定义敏感词（另内置身份证、银行卡、手机号、支付密码自动拦截）。"
    : "当前已生效 0 条自定义敏感词（下方输入框灰字仅作填写示例，系统内置身份证、银行卡与密码拦截已自动生效）。";

  if (!state.dirtyEditors.has("vault")) {
    document.getElementById("vault-addresses").value = (v.addresses || []).join("\n");
    document.getElementById("vault-banks").value = (v.bank_hints || []).join("\n");
    document.getElementById("vault-identities").value = (v.identities || []).join("\n");
    document.getElementById("vault-custom").value = (v.custom || []).join("\n");
  }
}

// ---- MODALS & KEYBOARD SHORTCUTS ----
let lastFocusBeforeModal = null;
function openModal(id, triggerEl = null) {
  lastFocusBeforeModal = triggerEl || document.activeElement;
  const el = document.getElementById(id);
  el.classList.add("open");
  const focusable = el.querySelector("textarea, input, button");
  if (focusable) focusable.focus();
}
function closeAllModals() {
  document.querySelectorAll(".modal-backdrop.open").forEach((m) => m.classList.remove("open"));
  if (lastFocusBeforeModal && typeof lastFocusBeforeModal.focus === "function") {
    lastFocusBeforeModal.focus();
  }
  lastFocusBeforeModal = null;
}

document.getElementById("modal-manual").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) closeAllModals();
});
document.getElementById("modal-lightbox").addEventListener("click", closeAllModals);

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (document.querySelector(".modal-backdrop.open")) {
      closeAllModals();
      return;
    }
  }
  // Ignore shortcuts when typing in inputs
  const tag = (document.activeElement?.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return;
  if (state.activeTab !== "review") return;

  const cards = [...document.querySelectorAll("#tab-review .card")];
  if (!cards.length) return;
  const idx = cards.findIndex((c) => c.dataset.id === state.focusedCardId);

  if (e.key === "j" || e.key === "J") {
    e.preventDefault();
    const next = cards[Math.min(cards.length - 1, idx + 1)];
    setFocusedCard(next.dataset.id);
    next.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } else if (e.key === "k" || e.key === "K") {
    e.preventDefault();
    const prev = cards[Math.max(0, idx <= 0 ? 0 : idx - 1)];
    setFocusedCard(prev.dataset.id);
    prev.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } else if (e.key === "e" || e.key === "E") {
    const cur = cards[idx >= 0 ? idx : 0];
    const toggle = cur?.querySelector(".btn-toggle-expand");
    if (toggle) { e.preventDefault(); toggle.click(); }
  } else if (e.key === "Enter" && idx >= 0) {
    const cur = cards[idx];
    const btn = cur.querySelector(".btn-approve-quick") || cur.querySelector(".btn-approve");
    if (btn) { e.preventDefault(); btn.click(); }
  } else if ((e.key === "i" || e.key === "I") && idx >= 0) {
    const cur = cards[idx];
    const btn = cur.querySelector(".btn-ignore-quick") || cur.querySelector(".btn-ignore");
    if (btn) { e.preventDefault(); btn.click(); }
  }
});

// ---- ACTION BINDINGS ----
document.getElementById("btn-q-add").addEventListener("click", (e) => {
  const errEl = document.getElementById("q-todo-err");
  const title = document.getElementById("q-title").value.trim();
  errEl.textContent = "";
  if (!title) {
    errEl.textContent = "请填写待办标题。";
    document.getElementById("q-title").focus();
    return;
  }
  runAction(e.currentTarget, "写入中...", async () => {
    await api("/api/review/proactive/tasks", {
      method: "POST",
      body: JSON.stringify({
        title,
        due_at: fromLocalDatetimeInput(document.getElementById("q-due").value),
        estimated_minutes: Number(document.getElementById("q-est").value) || 30,
      }),
    });
    document.getElementById("q-title").value = "";
    toast("已写入 Apple 提醒事项并开始工期追踪");
    await loadProactiveTab();
  });
});

document.getElementById("btn-qc-add").addEventListener("click", (e) => {
  const errEl = document.getElementById("q-cal-err");
  const title = document.getElementById("qc-title").value.trim();
  const start_at = fromLocalDatetimeInput(document.getElementById("qc-start").value);
  const end_at = fromLocalDatetimeInput(document.getElementById("qc-end").value);
  errEl.textContent = "";
  if (!title || !start_at) {
    errEl.textContent = "请填写日程标题和开始时间。";
    return;
  }
  if (end_at && new Date(end_at).getTime() <= new Date(start_at).getTime()) {
    errEl.textContent = "结束时间必须晚于开始时间。";
    return;
  }
  runAction(e.currentTarget, "写入中...", async () => {
    await api("/api/review/proactive/events", {
      method: "POST",
      body: JSON.stringify({
        title,
        start_at,
        end_at,
        location: document.getElementById("qc-loc").value.trim(),
      }),
    });
    document.getElementById("qc-title").value = "";
    document.getElementById("qc-loc").value = "";
    toast("已写入 Apple 日历并重新测算今日净空闲");
    await loadProactiveTab();
  });
});

document.getElementById("btn-p-sync").addEventListener("click", (e) =>
  runAction(e.currentTarget, "同步中...", async () => {
    const res = await api("/api/review/proactive/sync", { method: "POST" });
    toast("同步完成：日历 " + res.calendar_count + " 项，提醒完成 " + res.sync.syncedCompleted + " 项");
    await loadProactiveTab();
  }),
);
document.getElementById("btn-p-notify-crunch").addEventListener("click", (e) =>
  runAction(e.currentTarget, "发送中...", async () => {
    const res = await api("/api/review/proactive/notify", { method: "POST", body: JSON.stringify({ kind: "crunch_alert" }) });
    toast("已推送催办提醒：" + res.result.title);
    await loadProactiveTab();
  }),
);
document.getElementById("btn-p-notify-morning").addEventListener("click", (e) =>
  runAction(e.currentTarget, "发送中...", async () => {
    const res = await api("/api/review/proactive/notify", { method: "POST", body: JSON.stringify({ kind: "morning_brief" }) });
    toast("已推送今日早报：" + res.result.title);
    await loadProactiveTab();
  }),
);
document.getElementById("btn-pc-save").addEventListener("click", (e) =>
  runAction(e.currentTarget, "保存中...", async () => {
    await api("/api/review/proactive/settings", {
      method: "PUT",
      body: JSON.stringify({
        morning_brief_time: document.getElementById("pc-morning").value.trim(),
        evening_review_time: document.getElementById("pc-evening").value.trim(),
        day_end_time: document.getElementById("pc-dayend").value.trim(),
        crunch_check_minutes: Number(document.getElementById("pc-interval").value),
        quiet_hours_start: document.getElementById("pc-qstart").value.trim(),
        quiet_hours_end: document.getElementById("pc-qend").value.trim(),
        buffer_minutes: Number(document.getElementById("pc-buffer").value),
        default_estimated_minutes: Number(document.getElementById("pc-defest").value),
        enabled: document.getElementById("pc-enabled").checked,
        desktop_notifications: document.getElementById("pc-desktop").checked,
        use_ai_copy: document.getElementById("pc-aicopy").checked,
      }),
    });
    toast("主动提醒节奏已保存");
    await loadProactiveTab();
  }),
);

// Review actions
document.getElementById("btn-refresh").addEventListener("click", (e) =>
  runAction(e.currentTarget, "刷新中...", async () => {
    await loadReviewState();
    toast("已刷新审核队列");
  }),
);
document.getElementById("btn-scan").addEventListener("click", (e) =>
  runAction(e.currentTarget, "扫描中...", async () => {
    const res = await api("/api/review/scan-inbox", { method: "POST" });
    toast("扫描完成：新导入 " + res.result.imported + " 条");
    await loadReviewState();
  }),
);
document.getElementById("btn-reanalyze-all").addEventListener("click", (e) =>
  runAction(e.currentTarget, "重跑中...", async () => {
    const res = await api("/api/review/reanalyze-local", { method: "POST" });
    toast("已用 DeepSeek 重新整理 " + res.count + " 条");
    await loadReviewState();
  }),
);
document.getElementById("btn-approve-all-high").addEventListener("click", (e) => {
  const cards = [...document.querySelectorAll("#list-high .card")].filter(
    (c) => c.querySelector(".high-check")?.checked,
  );
  if (!cards.length) return;
  runAction(e.currentTarget, "批量落库中...", async () => {
    let okCount = 0;
    const failed = [];
    for (const card of cards) {
      try {
        const decision = collectCardDecision(card, false);
        await api("/api/review/items/" + encodeURIComponent(card.dataset.id) + "/approve", {
          method: "POST",
          body: JSON.stringify(decision),
        });
        okCount += 1;
      } catch (err) {
        failed.push(err.message);
      }
    }
    await loadReviewState();
    if (failed.length > 0) {
      toast("批准完成：成功 " + okCount + " 条，失败 " + failed.length + " 条（" + failed[0] + "）", 5500);
    } else {
      toast("一键批准完成，成功落库 " + okCount + " 条");
    }
  });
});

document.getElementById("btn-manual").addEventListener("click", (e) => openModal("modal-manual", e.currentTarget));
document.getElementById("btn-manual-cancel").addEventListener("click", closeAllModals);
document.getElementById("btn-manual-submit").addEventListener("click", (e) => {
  const errEl = document.getElementById("manual-err");
  const text = document.getElementById("manual-text").value.trim();
  const fileInput = document.getElementById("manual-file");
  const file = fileInput.files && fileInput.files[0];
  errEl.textContent = "";
  if (!text && !file) {
    errEl.textContent = "请至少输入一段文字或选择一张截图。";
    return;
  }
  runAction(e.currentTarget, "整理中...", async () => {
    let image_base64 = null;
    let image_ext = ".png";
    if (file) {
      const m = file.name.match(/\.[a-z0-9]+$/i);
      if (m) image_ext = m[0].toLowerCase();
      image_base64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(",")[1] || "");
        r.onerror = reject;
        r.readAsDataURL(file);
      });
    }
    await api("/api/review/manual-ingest", {
      method: "POST",
      body: JSON.stringify({ text, image_base64, image_ext, source: "manual-web" }),
    });
    document.getElementById("manual-text").value = "";
    fileInput.value = "";
    closeAllModals();
    toast("已提交并完成初步整理");
    await loadReviewState();
  });
});

// Memory, Vault, Settings actions
document.getElementById("btn-save-entities").addEventListener("click", (e) =>
  runAction(e.currentTarget, "保存中...", async () => {
    await api("/api/review/memory", { method: "PUT", body: JSON.stringify({ entities_md: document.getElementById("editor-entities").value }) });
    markDirty("entities", "btn-save-entities", false);
    toast("实体字典已保存");
  }),
);
document.getElementById("btn-save-rules").addEventListener("click", (e) =>
  runAction(e.currentTarget, "保存中...", async () => {
    await api("/api/review/memory", { method: "PUT", body: JSON.stringify({ rules_md: document.getElementById("editor-rules").value }) });
    markDirty("rules", "btn-save-rules", false);
    toast("偏好规则已保存");
  }),
);
document.getElementById("btn-distill").addEventListener("click", (e) =>
  runAction(e.currentTarget, "提纯中...", async () => {
    const res = await api("/api/review/memory/distill", { method: "POST" });
    toast("提纯完成，生成 " + res.count + " 条候选规则");
    await loadMemoryTab();
  }),
);
document.getElementById("btn-save-vault").addEventListener("click", (e) =>
  runAction(e.currentTarget, "保存中...", async () => {
    await api("/api/review/vault", {
      method: "PUT",
      body: JSON.stringify({
        addresses: splitLines(document.getElementById("vault-addresses").value),
        bank_hints: splitLines(document.getElementById("vault-banks").value),
        identities: splitLines(document.getElementById("vault-identities").value),
        custom: splitLines(document.getElementById("vault-custom").value),
      }),
    });
    markDirty("vault", "btn-save-vault", false);
    toast("隐私保险箱已安全保存");
    await loadVaultTab();
    await loadReviewState();
  }),
);
document.getElementById("btn-test-redact").addEventListener("click", (e) =>
  runAction(e.currentTarget, "检测中...", async () => {
    const res = await api("/api/review/vault/test", {
      method: "POST",
      body: JSON.stringify({ text: document.getElementById("test-redact-input").value }),
    });
    const findingsText = labelFindings(res.findings) || "无命中";
    document.getElementById("test-redact-output").innerHTML =
      (res.blocked_l0
        ? '<div class="l0-box" style="margin-bottom:8px;"><strong>触发本地安全拦截：</strong>' + esc((res.l0_reasons || []).join("；")) + "</div>"
        : '<div class="banner" style="margin-bottom:8px;">通过安检（已遮蔽：' + esc(findingsText) + "）</div>") +
      '<div style="font-size:12px; color:var(--muted); margin-bottom:4px;">实际将发往 DeepSeek Flash 的脱敏文本：</div>' +
      '<div class="ocr-box">' + esc(res.redacted_text) + "</div>";
  }),
);
document.getElementById("btn-save-settings").addEventListener("click", (e) =>
  runAction(e.currentTarget, "保存中...", async () => {
    const apiKey = document.getElementById("cfg-api-key").value.trim();
    const payload = {
      model: document.getElementById("cfg-model").value.trim() || "deepseek-flash",
      base_url: document.getElementById("cfg-base-url").value.trim() || "https://api.deepseek.com",
      cloud_enabled: document.getElementById("cfg-cloud-enabled").checked,
      high_confidence_threshold: Number(document.getElementById("cfg-threshold").value),
      keep_images_days: Number(document.getElementById("cfg-keep-days").value),
    };
    if (apiKey) payload.api_key = apiKey;
    await api("/api/review/settings", { method: "PUT", body: JSON.stringify(payload) });
    document.getElementById("cfg-api-key").value = "";
    toast("模型配置已安全保存");
    await loadReviewState();
  }),
);
document.getElementById("btn-test-deepseek").addEventListener("click", (e) => {
  const out = document.getElementById("deepseek-test-result");
  out.textContent = "正在连接 DeepSeek Flash...";
  runAction(e.currentTarget, "测试中...", async () => {
    try {
      const res = await api("/api/review/settings/test-deepseek", { method: "POST" });
      out.innerHTML = '<span style="color:var(--success); font-weight:600;">连通成功，模型：' + esc(res.model) + "</span>";
    } catch (err) {
      out.innerHTML = '<span style="color:var(--danger); font-weight:600;">连接失败：' + esc(err.message) + "</span>";
      throw err;
    }
  });
});

// Finance & Watcher bindings
document.getElementById("btn-fin-import").addEventListener("click", () => {
  document.getElementById("fin-file-input").click();
});
document.getElementById("fin-file-input").addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const btn = document.getElementById("btn-fin-import");
  runAction(btn, "导入中...", async () => {
    try {
      const file_base64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(",")[1] || "");
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      const res = await api("/api/review/finance/import", {
        method: "POST",
        body: JSON.stringify({ filename: file.name, file_base64 }),
      });
      const s = res.summary;
      toast(
        "导入完成（" + (PLATFORM_LABELS[s.platform] || s.platform) + "）：新增 " + s.imported +
          " 笔，合并重复 " + s.merged_duplicates + " 笔，过滤退款/互转 " + s.filtered_refund_or_transfer + " 笔",
        5200,
      );
      await loadFinanceTab();
    } finally {
      e.target.value = "";
    }
  });
});
document.getElementById("btn-fin-scan").addEventListener("click", (e) =>
  runAction(e.currentTarget, "扫描中...", async () => {
    const res = await api("/api/review/finance/scan-inbox", { method: "POST" });
    toast("扫描完成，处理了 " + (res.results || []).length + " 份账单文件");
    await loadFinanceTab();
  }),
);
document.getElementById("btn-fin-report").addEventListener("click", (e) =>
  runAction(e.currentTarget, "生成中...", async () => {
    await api("/api/review/finance/report", { method: "POST" });
    toast("本周财务分析周报已生成");
    await loadFinanceTab();
  }),
);
document.getElementById("btn-fin-budget").addEventListener("click", (e) =>
  runAction(e.currentTarget, "保存中...", async () => {
    await api("/api/review/finance/budget", {
      method: "PUT",
      body: JSON.stringify({ monthly_budget: Number(document.getElementById("fin-budget-input").value) || 0 }),
    });
    toast("月度预算已更新");
    await loadFinanceTab();
  }),
);
document.getElementById("btn-fe-add").addEventListener("click", (e) => {
  const errEl = document.getElementById("fe-err");
  const amount = Number(document.getElementById("fe-amount").value);
  errEl.textContent = "";
  if (!Number.isFinite(amount) || amount <= 0) {
    errEl.textContent = "请填写大于 0 的消费金额。";
    document.getElementById("fe-amount").focus();
    return;
  }
  runAction(e.currentTarget, "记账中...", async () => {
    await api("/api/review/finance/expenses", {
      method: "POST",
      body: JSON.stringify({
        amount,
        merchant: document.getElementById("fe-merchant").value.trim(),
        category: document.getElementById("fe-cat").value,
        notes: document.getElementById("fe-notes").value.trim(),
      }),
    });
    document.getElementById("fe-amount").value = "";
    document.getElementById("fe-merchant").value = "";
    document.getElementById("fe-notes").value = "";
    toast("已记入本地账本");
    await loadFinanceTab();
  });
});

document.getElementById("w-kind").addEventListener("change", (e) => {
  document.getElementById("w-extra-keyword").style.display = e.target.value === "url_keyword" ? "" : "none";
  document.getElementById("w-extra-price").style.display = e.target.value === "price_below" ? "" : "none";
});
document.getElementById("btn-w-refresh").addEventListener("click", (e) =>
  runAction(e.currentTarget, "刷新中...", async () => {
    await loadWatchersTab();
    toast("盯梢状态已刷新");
  }),
);
document.getElementById("btn-w-create").addEventListener("click", (e) => {
  const errEl = document.getElementById("w-form-err");
  const name = document.getElementById("w-name").value.trim();
  const kind = document.getElementById("w-kind").value;
  const url = document.getElementById("w-url").value.trim();
  const interval_minutes = Number(document.getElementById("w-interval").value) || 30;
  const config = {
    engine: document.getElementById("w-engine").value || "fetch",
  };
  const cssSel = document.getElementById("w-css").value.trim();
  if (cssSel) config.css_selector = cssSel;
  errEl.textContent = "";

  if (!name || !url) {
    errEl.textContent = "请填写任务名称和公开网页地址。";
    return;
  }
  if (!/^https?:\/\//i.test(url)) {
    errEl.textContent = "网页地址必须以 http:// 或 https:// 开头。";
    return;
  }
  if (kind === "url_keyword") {
    config.keyword = document.getElementById("w-keyword").value.trim();
    config.mode = document.getElementById("w-mode").value;
    if (!config.keyword) {
      errEl.textContent = "关键词监控请填写要监测的目标关键词。";
      return;
    }
  } else if (kind === "price_below") {
    config.threshold = Number(document.getElementById("w-threshold").value);
    if (!Number.isFinite(config.threshold) || config.threshold <= 0) {
      errEl.textContent = "降价监控请填写大于 0 的目标价格阈值。";
      return;
    }
    const rx = document.getElementById("w-regex").value.trim();
    if (rx) config.regex = rx;
  }

  runAction(e.currentTarget, "建立基线中...", async () => {
    await api("/api/review/watchers", {
      method: "POST",
      body: JSON.stringify({ name, kind, url, interval_minutes, config }),
    });
    document.getElementById("w-name").value = "";
    document.getElementById("w-url").value = "";
    toast("盯梢任务已创建并完成首次检测");
    await loadWatchersTab();
  });
});

// Initial bootstrap with error guard
Promise.all([
  loadProactiveTab().catch((err) => toast("加载今日作战台失败：" + err.message)),
  loadReviewState().catch((err) => toast("加载状态失败：" + err.message)),
]);
