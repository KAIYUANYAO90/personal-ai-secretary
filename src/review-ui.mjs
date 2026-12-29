export function renderReviewPage() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Personal Agent · 个人秘书工作台</title>
<link rel="stylesheet" href="/assets/review.css" />
</head>
<body>
<div class="app-shell">
  <aside class="sidebar">
    <div class="sidebar-top">
      <div class="brand-row">
        <div class="brand">
          <div class="brand-mark" aria-hidden="true">
            <svg class="ic ic-lg" viewBox="0 0 24 24"><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/><circle cx="12" cy="12" r="3"/></svg>
          </div>
          <div>
            <h1>Personal Agent</h1>
            <small id="sidebar-model">个人秘书 · 本地优先</small>
          </div>
        </div>
        <div class="mobile-controls">
          <span class="status-dot" id="mobile-llm-dot" title="模型状态"></span>
          <button type="button" class="btn-icon" id="btn-theme-toggle-mobile" aria-label="切换浅色或深色外观" title="切换外观">
            <svg class="ic" viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
          </button>
        </div>
      </div>

      <nav class="side-nav" aria-label="主导航">
        <button type="button" class="nav-btn active" data-tab="proactive" aria-current="page">
          <span class="nav-btn-left">
            <svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M9 16l2 2 4-4"/></svg>
            今日作战台
          </span>
          <span class="nav-count" id="nav-count-tasks">0</span>
        </button>
        <button type="button" class="nav-btn" data-tab="review">
          <span class="nav-btn-left">
            <svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>
            晚间审核台
          </span>
          <span class="nav-count" id="nav-count-review">0</span>
        </button>
        <button type="button" class="nav-btn" data-tab="finance">
          <span class="nav-btn-left">
            <svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/></svg>
            财务与周报
          </span>
          <span class="nav-count" id="nav-count-finance">0</span>
        </button>
        <button type="button" class="nav-btn" data-tab="watchers">
          <span class="nav-btn-left">
            <svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
            后台盯梢
          </span>
          <span class="nav-count" id="nav-count-watchers">0</span>
        </button>

        <div class="nav-divider" role="separator"></div>

        <button type="button" class="nav-btn" data-tab="memory">
          <span class="nav-btn-left">
            <svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M12 2a7 7 0 0 1 7 7c0 2.6-1.4 4.8-3.5 6l-.5 3H9l-.5-3C6.4 13.8 5 11.6 5 9a7 7 0 0 1 7-7z"/><path d="M9 21h6"/></svg>
            记忆与规则
          </span>
          <span class="nav-count" id="nav-count-episodes">0</span>
        </button>
        <button type="button" class="nav-btn" data-tab="vault">
          <span class="nav-btn-left">
            <svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
            隐私保险箱
          </span>
          <span class="nav-count" id="nav-count-vault">0</span>
        </button>
        <button type="button" class="nav-btn" data-tab="settings">
          <span class="nav-btn-left">
            <svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1z"/></svg>
            系统设置
          </span>
        </button>
      </nav>
    </div>

    <div class="sidebar-footer">
      <div class="status-chip">
        <span class="status-dot" id="sidebar-llm-dot"></span>
        <span id="sidebar-llm-text">正在检测模型状态...</span>
      </div>
      <button type="button" id="btn-theme-toggle" style="width:100%; justify-content:flex-start;">
        <svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
        <span id="theme-label">切换深色外观</span>
      </button>
    </div>
  </aside>

  <main class="main-wrap">
    <!-- TAB 0: TODAY COCKPIT -->
    <section id="tab-proactive" class="tab-panel active" aria-label="今日作战台">
      <div class="page-header">
        <div>
          <h2>今日作战台</h2>
          <p id="today-date-sub">日历日程与待办清单协同，自动扣除日历占用，精算今日净空闲时间</p>
        </div>
        <div class="btn-group">
          <button type="button" id="btn-p-sync">
            <svg class="ic ic-sm" aria-hidden="true" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
            同步日历与提醒
          </button>
          <button type="button" class="btn-ghost" id="btn-go-proactive-settings">提醒节奏</button>
          <button type="button" class="btn-primary" id="btn-go-review-cta" style="display:none;">去晚间审核</button>
        </div>
      </div>

      <div id="proactive-headline" class="banner">
        <div class="banner-left">
          <svg class="ic ic-lg" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
          <span id="proactive-headline-text">正在测算今日日程占用与待办工期...</span>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-head">
            <span>今日净空闲时间</span>
            <svg class="ic ic-sm" aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
          </div>
          <div class="kpi-val" id="p-kpi-free">-</div>
          <div class="kpi-sub" id="p-kpi-free-sub">已扣除日历占用</div>
          <div class="progress-meta"><span>工时负荷</span><span id="p-progress-pct">0%</span></div>
          <div class="progress-track"><div id="p-progress-bar" class="progress-bar" style="width:0%"></div></div>
        </div>
        <div class="kpi">
          <div class="kpi-head">
            <span>今日待办</span>
            <svg class="ic ic-sm" aria-hidden="true" viewBox="0 0 24 24"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
          </div>
          <div class="kpi-val" id="p-kpi-today">0 项</div>
          <div class="kpi-sub" id="p-kpi-today-min">预计 0 分钟</div>
        </div>
        <div class="kpi">
          <div class="kpi-head">
            <span>工期预警（紧迫 / 吃紧）</span>
            <svg class="ic ic-sm" aria-hidden="true" viewBox="0 0 24 24"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4m0 4h.01"/></svg>
          </div>
          <div class="kpi-val" id="p-kpi-crunch">0 / 0</div>
          <div class="kpi-sub">按「截止时间 − 预计耗时」倒推</div>
        </div>
        <div class="kpi">
          <div class="kpi-head">
            <span>待审核白天截图</span>
            <svg class="ic ic-sm" aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
          </div>
          <div class="kpi-val" id="p-kpi-pending-rev">0</div>
          <div class="kpi-sub"><button type="button" class="btn-ghost btn-sm" id="btn-kpi-go-review" style="padding:2px 0; color:var(--primary);">前往晚间审核台 →</button></div>
        </div>
      </div>

      <!-- Quick Dual-Track Capture -->
      <div class="panel">
        <div class="panel-title">
          <h3>
            <svg class="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
            快速记录
          </h3>
          <div class="segmented" role="tablist" aria-label="记录去向">
            <button type="button" class="seg-btn active" id="seg-mode-todo" role="tab" aria-selected="true">加入待办清单</button>
            <button type="button" class="seg-btn" id="seg-mode-cal" role="tab" aria-selected="false">写入 Apple 日历</button>
          </div>
        </div>

        <div id="quick-form-todo">
          <div class="quick-grid-todo">
            <label class="field">待办标题
              <input type="text" id="q-title" placeholder="例如：写完高等数学第三次作业（回车提交）" />
            </label>
            <label class="field">截止时间（可选）
              <input type="datetime-local" id="q-due" />
            </label>
            <label class="field">预计耗时（分钟）
              <input type="number" id="q-est" min="5" max="1440" value="45" />
            </label>
            <button type="button" class="btn-primary" id="btn-q-add" style="height:37px;">加入待办清单</button>
          </div>
          <div class="chip-row">
            <span style="font-size:12px; color:var(--muted);">快捷耗时：</span>
            <button type="button" class="chip-btn q-est-preset" data-min="15">15分钟</button>
            <button type="button" class="chip-btn q-est-preset" data-min="30">30分钟</button>
            <button type="button" class="chip-btn q-est-preset selected" data-min="45">45分钟</button>
            <button type="button" class="chip-btn q-est-preset" data-min="60">1小时</button>
            <button type="button" class="chip-btn q-est-preset" data-min="90">1.5小时</button>
            <button type="button" class="chip-btn q-est-preset" data-min="120">2小时</button>
          </div>
          <div class="field-err" id="q-todo-err" role="alert"></div>
        </div>

        <div id="quick-form-cal" style="display:none;">
          <div class="quick-grid-cal">
            <label class="field">日程标题
              <input type="text" id="qc-title" placeholder="例如：项目例会 / 课程 / 聚餐" />
            </label>
            <label class="field">开始时间
              <input type="datetime-local" id="qc-start" />
            </label>
            <label class="field">结束时间
              <input type="datetime-local" id="qc-end" />
            </label>
            <label class="field">地点（可选）
              <input type="text" id="qc-loc" placeholder="会议室 / 地点" />
            </label>
            <button type="button" class="btn-calendar" id="btn-qc-add" style="height:37px;">写入 Apple 日历</button>
          </div>
          <div class="chip-row">
            <span style="font-size:12px; color:var(--muted);">快捷时长：</span>
            <button type="button" class="chip-btn qc-dur-preset" data-min="30">30分钟</button>
            <button type="button" class="chip-btn qc-dur-preset selected" data-min="60">1小时</button>
            <button type="button" class="chip-btn qc-dur-preset" data-min="90">1.5小时</button>
            <button type="button" class="chip-btn qc-dur-preset" data-min="120">2小时</button>
          </div>
          <div class="field-err" id="q-cal-err" role="alert"></div>
        </div>
      </div>

      <!-- Dual Column: Calendar Timeline + Task Radar -->
      <div class="cockpit-split">
        <div class="panel">
          <div class="panel-title">
            <h3>
              <svg class="ic" aria-hidden="true" style="color:var(--calendar);" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
              今日 Apple 日历日程
              <span class="pill cat-calendar" id="p-badge-cal">0</span>
            </h3>
            <span class="pill tnum" id="p-cal-busy-pill">剩余占用 0分钟</span>
          </div>
          <div id="p-calendar-error" class="l0-box" style="display:none; margin-bottom:10px;"></div>
          <div id="p-calendar-list" class="list-stack"></div>
        </div>

        <div class="panel">
          <div class="panel-title">
            <h3>
              <svg class="ic" aria-hidden="true" style="color:var(--primary);" viewBox="0 0 24 24"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
              待办清单雷达
              <span class="pill cat-todo" id="p-badge-tasks">0</span>
            </h3>
            <span style="font-size:12px; color:var(--muted);">按紧迫度自动排序</span>
          </div>
          <div id="p-task-list" class="list-stack"></div>
        </div>
      </div>

      <!-- Recent Proactive Alerts Log -->
      <div class="panel panel-tight">
        <div style="padding:14px 18px 10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <h3 style="margin:0; font-size:15px; font-weight:650;">最近主动提醒记录</h3>
          <button type="button" class="btn-ghost btn-sm" id="btn-go-proactive-settings-2">调整免打扰与提醒时间 →</button>
        </div>
        <table>
          <thead><tr><th>时间</th><th>类型</th><th>内容</th></tr></thead>
          <tbody id="p-logs-list"></tbody>
        </table>
      </div>
    </section>

    <!-- TAB 1: EVENING REVIEW WORKBENCH -->
    <section id="tab-review" class="tab-panel" aria-label="晚间审核台">
      <div class="page-header">
        <div>
          <h2>晚间审核台</h2>
          <p>白天截图与微信转发先在本机打码，再由 DeepSeek Flash 初筛分类；高置信默认折叠速批，不确定的由你拍板沉淀记忆</p>
        </div>
        <div class="btn-group">
          <button type="button" class="btn-primary" id="btn-scan">
            <svg class="ic ic-sm" aria-hidden="true" viewBox="0 0 24 24"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>
            扫描 iCloud 收件箱
          </button>
          <button type="button" id="btn-manual">
            <svg class="ic ic-sm" aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
            手动投入
          </button>
          <button type="button" id="btn-reanalyze-all">重跑本地兜底项</button>
          <button type="button" id="btn-refresh">刷新</button>
        </div>
      </div>

      <div id="api-banner" class="banner" style="display:none;"></div>

      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-head"><span>高置信建议（速批）</span></div><div class="kpi-val" id="kpi-high">0</div><div class="kpi-sub" id="kpi-thresh">阈值 ≥ 85%</div></div>
        <div class="kpi"><div class="kpi-head"><span>需你拍板（低置信）</span></div><div class="kpi-val" id="kpi-low">0</div><div class="kpi-sub">确认后自动沉淀记忆</div></div>
        <div class="kpi"><div class="kpi-head"><span>本地安全隔离</span></div><div class="kpi-val" id="kpi-l0">0</div><div class="kpi-sub" title="命中身份证、密码、安全码等高敏特征，绝不发往云端">高敏内容未离开本机</div></div>
        <div class="kpi"><div class="kpi-head"><span>已落库 / 历史判例</span></div><div class="kpi-val" id="kpi-done">0 / 0</div><div class="kpi-sub" id="kpi-expenses">已入账 0 笔</div></div>
      </div>

      <div id="review-all-clear" class="all-clear-card" style="display:none;">
        <div>
          <strong>今晚待审队列已全部清空</strong>
          <span id="review-all-clear-sub">所有白天截图和转发都已归档，可以安心收工。</span>
        </div>
        <button type="button" id="btn-clear-go-today">回到今日作战台</button>
      </div>

      <div class="section-head">
        <h3>
          高置信度建议区
          <span class="pill high" id="badge-high">0</span>
          <span class="kbd-hint">快捷键：<kbd>J</kbd>/<kbd>K</kbd> 切换 · <kbd>Enter</kbd> 批准 · <kbd>E</kbd> 修改 · <kbd>I</kbd> 忽略</span>
        </h3>
        <button type="button" class="btn-primary" id="btn-approve-all-high" disabled>一键批准已选高置信项</button>
      </div>
      <div id="list-high"></div>

      <div class="section-head">
        <h3>需你拍板区（低置信度与本地隔离） <span class="pill low" id="badge-low">0</span></h3>
      </div>
      <div id="list-low"></div>

      <div class="section-head">
        <h3>最近已处理与一键撤回 <span class="pill" id="badge-history">0</span></h3>
      </div>
      <div class="panel panel-tight">
        <table>
          <thead><tr><th>时间</th><th>去向</th><th>最终内容</th><th>状态</th><th>操作</th></tr></thead>
          <tbody id="list-history"></tbody>
        </table>
      </div>
    </section>

    <!-- TAB 2: FINANCE & WEEKLY DIGEST -->
    <section id="tab-finance" class="tab-panel" aria-label="财务与周报">
      <div class="page-header">
        <div>
          <h2>财务账本与每周分析</h2>
          <p>支付宝、微信、银行卡官方账单自动跨平台去重；明细全程留本机，仅发匿名汇总给 DeepSeek Flash 写周报</p>
        </div>
        <div class="btn-group">
          <input type="file" id="fin-file-input" class="sr-only" accept=".csv,.xlsx" />
          <button type="button" class="btn-primary" id="btn-fin-import">
            <svg class="ic ic-sm" aria-hidden="true" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            导入官方账单 (CSV/XLSX)
          </button>
          <button type="button" id="btn-fin-scan">扫描 iCloud 账单目录</button>
          <button type="button" class="btn-accent" id="btn-fin-report">生成本周财务分析</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-head"><span>近 7 天总支出</span></div>
          <div class="kpi-val" id="f-kpi-week">¥0.00</div>
          <div class="kpi-sub" id="f-kpi-wow">暂无上周对比</div>
        </div>
        <div class="kpi">
          <div class="kpi-head"><span>近 7 天日均消费</span></div>
          <div class="kpi-val" id="f-kpi-daily">¥0.00</div>
          <div class="kpi-sub" id="f-kpi-cnt">共 0 笔支出</div>
        </div>
        <div class="kpi">
          <div class="kpi-head"><span>本月累计支出</span></div>
          <div class="kpi-val" id="f-kpi-month">¥0.00</div>
          <div class="kpi-sub" id="f-kpi-budget">未设月度预算</div>
          <div class="progress-track" style="margin-top:8px;"><div id="f-budget-bar" class="progress-bar" style="width:0%"></div></div>
        </div>
        <div class="kpi">
          <div class="kpi-head"><span>订阅与续费预警</span></div>
          <div class="kpi-val" id="f-kpi-subs">0</div>
          <div class="kpi-sub" id="f-kpi-subs-sub">7天内即将续费 0 项</div>
        </div>
      </div>

      <div class="two-col">
        <div>
          <div class="panel">
            <div class="panel-title"><h3>每周财务分析周报（本地聚合后分析）</h3></div>
            <div id="fin-report-box" class="report-body">点击右上角「生成本周财务分析」，系统会先在本机汇总消费分类与续费，再由 DeepSeek Flash 生成简明控预算建议。</div>
            <div id="fin-report-meta" class="report-meta"></div>
          </div>

          <div class="panel">
            <div class="panel-title"><h3>近 7 天分类占比</h3></div>
            <div id="fin-cat-bars"></div>
          </div>

          <div class="panel">
            <div class="panel-title"><h3>订阅与自动续费雷达</h3></div>
            <div id="fin-subs-list" class="list-stack"></div>
          </div>
        </div>

        <div>
          <div class="panel">
            <div class="panel-title">
              <h3>快速记一笔与月度预算</h3>
              <div class="btn-group">
                <input type="number" id="fin-budget-input" placeholder="月度预算(元)" aria-label="月度预算金额" style="width:128px; padding:5px 8px; font-size:12.5px;" />
                <button type="button" class="btn-sm" id="btn-fin-budget">设预算</button>
              </div>
            </div>
            <div class="form-row" style="margin-bottom:8px;">
              <label class="field">金额（元）<input type="number" step="0.01" min="0.01" id="fe-amount" placeholder="38.50" /></label>
              <label class="field">商户名称<input type="text" id="fe-merchant" placeholder="如：瑞幸咖啡" /></label>
            </div>
            <div class="form-row" style="margin-bottom:10px;">
              <label class="field">分类
                <select id="fe-cat">
                  <option value="餐饮">餐饮</option><option value="交通">交通</option><option value="购物">购物</option>
                  <option value="居住">居住</option><option value="娱乐">娱乐</option><option value="医疗">医疗</option>
                  <option value="学习">学习</option><option value="订阅">订阅</option><option value="其他">其他</option>
                </select>
              </label>
              <label class="field">备注<input type="text" id="fe-notes" placeholder="可选" /></label>
            </div>
            <button type="button" class="btn-primary" id="btn-fe-add">记入账本</button>
            <div class="field-err" id="fe-err" role="alert"></div>
            <p class="hint" id="fin-inbox-hint" style="margin-top:8px; margin-bottom:0;"></p>
          </div>

          <div class="panel panel-tight">
            <div style="padding:14px 16px 10px; display:flex; justify-content:space-between; align-items:center;">
              <h3 style="margin:0; font-size:14.5px;">最近账单明细（改分类自动记住该商户）</h3>
            </div>
            <table>
              <thead><tr><th>时间</th><th>商户</th><th>分类</th><th>金额</th><th>操作</th></tr></thead>
              <tbody id="fin-expenses-list"></tbody>
            </table>
          </div>
        </div>
      </div>
    </section>

    <!-- TAB 3: ZERO-TOKEN WATCHERS -->
    <section id="tab-watchers" class="tab-panel" aria-label="后台盯梢">
      <div class="page-header">
        <div>
          <h2>后台低成本定时盯梢</h2>
          <p>纯本地脚本定时检测，零模型费用；页面无变化保持静默，命中目标才弹提醒</p>
        </div>
        <button type="button" id="btn-w-refresh">刷新状态</button>
      </div>

      <div class="panel">
        <div class="panel-title"><h3>新建盯梢任务</h3></div>
        <div class="form-row" style="margin-bottom:10px;">
          <label class="field">任务名称<input type="text" id="w-name" placeholder="例如：教务处选课通知 / 演唱会放票" /></label>
          <label class="field">监控类型
            <select id="w-kind">
              <option value="url_keyword">网页出现或消失关键词</option>
              <option value="url_change">网页正文内容更新</option>
              <option value="price_below">价格低于目标阈值</option>
            </select>
          </label>
        </div>
        <div class="form-row" style="margin-bottom:10px;">
          <label class="field">公开网页地址（http / https）<input type="url" id="w-url" placeholder="https://example.com/notice" /></label>
          <label class="field">检查间隔（分钟，最小 5）<input type="number" id="w-interval" min="5" max="1440" value="30" /></label>
        </div>
        <div class="form-row" style="margin-bottom:10px;">
          <label class="field">抓取引擎
            <select id="w-engine">
              <option value="fetch">标准快速 HTTP（静态页首选，最轻量）</option>
              <option value="scrapling_get">Scrapling 隐身 HTTP（防基础反爬 + CSS 提取）</option>
              <option value="scrapling_fetch">Scrapling 无头浏览器（JS 动态渲染页面）</option>
            </select>
          </label>
          <label class="field">可选：CSS 选择器（配合 Scrapling 精准盯某块区域）
            <input type="text" id="w-css" placeholder="例如：.notice-list 或 #price" />
          </label>
        </div>
        <div class="form-row" id="w-extra-keyword" style="margin-bottom:12px;">
          <label class="field">目标关键词<input type="text" id="w-keyword" placeholder="例如：报名开始 / 名单公示" /></label>
          <label class="field">触发方式
            <select id="w-mode">
              <option value="appear">页面出现该词时提醒</option>
              <option value="disappear">页面消失该词时提醒（如“已售罄”消失）</option>
            </select>
          </label>
        </div>
        <div class="form-row" id="w-extra-price" style="display:none; margin-bottom:12px;">
          <label class="field">目标价格阈值（≤ 此金额报警）<input type="number" step="0.01" min="0.01" id="w-threshold" placeholder="500" /></label>
          <label class="field">可选：价格匹配规则（留空自动匹配 ¥数字）<input type="text" id="w-regex" placeholder="例如：price[&quot;: ]+(\d+)" /></label>
        </div>
        <button type="button" class="btn-primary" id="btn-w-create">创建并立即建立基线</button>
        <div class="field-err" id="w-form-err" role="alert"></div>
      </div>

      <div class="two-col">
        <div class="panel">
          <div class="panel-title"><h3>运行中的盯梢任务</h3></div>
          <div id="w-list" class="list-stack"></div>
        </div>
        <div class="panel panel-tight">
          <div style="padding:14px 16px 10px;">
            <h3 style="margin:0; font-size:15px;">变动报警历史</h3>
          </div>
          <table>
            <thead><tr><th>时间</th><th>监控任务</th><th>触发详情</th></tr></thead>
            <tbody id="w-events-list"></tbody>
          </table>
        </div>
      </div>
    </section>

    <!-- TAB 4: MEMORY & RULES -->
    <section id="tab-memory" class="tab-panel" aria-label="记忆与规则">
      <div class="page-header">
        <div>
          <h2>记忆与规则</h2>
          <p>所有实体字典与偏好规则都以纯文本存在本机，随时可改；整理新截图时自动带入，越用越懂你</p>
        </div>
        <button type="button" class="btn-primary" id="btn-distill">从历史判例提纯新规则</button>
      </div>

      <div class="panel">
        <div class="panel-title"><h3>候选新规则（周期记忆提纯）</h3></div>
        <div id="rule-suggestions-list"></div>
      </div>

      <div class="two-col">
        <div class="panel">
          <div class="panel-title"><h3>实体字典（entities.md）</h3></div>
          <p class="hint">记录常用人物、群聊、课程及商户归属，帮助手一眼认出背景。</p>
          <textarea id="editor-entities" style="min-height:260px;" class="mono"></textarea>
          <div style="margin-top:10px;"><button type="button" class="btn-primary" id="btn-save-entities">保存实体字典</button></div>
        </div>
        <div class="panel">
          <div class="panel-title"><h3>个人偏好规则（rules.md）</h3></div>
          <p class="hint">写明你的个人归类习惯；审核页勾选「记住这条规律」也会自动追加到这里。</p>
          <textarea id="editor-rules" style="min-height:260px;" class="mono"></textarea>
          <div style="margin-top:10px;"><button type="button" class="btn-primary" id="btn-save-rules">保存偏好规则</button></div>
        </div>
      </div>

      <div class="panel panel-tight">
        <div style="padding:14px 16px 10px;">
          <h3 style="margin:0; font-size:15px;">最近沉淀的历史纠偏判例</h3>
        </div>
        <table>
          <thead><tr><th>#</th><th>来源</th><th>原判 → 终判</th><th>脱敏片段</th><th>终判摘要</th></tr></thead>
          <tbody id="list-episodes"></tbody>
        </table>
      </div>
    </section>

    <!-- TAB 5: PRIVACY VAULT -->
    <section id="tab-vault" class="tab-panel" aria-label="隐私保险箱">
      <div class="page-header">
        <div>
          <h2>隐私保险箱</h2>
          <p>仅保存于本机私密文件（仅当前用户可读）；发往云端前自动替换成可逆占位符，身份证与密码类自动本地拦截</p>
        </div>
      </div>

      <div id="vault-status-banner" class="banner"></div>

      <div class="two-col">
        <div class="panel">
          <div class="panel-title"><h3>本地敏感词表</h3></div>
          <label class="field" style="margin-bottom:10px;">
            家庭住址 / 小区名 / 楼栋门牌（每行一条）
            <textarea id="vault-addresses" placeholder="例：某花园小区（填真实词后点下方保存生效）"></textarea>
          </label>
          <label class="field" style="margin-bottom:10px;">
            银行卡尾号 / 账户线索
            <textarea id="vault-banks" placeholder="例：尾号8899 / 招行工资卡"></textarea>
          </label>
          <label class="field" style="margin-bottom:10px;">
            真实姓名 / 家人姓名
            <textarea id="vault-identities" placeholder="例：家人姓名或昵称"></textarea>
          </label>
          <label class="field" style="margin-bottom:14px;">
            其他自定义隔离词
            <textarea id="vault-custom" placeholder="任何不想发往云端的私密词条"></textarea>
          </label>
          <button type="button" class="btn-primary" id="btn-save-vault">保存隐私保险箱</button>
        </div>

        <div class="panel">
          <div class="panel-title"><h3>实时脱敏安检演练台</h3></div>
          <p class="hint">粘贴任意一段测试文案，立即核对实际发往 DeepSeek 的脱敏文本与安全拦截结果。</p>
          <textarea id="test-redact-input" style="min-height:140px;" placeholder="试试粘贴一段带手机号、银行卡号或家庭住址的文案..."></textarea>
          <div style="margin:10px 0;"><button type="button" class="btn-primary" id="btn-test-redact">运行安检预览</button></div>
          <div id="test-redact-output"></div>
        </div>
      </div>
    </section>

    <!-- TAB 6: SETTINGS -->
    <section id="tab-settings" class="tab-panel" aria-label="系统设置">
      <div class="page-header">
        <div>
          <h2>系统设置</h2>
          <p>管理模型密钥、主动提醒节奏与 iCloud 离线队列；所有密钥仅存本机受保护配置，绝不输出日志</p>
        </div>
      </div>

      <div class="two-col">
        <div class="panel">
          <div class="panel-title"><h3>DeepSeek Flash 模型配置</h3></div>
          <div style="margin-bottom:10px; font-size:13px;">当前状态：<strong id="cfg-key-status">检查中...</strong></div>
          <label class="field" style="margin-bottom:10px;">
            输入 / 更新 DeepSeek API Key（留空保持不变）
            <input type="password" id="cfg-api-key" placeholder="sk-..." autocomplete="off" />
          </label>
          <div class="form-row" style="margin-bottom:10px;">
            <label class="field">模型名称<input type="text" id="cfg-model" value="deepseek-flash" /></label>
            <label class="field">接口地址<input type="url" id="cfg-base-url" value="https://api.deepseek.com" /></label>
          </div>
          <div class="form-row" style="margin-bottom:12px;">
            <label class="field">高置信速批阈值<input type="number" step="0.05" min="0.5" max="0.99" id="cfg-threshold" value="0.85" /></label>
            <label class="field">已审原图保留天数<input type="number" min="1" max="90" id="cfg-keep-days" value="7" /></label>
          </div>
          <label class="check-line">
            <input type="checkbox" id="cfg-cloud-enabled" /> 启用 DeepSeek Flash 云端初筛（仅发脱敏文本，高敏本地拦截）
          </label>
          <div class="btn-group" style="margin-top:12px;">
            <button type="button" class="btn-primary" id="btn-save-settings">保存模型配置</button>
            <button type="button" id="btn-test-deepseek">测试模型连通性</button>
          </div>
          <div id="deepseek-test-result" style="margin-top:10px; font-size:13px;"></div>
        </div>

        <div class="panel" id="panel-proactive-settings">
          <div class="panel-title"><h3>主动提醒与免打扰节奏</h3></div>
          <p class="hint">免打扰时段内绝不弹窗；净空闲不足或单项快做不完时，按冷却间隔主动催办。</p>
          <div class="form-row" style="margin-bottom:10px;">
            <label class="field">每日早报时间<input type="time" id="pc-morning" value="08:30" /></label>
            <label class="field">晚间催审核时间<input type="time" id="pc-evening" value="21:00" /></label>
          </div>
          <div class="form-row" style="margin-bottom:10px;">
            <label class="field">今日收工时间<input type="time" id="pc-dayend" value="23:00" /></label>
            <label class="field">工期强催冷却（分钟）<input type="number" id="pc-interval" min="5" max="240" value="30" /></label>
          </div>
          <div class="form-row" style="margin-bottom:10px;">
            <label class="field">免打扰开始<input type="time" id="pc-qstart" value="23:00" /></label>
            <label class="field">免打扰结束<input type="time" id="pc-qend" value="07:30" /></label>
          </div>
          <div class="form-row" style="margin-bottom:12px;">
            <label class="field">倒推开工缓冲（分钟）<input type="number" id="pc-buffer" min="0" max="120" value="15" /></label>
            <label class="field">默认预计耗时（分钟）<input type="number" id="pc-defest" min="5" max="480" value="30" /></label>
          </div>
          <label class="check-line"><input type="checkbox" id="pc-enabled" checked /> 开启后台主动巡检</label>
          <label class="check-line"><input type="checkbox" id="pc-desktop" checked /> 弹出 macOS 桌面提醒（带提示音）</label>
          <label class="check-line"><input type="checkbox" id="pc-aicopy" checked /> 用 DeepSeek Flash 润色催办文案</label>
          <div class="btn-group" style="margin-top:12px;">
            <button type="button" class="btn-primary" id="btn-pc-save">保存提醒配置</button>
            <button type="button" class="btn-sm" id="btn-p-notify-morning">试发早报弹窗</button>
            <button type="button" class="btn-sm" id="btn-p-notify-crunch">试发催办弹窗</button>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-title"><h3>iCloud Drive 离线队列与手机快捷指令</h3></div>
        <div class="ocr-box mono" id="cfg-icloud-info">读取中...</div>
        <h4 style="margin:14px 0 6px; font-size:14px;">iPhone 2 步离线快捷指令</h4>
        <ol style="font-size:13px; color:var(--text-secondary); padding-left:18px; margin:0;">
          <li><strong>截屏</strong>（或在共享表单中接收相册图像）</li>
          <li><strong>存储文件</strong> → 关闭「询问存储位置」→ 路径选 <code>iCloud Drive / PersonalAgent / Inbox</code></li>
        </ol>
        <p class="hint" style="margin-top:8px; margin-bottom:0;">Mac 开机后自动离线识别图片文字、本地脱敏并清理云端暂存。</p>
      </div>
    </section>
  </main>
