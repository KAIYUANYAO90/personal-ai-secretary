import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

function safeParseJSON(raw, fallback = null) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function normalizeUtcIso(raw, fallback = null) {
  if (!raw) return fallback;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
}

export class AgentDatabase {
  constructor(dataDir) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dataDir, 0o700);
    this.dataDir = dataDir;
    this.path = path.join(dataDir, "agent.sqlite3");
    this.db = new DatabaseSync(this.path);
    fs.chmodSync(this.path, 0o600);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS captures (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        source TEXT NOT NULL,
        idempotency_key TEXT UNIQUE,
        raw_text TEXT,
        redacted_text TEXT,
        status TEXT NOT NULL,
        response_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS created_reminders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        capture_id TEXT NOT NULL,
        task_index INTEGER NOT NULL,
        reminder_id TEXT NOT NULL,
        title TEXT NOT NULL,
        list_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        undone_at TEXT,
        FOREIGN KEY (capture_id) REFERENCES captures(id)
      );

      CREATE TABLE IF NOT EXISTS audit_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        event TEXT NOT NULL,
        capture_id TEXT,
        detail_json TEXT
      );

      CREATE TABLE IF NOT EXISTS review_items (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        source TEXT NOT NULL,
        idempotency_key TEXT UNIQUE,
        status TEXT NOT NULL,
        raw_text TEXT,
        redacted_text TEXT,
        redaction_findings_json TEXT,
        redaction_map_json TEXT,
        privacy_level TEXT NOT NULL DEFAULT 'L1',
        blocked_l0 INTEGER NOT NULL DEFAULT 0,
        l0_reasons_json TEXT,
        image_rel_path TEXT,
        ai_engine TEXT NOT NULL,
        ai_category TEXT NOT NULL,
        ai_summary TEXT,
        ai_confidence REAL NOT NULL DEFAULT 0,
        ai_reason TEXT,
        ai_question TEXT,
        ai_suggested_rule TEXT,
        ai_payload_json TEXT NOT NULL,
        final_payload_json TEXT,
        reminder_ids_json TEXT,
        expense_id TEXT,
        reviewed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS expenses (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        occurred_at TEXT,
        amount REAL NOT NULL,
        currency TEXT NOT NULL DEFAULT 'CNY',
        merchant TEXT,
        category TEXT NOT NULL DEFAULT '其他',
        account_label TEXT,
        source TEXT NOT NULL,
        review_item_id TEXT,
        notes TEXT,
        undone_at TEXT
      );

      CREATE TABLE IF NOT EXISTS memory_episodes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        review_item_id TEXT,
        source TEXT NOT NULL,
        redacted_snippet TEXT NOT NULL,
        keywords_json TEXT NOT NULL,
        ai_category TEXT,
        final_category TEXT NOT NULL,
        final_summary TEXT,
        final_payload_json TEXT NOT NULL,
        user_note TEXT,
        was_corrected INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS rule_suggestions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        rule_text TEXT NOT NULL,
        rationale TEXT,
        episode_ids_json TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        decided_at TEXT
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        title TEXT NOT NULL,
        due_at TEXT,
        remind_at TEXT,
        estimated_minutes INTEGER NOT NULL DEFAULT 30,
        priority INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'open',
        reminder_id TEXT,
        review_item_id TEXT,
        source TEXT NOT NULL DEFAULT 'review',
        notes TEXT,
        completed_at TEXT,
        last_alert_at TEXT
      );

      CREATE TABLE IF NOT EXISTS proactive_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        channel TEXT NOT NULL DEFAULT 'desktop',
        delivered INTEGER NOT NULL DEFAULT 1,
        meta_json TEXT
      );

      CREATE TABLE IF NOT EXISTS calendar_events (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        title TEXT NOT NULL,
        start_at TEXT NOT NULL,
        end_at TEXT NOT NULL,
        all_day INTEGER NOT NULL DEFAULT 0,
        location TEXT,
        calendar_name TEXT,
        event_id TEXT,
        review_item_id TEXT,
        source TEXT NOT NULL DEFAULT 'review',
        notes TEXT,
        status TEXT NOT NULL DEFAULT 'active'
      );

      CREATE TABLE IF NOT EXISTS wechat_actions (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        action_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        external_id TEXT,
        summary TEXT NOT NULL,
        marker TEXT,
        undone_at TEXT
      );

      CREATE TABLE IF NOT EXISTS merchant_rules (
        merchant_pattern TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        is_subscription INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS finance_reports (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        aggregate_json TEXT NOT NULL,
        ai_engine TEXT NOT NULL,
        summary_md TEXT NOT NULL,
        highlights_json TEXT
      );

      CREATE TABLE IF NOT EXISTS watchers (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        url TEXT NOT NULL,
        config_json TEXT NOT NULL,
        interval_minutes INTEGER NOT NULL DEFAULT 30,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_checked_at TEXT,
        last_status TEXT,
        last_hash TEXT,
        last_value TEXT,
        last_triggered_at TEXT,
        last_error TEXT
      );

      CREATE TABLE IF NOT EXISTS watcher_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        watcher_id TEXT NOT NULL,
        watcher_name TEXT NOT NULL,
        summary TEXT NOT NULL,
        detail TEXT,
        notified INTEGER NOT NULL DEFAULT 1
      );
    `);

    this.ensureExpenseColumns();
    this.ensureIndexes();
  }

  ensureIndexes() {
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_expenses_ext ON expenses(platform, external_tx_id);
      CREATE INDEX IF NOT EXISTS idx_expenses_dedup ON expenses(dedup_hash);
      CREATE INDEX IF NOT EXISTS idx_expenses_occurred ON expenses(occurred_at);
      CREATE INDEX IF NOT EXISTS idx_review_status ON review_items(status, captured_at);
      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, due_at);
      CREATE INDEX IF NOT EXISTS idx_cal_range ON calendar_events(status, start_at, end_at);
      CREATE INDEX IF NOT EXISTS idx_proactive_kind ON proactive_logs(kind, id);
    `);
  }

  transaction(fn) {
    this.db.exec("BEGIN");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback failure if already aborted
      }
      throw error;
    }
  }

  ensureExpenseColumns() {
    const existing = new Set(
      this.db
        .prepare("PRAGMA table_info(expenses)")
        .all()
        .map((c) => c.name),
    );
    const additions = [
      ["direction", "TEXT NOT NULL DEFAULT 'expense'"],
      ["platform", "TEXT DEFAULT 'manual'"],
      ["external_tx_id", "TEXT"],
      ["dedup_hash", "TEXT"],
      ["is_subscription", "INTEGER NOT NULL DEFAULT 0"],
      ["merged_into_id", "TEXT"],
    ];
    for (const [col, def] of additions) {
      if (!existing.has(col)) {
        this.db.exec(`ALTER TABLE expenses ADD COLUMN ${col} ${def}`);
      }
    }
  }

  close() {
    this.db.close();
  }

  audit(event, captureId, detail = {}) {
    this.db
      .prepare(
        "INSERT INTO audit_events (ts, event, capture_id, detail_json) VALUES (?, ?, ?, ?)",
      )
      .run(
        new Date().toISOString(),
        event,
        captureId ?? null,
        JSON.stringify(detail),
      );
  }

  // ---- Legacy captures & created_reminders API (kept 100% compatible) ----

  getCaptureByKey(key) {
    if (!key) return null;
    return (
      this.db
        .prepare("SELECT * FROM captures WHERE idempotency_key = ?")
        .get(key) ?? null
    );
  }

  insertCapture({
    id,
    createdAt,
    source,
    idempotencyKey,
    rawText,
    redactedText,
    status,
    response,
  }) {
    this.db
      .prepare(
        `INSERT INTO captures
          (id, created_at, source, idempotency_key, raw_text, redacted_text, status, response_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        createdAt,
        source,
        idempotencyKey ?? null,
        rawText,
        redactedText,
        status,
        JSON.stringify(response),
      );
  }

  updateCapture(id, status, response) {
    this.db
      .prepare("UPDATE captures SET status = ?, response_json = ? WHERE id = ?")
      .run(status, JSON.stringify(response), id);
  }

  addCreatedReminder(captureId, taskIndex, reminder) {
    this.db
      .prepare(
        `INSERT INTO created_reminders
          (capture_id, task_index, reminder_id, title, list_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        captureId,
        taskIndex,
        reminder.reminder_id,
        reminder.title,
        reminder.list_name,
        new Date().toISOString(),
      );
  }

  listActiveReminders(captureId) {
    return this.db
      .prepare(
        `SELECT * FROM created_reminders
         WHERE capture_id = ? AND undone_at IS NULL
         ORDER BY task_index ASC`,
      )
      .all(captureId);
  }

  markReminderUndone(rowId) {
    this.db
      .prepare("UPDATE created_reminders SET undone_at = ? WHERE id = ?")
      .run(new Date().toISOString(), rowId);
  }

  getCapture(id) {
    return (
      this.db.prepare("SELECT * FROM captures WHERE id = ?").get(id) ?? null
    );
  }

  // ---- Review Queue API ----

  hydrateReviewItem(row) {
    if (!row) return null;
    return {
      ...row,
      blocked_l0: Boolean(row.blocked_l0),
      redaction_findings: safeParseJSON(row.redaction_findings_json, {}),
      redaction_map: safeParseJSON(row.redaction_map_json, {}),
      l0_reasons: safeParseJSON(row.l0_reasons_json, []),
      ai_payload: safeParseJSON(row.ai_payload_json, {}),
      final_payload: safeParseJSON(row.final_payload_json, null),
      reminder_ids: safeParseJSON(row.reminder_ids_json, []),
    };
  }

  getReviewItemByKey(key) {
    if (!key) return null;
    const row = this.db
      .prepare("SELECT * FROM review_items WHERE idempotency_key = ?")
      .get(key);
    return this.hydrateReviewItem(row);
  }

  getReviewItem(id) {
    const row = this.db
      .prepare("SELECT * FROM review_items WHERE id = ?")
      .get(id);
    return this.hydrateReviewItem(row);
  }

  insertReviewItem(item) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO review_items (
          id, created_at, captured_at, updated_at, source, idempotency_key, status,
          raw_text, redacted_text, redaction_findings_json, redaction_map_json,
          privacy_level, blocked_l0, l0_reasons_json, image_rel_path,
          ai_engine, ai_category, ai_summary, ai_confidence, ai_reason, ai_question,
          ai_suggested_rule, ai_payload_json, final_payload_json, reminder_ids_json, expense_id, reviewed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        item.id,
        item.created_at ?? now,
        item.captured_at ?? now,
        now,
        item.source ?? "unknown",
        item.idempotency_key ?? null,
        item.status ?? "pending",
        item.raw_text ?? "",
        item.redacted_text ?? "",
        JSON.stringify(item.redaction_findings ?? {}),
        JSON.stringify(item.redaction_map ?? {}),
        item.privacy_level ?? "L1",
        item.blocked_l0 ? 1 : 0,
        JSON.stringify(item.l0_reasons ?? []),
        item.image_rel_path ?? null,
        item.ai_engine ?? "local_rules",
        item.ai_category ?? "todo",
        item.ai_summary ?? "",
        Number(item.ai_confidence ?? 0),
        item.ai_reason ?? "",
        item.ai_question ?? "",
        item.ai_suggested_rule ?? "",
        JSON.stringify(item.ai_payload ?? {}),
        item.final_payload ? JSON.stringify(item.final_payload) : null,
        JSON.stringify(item.reminder_ids ?? []),
        item.expense_id ?? null,
        item.reviewed_at ?? null,
      );
    return this.getReviewItem(item.id);
  }

  updateReviewItemDecision(id, fields) {
    const now = new Date().toISOString();
    const current = this.getReviewItem(id);
    if (!current) return null;
    this.db
      .prepare(
        `UPDATE review_items SET
          status = ?,
          updated_at = ?,
          final_payload_json = ?,
          reminder_ids_json = ?,
          expense_id = ?,
          reviewed_at = ?
        WHERE id = ?`,
      )
      .run(
        fields.status ?? current.status,
        now,
        fields.final_payload !== undefined
          ? JSON.stringify(fields.final_payload)
          : current.final_payload_json,
        fields.reminder_ids !== undefined
          ? JSON.stringify(fields.reminder_ids)
          : current.reminder_ids_json,
        fields.expense_id !== undefined ? fields.expense_id : current.expense_id,
        fields.reviewed_at !== undefined ? fields.reviewed_at : now,
        id,
      );
    return this.getReviewItem(id);
  }

  updateReviewItemAI(id, fields) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE review_items SET
          updated_at = ?,
          status = ?,
          redacted_text = ?,
          redaction_findings_json = ?,
          redaction_map_json = ?,
          blocked_l0 = ?,
          l0_reasons_json = ?,
          ai_engine = ?,
          ai_category = ?,
          ai_summary = ?,
          ai_confidence = ?,
          ai_reason = ?,
          ai_question = ?,
          ai_suggested_rule = ?,
          ai_payload_json = ?
        WHERE id = ?`,
      )
      .run(
        now,
        fields.status,
        fields.redacted_text,
        JSON.stringify(fields.redaction_findings ?? {}),
        JSON.stringify(fields.redaction_map ?? {}),
        fields.blocked_l0 ? 1 : 0,
        JSON.stringify(fields.l0_reasons ?? []),
        fields.ai_engine,
        fields.ai_category,
        fields.ai_summary ?? "",
        Number(fields.ai_confidence ?? 0),
        fields.ai_reason ?? "",
        fields.ai_question ?? "",
        fields.ai_suggested_rule ?? "",
        JSON.stringify(fields.ai_payload ?? {}),
        id,
      );
    return this.getReviewItem(id);
  }

  reopenReviewItem(id) {
    const current = this.getReviewItem(id);
    if (!current) return null;
    const nextStatus = current.blocked_l0 ? "l0_blocked" : "pending";
    this.db
      .prepare(
        `UPDATE review_items SET status = ?, updated_at = ?, reviewed_at = NULL WHERE id = ?`,
      )
      .run(nextStatus, new Date().toISOString(), id);
    return this.getReviewItem(id);
  }

  clearReviewItemImage(id) {
    this.db
      .prepare("UPDATE review_items SET image_rel_path = NULL WHERE id = ?")
      .run(id);
  }

  listReviewItems({ status = null, limit = 100 } = {}) {
    let rows;
    if (status === "open") {
      rows = this.db
        .prepare(
          `SELECT * FROM review_items
           WHERE status IN ('pending', 'l0_blocked')
           ORDER BY captured_at DESC LIMIT ?`,
        )
        .all(limit);
    } else if (status) {
      rows = this.db
        .prepare(
          `SELECT * FROM review_items
           WHERE status = ?
           ORDER BY updated_at DESC LIMIT ?`,
        )
        .all(status, limit);
    } else {
      rows = this.db
        .prepare(
          `SELECT * FROM review_items
           ORDER BY captured_at DESC LIMIT ?`,
        )
        .all(limit);
    }
    return rows.map((row) => this.hydrateReviewItem(row));
  }

  listOldReviewedImages(cutoffIso) {
    return this.db
      .prepare(
        `SELECT id, image_rel_path FROM review_items
         WHERE image_rel_path IS NOT NULL
           AND status IN ('approved', 'rejected', 'undone')
           AND reviewed_at IS NOT NULL
           AND reviewed_at < ?`,
      )
      .all(cutoffIso);
  }

  // Import historical unresolved legacy captures into review_items once (idempotent).
  importLegacyNeedsClarification() {
    const legacyRows = this.db
      .prepare(
        `SELECT * FROM captures WHERE status = 'needs_clarification' ORDER BY created_at DESC LIMIT 20`,
      )
      .all();
    let imported = 0;
    for (const row of legacyRows) {
      const key = `legacy-capture:${row.id}`;
      if (this.getReviewItemByKey(key)) continue;
      const resp = safeParseJSON(row.response_json, {});
      this.insertReviewItem({
        id: `rev-${row.id}`,
        created_at: row.created_at,
        captured_at: row.created_at,
        source: row.source || "legacy-capture",
        idempotency_key: key,
        status: "pending",
        raw_text: row.raw_text || "",
        redacted_text: row.redacted_text || row.raw_text || "",
        redaction_findings: resp.redaction ?? {},
        redaction_map: {},
        privacy_level: "L1",
        blocked_l0: false,
        l0_reasons: [],
        image_rel_path: null,
        ai_engine: "legacy_rules",
        ai_category: "todo",
        ai_summary: "历史待确认截图（可点「用 DeepSeek 重新整理」）",
        ai_confidence: 0.35,
        ai_reason: "来自早期本地规则网关，未命中显式待办词。",
        ai_question: Array.isArray(resp.questions)
          ? resp.questions.join(" ")
          : "请确认是否需要转为待办、账单或忽略。",
        ai_suggested_rule: "",
        ai_payload: { tasks: [], expense: null },
      });
      imported += 1;
    }
    return imported;
  }

  // ---- Expenses API ----

  insertExpense(expense) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO expenses (
          id, created_at, occurred_at, amount, currency, merchant, category,
          account_label, source, review_item_id, notes,
          direction, platform, external_tx_id, dedup_hash, is_subscription, merged_into_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        expense.id,
        now,
        normalizeUtcIso(expense.occurred_at, now),
        Number(expense.amount),
        expense.currency ?? "CNY",
        expense.merchant ?? "",
        expense.category ?? "其他",
        expense.account_label ?? "",
        expense.source ?? "review",
        expense.review_item_id ?? null,
        expense.notes ?? "",
        expense.direction ?? "expense",
        expense.platform ?? "manual",
        expense.external_tx_id ?? null,
        expense.dedup_hash ?? null,
        expense.is_subscription ? 1 : 0,
        expense.merged_into_id ?? null,
      );
    return this.getExpense(expense.id);
  }

  getExpense(id) {
    const row = this.db.prepare("SELECT * FROM expenses WHERE id = ?").get(id);
    return row ? { ...row, is_subscription: Boolean(row.is_subscription) } : null;
  }

  findExpenseByExternalId(platform, externalTxId) {
    if (!externalTxId) return null;
    return (
      this.db
        .prepare(
          `SELECT * FROM expenses WHERE platform = ? AND external_tx_id = ? AND undone_at IS NULL`,
        )
        .get(platform, externalTxId) ?? null
    );
  }

  findExpenseByDedupHash(dedupHash) {
    if (!dedupHash) return null;
    return (
      this.db
        .prepare(
          `SELECT * FROM expenses WHERE dedup_hash = ? AND undone_at IS NULL`,
        )
        .get(dedupHash) ?? null
    );
  }

  findMatchingExpenseInWindow({ amount, startIso, endIso, direction = "expense" }) {
    return this.db
      .prepare(
        `SELECT * FROM expenses
         WHERE undone_at IS NULL
           AND merged_into_id IS NULL
           AND direction = ?
           AND ABS(amount - ?) <= 0.01
           AND COALESCE(occurred_at, created_at) >= ?
           AND COALESCE(occurred_at, created_at) <= ?
         ORDER BY COALESCE(occurred_at, created_at) ASC`,
      )
      .all(direction, Number(amount), startIso, endIso);
  }

  updateExpense(id, fields) {
    const current = this.getExpense(id);
    if (!current) return null;
    this.db
      .prepare(
        `UPDATE expenses SET
          merchant = ?,
          category = ?,
          notes = ?,
          is_subscription = ?,
          external_tx_id = ?,
          platform = ?,
          merged_into_id = ?
         WHERE id = ?`,
      )
      .run(
        fields.merchant !== undefined ? fields.merchant : current.merchant,
        fields.category !== undefined ? fields.category : current.category,
        fields.notes !== undefined ? fields.notes : current.notes,
        fields.is_subscription !== undefined
          ? fields.is_subscription
            ? 1
            : 0
          : current.is_subscription
            ? 1
            : 0,
        fields.external_tx_id !== undefined
          ? fields.external_tx_id
          : current.external_tx_id,
        fields.platform !== undefined ? fields.platform : current.platform,
        fields.merged_into_id !== undefined
          ? fields.merged_into_id
          : current.merged_into_id,
        id,
      );
    return this.getExpense(id);
  }

  markExpenseUndone(id) {
    this.db
      .prepare("UPDATE expenses SET undone_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
  }

  restoreExpense(id) {
    this.db
      .prepare("UPDATE expenses SET undone_at = NULL WHERE id = ?")
      .run(id);
    return this.getExpense(id);
  }

  listExpenses(limit = 100) {
    return this.db
      .prepare(
        `SELECT * FROM expenses
         WHERE undone_at IS NULL AND merged_into_id IS NULL
         ORDER BY COALESCE(occurred_at, created_at) DESC LIMIT ?`,
      )
      .all(limit)
      .map((r) => ({ ...r, is_subscription: Boolean(r.is_subscription) }));
  }

  listExpensesInRange(startIso, endIso) {
    return this.db
      .prepare(
        `SELECT * FROM expenses
         WHERE undone_at IS NULL
           AND merged_into_id IS NULL
           AND COALESCE(occurred_at, created_at) >= ?
           AND COALESCE(occurred_at, created_at) <= ?
         ORDER BY COALESCE(occurred_at, created_at) DESC`,
      )
      .all(startIso, endIso)
      .map((r) => ({ ...r, is_subscription: Boolean(r.is_subscription) }));
  }

  // ---- Merchant Category Memory & Finance Reports ----

  upsertMerchantRule(pattern, category, isSubscription = false) {
    const cleaned = String(pattern ?? "").trim();
    if (cleaned.length < 2) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO merchant_rules (merchant_pattern, category, is_subscription, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(merchant_pattern) DO UPDATE SET
           category = excluded.category,
           is_subscription = excluded.is_subscription,
           updated_at = excluded.updated_at`,
      )
      .run(cleaned, category, isSubscription ? 1 : 0, now);
    return { merchant_pattern: cleaned, category, is_subscription: Boolean(isSubscription) };
  }

  listMerchantRules() {
    return this.db
      .prepare(`SELECT * FROM merchant_rules ORDER BY LENGTH(merchant_pattern) DESC`)
      .all()
      .map((r) => ({ ...r, is_subscription: Boolean(r.is_subscription) }));
  }

  insertFinanceReport(report) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO finance_reports (
          id, created_at, period_start, period_end, aggregate_json, ai_engine, summary_md, highlights_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        report.id,
        now,
        report.period_start,
        report.period_end,
        JSON.stringify(report.aggregate ?? {}),
        report.ai_engine ?? "local",
        report.summary_md ?? "",
        JSON.stringify(report.highlights ?? []),
      );
    return this.getFinanceReport(report.id);
  }

  getFinanceReport(id) {
    const row = this.db
      .prepare("SELECT * FROM finance_reports WHERE id = ?")
      .get(id);
    if (!row) return null;
    return {
      ...row,
      aggregate: safeParseJSON(row.aggregate_json, {}),
      highlights: safeParseJSON(row.highlights_json, []),
    };
  }

  listFinanceReports(limit = 12) {
    return this.db
      .prepare("SELECT * FROM finance_reports ORDER BY created_at DESC LIMIT ?")
      .all(limit)
      .map((row) => ({
        ...row,
        aggregate: safeParseJSON(row.aggregate_json, {}),
        highlights: safeParseJSON(row.highlights_json, []),
      }));
  }

  // ---- Scripted Watchers API ----

  hydrateWatcher(row) {
    if (!row) return null;
    return {
      ...row,
      enabled: Boolean(row.enabled),
      config: safeParseJSON(row.config_json, {}),
    };
  }

  insertWatcher(w) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO watchers (
          id, created_at, updated_at, name, kind, url, config_json, interval_minutes, enabled
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        w.id,
        now,
        now,
        String(w.name ?? "").trim().slice(0, 120),
        w.kind,
        w.url,
        JSON.stringify(w.config ?? {}),
        Math.max(5, Math.min(1440, Math.round(Number(w.interval_minutes) || 30))),
        w.enabled === false ? 0 : 1,
      );
    return this.getWatcher(w.id);
  }

  getWatcher(id) {
    return this.hydrateWatcher(
      this.db.prepare("SELECT * FROM watchers WHERE id = ?").get(id),
    );
  }

  listWatchers() {
    return this.db
      .prepare("SELECT * FROM watchers ORDER BY created_at DESC")
      .all()
      .map((r) => this.hydrateWatcher(r));
  }

  updateWatcher(id, fields) {
    const cur = this.getWatcher(id);
    if (!cur) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE watchers SET
          updated_at = ?,
          name = ?,
          url = ?,
          config_json = ?,
          interval_minutes = ?,
          enabled = ?,
          last_checked_at = ?,
          last_status = ?,
          last_hash = ?,
          last_value = ?,
          last_triggered_at = ?,
          last_error = ?
         WHERE id = ?`,
      )
      .run(
        now,
        fields.name !== undefined ? String(fields.name).trim().slice(0, 120) : cur.name,
        fields.url !== undefined ? fields.url : cur.url,
        fields.config !== undefined ? JSON.stringify(fields.config) : cur.config_json,
        fields.interval_minutes !== undefined
          ? Math.max(5, Math.min(1440, Math.round(Number(fields.interval_minutes) || cur.interval_minutes)))
          : cur.interval_minutes,
        fields.enabled !== undefined ? (fields.enabled ? 1 : 0) : cur.enabled ? 1 : 0,
        fields.last_checked_at !== undefined ? fields.last_checked_at : cur.last_checked_at,
        fields.last_status !== undefined ? fields.last_status : cur.last_status,
        fields.last_hash !== undefined ? fields.last_hash : cur.last_hash,
        fields.last_value !== undefined ? fields.last_value : cur.last_value,
        fields.last_triggered_at !== undefined ? fields.last_triggered_at : cur.last_triggered_at,
        fields.last_error !== undefined ? fields.last_error : cur.last_error,
        id,
      );
    return this.getWatcher(id);
  }

  deleteWatcher(id) {
    this.db.prepare("DELETE FROM watchers WHERE id = ?").run(id);
  }

  insertWatcherEvent({ watcher_id, watcher_name, summary, detail = "", notified = true }) {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO watcher_events (created_at, watcher_id, watcher_name, summary, detail, notified)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(now, watcher_id, watcher_name, summary, detail, notified ? 1 : 0);
    return Number(res.lastInsertRowid);
  }

  listWatcherEvents(limit = 30) {
    return this.db
      .prepare("SELECT * FROM watcher_events ORDER BY id DESC LIMIT ?")
      .all(limit)
      .map((r) => ({ ...r, notified: Boolean(r.notified) }));
  }

  // ---- Episodic Memory & Rule Suggestions API ----

  insertEpisode(ep) {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO memory_episodes (
          created_at, review_item_id, source, redacted_snippet, keywords_json,
          ai_category, final_category, final_summary, final_payload_json, user_note, was_corrected
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        now,
        ep.review_item_id ?? null,
        ep.source ?? "unknown",
        String(ep.redacted_snippet ?? "").slice(0, 600),
        JSON.stringify(ep.keywords ?? []),
        ep.ai_category ?? null,
        ep.final_category ?? "ignore",
        ep.final_summary ?? "",
        JSON.stringify(ep.final_payload ?? {}),
        ep.user_note ?? "",
        ep.was_corrected ? 1 : 0,
      );
    return Number(res.lastInsertRowid);
  }

  listEpisodes(limit = 100) {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_episodes ORDER BY id DESC LIMIT ?`,
      )
      .all(limit);
    return rows.map((row) => ({
      ...row,
      was_corrected: Boolean(row.was_corrected),
      keywords: safeParseJSON(row.keywords_json, []),
      final_payload: safeParseJSON(row.final_payload_json, {}),
    }));
  }

  insertRuleSuggestion({ rule_text, rationale, episode_ids }) {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO rule_suggestions (created_at, rule_text, rationale, episode_ids_json, status)
         VALUES (?, ?, ?, ?, 'pending')`,
      )
      .run(
        now,
        rule_text,
        rationale ?? "",
        JSON.stringify(episode_ids ?? []),
      );
    return Number(res.lastInsertRowid);
  }

  listRuleSuggestions(status = "pending") {
    const rows = status
      ? this.db
          .prepare(
            `SELECT * FROM rule_suggestions WHERE status = ? ORDER BY id DESC LIMIT 30`,
          )
          .all(status)
      : this.db
          .prepare(`SELECT * FROM rule_suggestions ORDER BY id DESC LIMIT 30`)
          .all();
    return rows.map((row) => ({
      ...row,
      episode_ids: safeParseJSON(row.episode_ids_json, []),
    }));
  }

  decideRuleSuggestion(id, status) {
    this.db
      .prepare(
        `UPDATE rule_suggestions SET status = ?, decided_at = ? WHERE id = ?`,
      )
      .run(status, new Date().toISOString(), id);
  }

  // ---- Tracked Tasks (with estimated_minutes) & Proactive Logs ----

  insertTask(task) {
    const now = new Date().toISOString();
    const est = Math.max(
      5,
      Math.min(1440, Math.round(Number(task.estimated_minutes ?? 30) || 30)),
    );
    this.db
      .prepare(
        `INSERT INTO tasks (
          id, created_at, updated_at, title, due_at, remind_at, estimated_minutes,
          priority, status, reminder_id, review_item_id, source, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        task.id,
        now,
        now,
        String(task.title ?? "").trim().slice(0, 300),
        normalizeUtcIso(task.due_at, null),
        normalizeUtcIso(task.remind_at, null),
        est,
        Number(task.priority ?? 0) || 0,
        task.status ?? "open",
        task.reminder_id ?? null,
        task.review_item_id ?? null,
        task.source ?? "review",
        task.notes ?? "",
      );
    return this.getTask(task.id);
  }

  getTask(id) {
    return this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) ?? null;
  }

  listTasks({ status = "open", limit = 100 } = {}) {
    if (status) {
      return this.db
        .prepare(
          `SELECT * FROM tasks WHERE status = ? ORDER BY COALESCE(due_at, '9999-12-31') ASC, created_at DESC LIMIT ?`,
        )
        .all(status, limit);
    }
    return this.db
      .prepare(
        `SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?`,
      )
      .all(limit);
  }

  updateTask(id, fields) {
    const current = this.getTask(id);
    if (!current) return null;
    const now = new Date().toISOString();
    const nextEst =
      fields.estimated_minutes !== undefined
        ? Math.max(
            5,
            Math.min(
              1440,
              Math.round(Number(fields.estimated_minutes) || current.estimated_minutes),
            ),
          )
        : current.estimated_minutes;
    const nextStatus = fields.status ?? current.status;
    const completedAt =
      nextStatus === "done"
        ? fields.completed_at ?? current.completed_at ?? now
        : nextStatus === "open"
          ? null
          : current.completed_at;
    this.db
      .prepare(
        `UPDATE tasks SET
          updated_at = ?,
          title = ?,
          due_at = ?,
          remind_at = ?,
          estimated_minutes = ?,
          priority = ?,
          status = ?,
          completed_at = ?,
          last_alert_at = ?
        WHERE id = ?`,
      )
      .run(
        now,
        fields.title !== undefined ? String(fields.title).trim().slice(0, 300) : current.title,
        fields.due_at !== undefined ? normalizeUtcIso(fields.due_at, null) : current.due_at,
        fields.remind_at !== undefined ? normalizeUtcIso(fields.remind_at, null) : current.remind_at,
        nextEst,
        fields.priority !== undefined ? Number(fields.priority) || 0 : current.priority,
        nextStatus,
        completedAt,
        fields.last_alert_at !== undefined ? fields.last_alert_at : current.last_alert_at,
        id,
      );
    return this.getTask(id);
  }

  markTasksUndoneByReviewItem(reviewItemId) {
    this.db
      .prepare(
        `UPDATE tasks SET status = 'undone', updated_at = ? WHERE review_item_id = ? AND status = 'open'`,
      )
      .run(new Date().toISOString(), reviewItemId);
  }

  insertProactiveLog({ kind, title, body, channel = "desktop", delivered = true, meta = {} }) {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO proactive_logs (created_at, kind, title, body, channel, delivered, meta_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(now, kind, title, body, channel, delivered ? 1 : 0, JSON.stringify(meta));
    return Number(res.lastInsertRowid);
  }

  listProactiveLogs(limit = 30) {
    const rows = this.db
      .prepare(`SELECT * FROM proactive_logs ORDER BY id DESC LIMIT ?`)
      .all(limit);
    return rows.map((row) => ({
      ...row,
      delivered: Boolean(row.delivered),
      meta: safeParseJSON(row.meta_json, {}),
    }));
  }

  getLatestProactiveLogByKind(kind) {
    const row = this.db
      .prepare(
        `SELECT * FROM proactive_logs WHERE kind = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(kind);
    if (!row) return null;
    return {
      ...row,
      delivered: Boolean(row.delivered),
      meta: safeParseJSON(row.meta_json, {}),
    };
  }

  // ---- Tracked Calendar Events API ----

  insertCalendarEvent(ev) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO calendar_events (
          id, created_at, title, start_at, end_at, all_day, location,
          calendar_name, event_id, review_item_id, source, notes, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ev.id,
        now,
        String(ev.title ?? "").trim().slice(0, 300),
        normalizeUtcIso(ev.start_at, now),
        normalizeUtcIso(ev.end_at, now),
        ev.all_day ? 1 : 0,
        ev.location ?? "",
        ev.calendar_name ?? "",
        ev.event_id ?? null,
        ev.review_item_id ?? null,
        ev.source ?? "review",
        ev.notes ?? "",
        ev.status ?? "active",
      );
    return this.getCalendarEvent(ev.id);
  }

  getCalendarEvent(id) {
    const row = this.db
      .prepare("SELECT * FROM calendar_events WHERE id = ?")
      .get(id);
    return row ? { ...row, all_day: Boolean(row.all_day) } : null;
  }

  listCalendarEventsByReviewItem(reviewItemId) {
    return this.db
      .prepare(
        `SELECT * FROM calendar_events WHERE review_item_id = ? AND status = 'active'`,
      )
      .all(reviewItemId)
      .map((row) => ({ ...row, all_day: Boolean(row.all_day) }));
  }

  listActiveCalendarEventsInRange(startIso, endIso) {
    return this.db
      .prepare(
        `SELECT * FROM calendar_events
         WHERE status = 'active' AND end_at >= ? AND start_at <= ?
         ORDER BY start_at ASC`,
      )
      .all(startIso, endIso)
      .map((row) => ({ ...row, all_day: Boolean(row.all_day) }));
  }

  markCalendarEventUndone(id) {
    this.db
      .prepare("UPDATE calendar_events SET status = 'undone' WHERE id = ?")
      .run(id);
  }

  // ---- WeChat Direct Actions & Finance Aggregation ----

  insertWechatAction({ id, action_type, target_id, external_id = null, summary, marker = null }) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO wechat_actions (id, created_at, action_type, target_id, external_id, summary, marker)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, now, action_type, target_id, external_id, summary, marker);
    return this.db.prepare("SELECT * FROM wechat_actions WHERE id = ?").get(id);
  }

  getLatestActiveWechatAction(actionId = null) {
    if (actionId) {
      return (
        this.db
          .prepare(
            `SELECT * FROM wechat_actions WHERE id = ? AND undone_at IS NULL`,
          )
          .get(actionId) ?? null
      );
    }
    return (
      this.db
        .prepare(
          `SELECT * FROM wechat_actions WHERE undone_at IS NULL ORDER BY created_at DESC LIMIT 1`,
        )
        .get() ?? null
    );
  }

  markWechatActionUndone(id) {
    this.db
      .prepare("UPDATE wechat_actions SET undone_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
  }

  getFinanceSummary(days = 7) {
    const clampedDays = Math.max(1, Math.min(90, Math.round(Number(days) || 7)));
    const cutoff = new Date(
      Date.now() - clampedDays * 24 * 60 * 60 * 1000,
    ).toISOString();
    const rows = this.db
      .prepare(
        `SELECT id, occurred_at, amount, currency, merchant, category, notes, direction, is_subscription
         FROM expenses
         WHERE undone_at IS NULL AND merged_into_id IS NULL AND direction = 'expense'
           AND COALESCE(occurred_at, created_at) >= ?
         ORDER BY COALESCE(occurred_at, created_at) DESC`,
      )
      .all(cutoff);
    let totalAmount = 0;
    const byCategory = {};
    for (const r of rows) {
      const amt = Number(r.amount) || 0;
      totalAmount += amt;
      const cat = r.category || "其他";
      byCategory[cat] = Math.round(((byCategory[cat] ?? 0) + amt) * 100) / 100;
    }
    return {
      days: clampedDays,
      count: rows.length,
      total_amount: Math.round(totalAmount * 100) / 100,
      currency: "CNY",
      by_category: byCategory,
      recent: rows.slice(0, 10).map((r) => ({
        occurred_at: r.occurred_at,
        amount: r.amount,
        merchant: r.merchant || "",
        category: r.category || "其他",
        notes: r.notes || "",
      })),
    };
  }

  stats() {
    const captures = this.db
      .prepare("SELECT COUNT(*) AS count FROM captures")
      .get().count;
    const activeReminders = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM created_reminders WHERE undone_at IS NULL",
      )
      .get().count;
    const auditEvents = this.db
      .prepare("SELECT COUNT(*) AS count FROM audit_events")
      .get().count;
    const reviewPending = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM review_items WHERE status = 'pending'",
      )
      .get().count;
    const reviewBlockedL0 = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM review_items WHERE status = 'l0_blocked'",
      )
      .get().count;
    const reviewApproved = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM review_items WHERE status = 'approved'",
      )
      .get().count;
    const expensesCount = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM expenses WHERE undone_at IS NULL AND merged_into_id IS NULL",
      )
      .get().count;
    const episodesCount = this.db
      .prepare("SELECT COUNT(*) AS count FROM memory_episodes")
      .get().count;
    const pendingSuggestions = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM rule_suggestions WHERE status = 'pending'",
      )
      .get().count;
    const openTasks = this.db
      .prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'open'")
      .get().count;
    return {
      captures,
      activeReminders,
      auditEvents,
      reviewPending,
      reviewBlockedL0,
      reviewApproved,
      expensesCount,
      episodesCount,
      pendingSuggestions,
      openTasks,
    };
  }
}