</div>

<!-- Manual ingest modal -->
<div class="modal-backdrop" id="modal-manual" role="dialog" aria-modal="true" aria-labelledby="modal-manual-title">
  <div class="modal-box">
    <h3 id="modal-manual-title" style="margin:0 0 6px; font-size:16px;">手动投入文本或截图</h3>
    <p class="hint">走完整本地隐私安检与 DeepSeek Flash 分流（日历 / 待办 / 账单 / 备忘）。</p>
    <label class="field" style="margin-bottom:10px;">
      文字内容（若选了截图会自动离线提字）
      <textarea id="manual-text" placeholder="粘贴一段群聊、预约通知、课程表、账单或待办文本..."></textarea>
    </label>
    <label class="field" style="margin-bottom:14px;">
      上传截图图片（PNG / JPG / HEIC）
      <input type="file" id="manual-file" accept="image/*" />
    </label>
    <div class="field-err" id="manual-err" role="alert"></div>
    <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:8px;">
      <button type="button" id="btn-manual-cancel">取消</button>
      <button type="button" class="btn-primary" id="btn-manual-submit">提交整理</button>
    </div>
  </div>
</div>

<!-- Lightbox -->
<div class="modal-backdrop lightbox" id="modal-lightbox" role="dialog" aria-modal="true" aria-label="截图原图预览">
  <img id="lightbox-img" src="" alt="预览截图" />
</div>

<div class="toast" id="toast" role="status" aria-live="polite">
  <span id="toast-text"></span>
  <button type="button" class="toast-undo" id="toast-undo-btn" style="display:none;">撤销</button>
</div>

<script src="/assets/review.js" defer></script>
</body>
</html>`;
}
