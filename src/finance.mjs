import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { TextDecoder } from "node:util";

const CATEGORY_RULES = [
  {
    category: "订阅",
    subscription: true,
    pattern:
      /iCloud|Apple\.com\/bill|App Store|腾讯视频|爱奇艺|优酷|芒果TV|哔哩哔哩大会员|B站大会员|QQ音乐|网易云音乐|Spotify|ChatGPT|OpenAI|Claude|DeepSeek|WPS|百度网盘|夸克网盘|京东PLUS|88VIP|美团神会员|饿了么超级吃货卡|知乎盐选|得到会员|自动续费|连续包月/i,
  },
  {
    category: "餐饮",
    pattern:
      /麦当劳|肯德基|星巴克|瑞幸|喜茶|霸王茶姬|蜜雪冰城|奈雪|库迪|茶百道|美团外卖|饿了么|盒马|叮咚买菜|美团买菜|朴朴|海底捞|食堂|餐厅|饭店|面馆|火锅|烧烤|奶茶|咖啡|烘焙|面包|蛋糕|小吃|快餐|肯德基|萨莉亚|必胜客/i,
  },
  {
    category: "交通",
    pattern:
      /滴滴|高德打车|曹操出行|T3出行|哈啰|美团单车|青桔|地铁|公交|一卡通|12306|铁路|中国国航|东方航空|南方航空|携程机票|加油|中石化|中石油|高速|ETC|停车/i,
  },
  {
    category: "购物",
    pattern:
      /淘宝|天猫|京东|拼多多|唯品会|得物|小红书|抖音电商|苏宁|小米有品|优衣库|ZARA|无印良品|名创优品|超市|便利店|罗森|全家|7-11|沃尔玛|山姆|屈臣氏/i,
  },
  {
    category: "居住",
    pattern:
      /房租|自如|链家|物业|水费|电费|燃气|话费|中国移动|中国联通|中国电信|宽带|暖气/i,
  },
  {
    category: "学习",
    pattern:
      /书店|当当|京东图书|多抓鱼|考试|报名费|学费|培训|课程|文具|打印|复印|极客时间|得到/i,
  },
  {
    category: "娱乐",
    pattern:
      /猫眼|淘票票|电影|影城|大麦|演出|演唱会|Steam|PlayStation|Nintendo|任天堂|腾讯游戏|网易游戏|KTV|密室|剧本杀|网吧|桌游/i,
  },
  {
    category: "医疗",
    pattern:
      /医院|诊所|药房|药店|大药房|体检|牙科|口腔|医保|挂号|叮当快药/i,
  },
];

const IGNORE_TRANSFER_RE =
  /零钱通|余额宝|理财通|基金申购|基金赎回|信用卡还款|花呗还款|白条还款|本人账户|提现|充值|转账给自己|零钱提现|亲属卡还款/i;

const REFUND_STATUS_RE = /全额退款|已退款|退款成功|交易关闭|已冲正/i;
const BANK_THIRD_PARTY_RE = /财付通|微信支付|支付宝|网联|银联在线/i;

function decodeTextBuffer(buf) {
  // Try strict UTF-8 first (with optional BOM); fallback to GB18030 for Alipay GBK CSVs
  try {
    const utf8 = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return utf8.replace(/^\uFEFF/, "");
  } catch {
    try {
      return new TextDecoder("gb18030").decode(buf);
    } catch {
      return buf.toString("utf8");
    }
  }
}

export function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function readXlsxRowsViaPython(filePath) {
  const pyCode = `
import json, re, sys, zipfile, xml.etree.ElementTree as ET
def col_to_idx(ref):
    m = re.match(r'^([A-Z]+)', ref or '')
    if not m:
        return None
    idx = 0
    for ch in m.group(1):
        idx = idx * 26 + (ord(ch) - ord('A') + 1)
    return idx - 1

path = sys.argv[1]
with zipfile.ZipFile(path, 'r') as z:
    shared = []
    if 'xl/sharedStrings.xml' in z.namelist():
        root = ET.fromstring(z.read('xl/sharedStrings.xml'))
        for si in root.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}si'):
            parts = [t.text or '' for t in si.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t')]
            shared.append(''.join(parts))
    sheet_name = None
    for n in z.namelist():
        if n.startswith('xl/worksheets/sheet') and n.endswith('.xml'):
            sheet_name = n
            break
    if not sheet_name:
        print('[]')
        sys.exit(0)
    sroot = ET.fromstring(z.read(sheet_name))
    ns = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
    rows = []
    for r in sroot.iter(ns + 'row'):
        vals = []
        for c in r.iter(ns + 'c'):
            col_idx = col_to_idx(c.attrib.get('r', ''))
            if col_idx is not None:
                while len(vals) < col_idx:
                    vals.append('')
            t = c.attrib.get('t')
            v = c.find(ns + 'v')
            is_el = c.find(ns + 'is')
            text = ''
            if t == 's' and v is not None and v.text is not None:
                idx = int(v.text)
                text = shared[idx] if 0 <= idx < len(shared) else ''
            elif t == 'inlineStr' and is_el is not None:
                text = ''.join(x.text or '' for x in is_el.iter(ns + 't'))
            elif v is not None and v.text is not None:
                text = v.text
            if col_idx is not None and col_idx < len(vals):
                vals[col_idx] = text.strip()
            else:
                vals.append(text.strip())
        if any(vals):
            rows.append(vals)
    print(json.dumps(rows, ensure_ascii=False))
`;
  const res = spawnSync("python3", ["-c", pyCode, filePath], {
    encoding: "utf8",
    maxBuffer: 25 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(`解析 XLSX 失败：${res.stderr || res.stdout}`);
  }
  return JSON.parse(res.stdout || "[]");
}

function parseAmount(raw) {
  const cleaned = String(raw ?? "")
    .replace(/[¥￥,\s元]/g, "")
    .trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.abs(Math.round(num * 100) / 100) : 0;
}

function parseDateTime(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  // Normalize YYYY/MM/DD or YYYY-MM-DD HH:mm:ss to Asia/Shanghai ISO
  const m = s.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/,
  );
  if (m) {
    const pad = (v) => String(v ?? 0).padStart(2, "0");
    const iso = `${m[1]}-${pad(m[2])}-${pad(m[3])}T${pad(m[4] ?? 12)}:${pad(m[5] ?? 0)}:${pad(m[6] ?? 0)}+08:00`;
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  const fallback = new Date(s);
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

export function classifyMerchant(merchant, goods = "", platformCat = "", customRules = []) {
  const combined = `${merchant} ${goods} ${platformCat}`.trim();
  // 1. User's learned merchant rules win first
  for (const rule of customRules) {
    if (combined.toLowerCase().includes(rule.merchant_pattern.toLowerCase())) {
      return {
        category: rule.category,
        is_subscription: Boolean(rule.is_subscription),
      };
    }
  }
  // 2. Built-in Chinese merchant & subscription rules
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(combined)) {
      return {
        category: rule.category,
        is_subscription: Boolean(rule.subscription),
      };
    }
  }
  // 3. Map Alipay/WeChat native category hints
  if (/餐饮|美食/.test(platformCat)) return { category: "餐饮", is_subscription: false };
  if (/交通|出行/.test(platformCat)) return { category: "交通", is_subscription: false };
  if (/日用|百货|服饰|数码|购物/.test(platformCat)) return { category: "购物", is_subscription: false };
  if (/住房|缴费|通讯/.test(platformCat)) return { category: "居住", is_subscription: false };
  if (/教育|学习|文化/.test(platformCat)) return { category: "学习", is_subscription: false };
  if (/医疗|健康/.test(platformCat)) return { category: "医疗", is_subscription: false };
  if (/娱乐|运动|休闲/.test(platformCat)) return { category: "娱乐", is_subscription: false };
  return { category: "其他", is_subscription: false };
}

export function parseOfficialBillRows(rows, filename = "") {
  // Detect header row for WeChat Pay, Alipay, or generic bank CSV
  let headerIdx = -1;
  let platform = "bank";

  for (let i = 0; i < Math.min(rows.length, 45); i += 1) {
    const joined = rows[i].join("|");
    if (joined.includes("交易时间") && joined.includes("交易对方") && joined.includes("交易单号")) {
      headerIdx = i;
      platform = "wechat_pay";
      break;
    }
    if (
      joined.includes("交易时间") &&
      joined.includes("交易对方") &&
      (joined.includes("交易订单号") || joined.includes("商品说明"))
    ) {
      headerIdx = i;
      platform = "alipay";
      break;
    }
    if (
      (joined.includes("交易日期") || joined.includes("记账日期") || joined.includes("日期")) &&
      (joined.includes("金额") || joined.includes("支出") || joined.includes("交易金额") || joined.includes("发生额"))
    ) {
      headerIdx = i;
      platform = "bank";
      break;
    }
  }

  if (headerIdx === -1) {
    throw new Error(
      `未能识别账单表头（${path.basename(filename)}）。目前支持支付宝、微信支付及常见银行卡导出的 CSV / XLSX。`,
    );
  }

  const headers = rows[headerIdx].map((h) => h.replace(/\s+/g, ""));
  const col = (...names) =>
    headers.findIndex((h) => names.some((n) => h.includes(n)));
  const colMatch = (includes, excludes = []) =>
    headers.findIndex(
      (h) =>
        includes.some((n) => h.includes(n)) &&
        !excludes.some((ex) => h.includes(ex)),
    );

  const idxTime = col("交易时间", "交易日期", "记账日期", "日期");
  const idxMerchant = col("交易对方", "商户名称", "对方户名", "摘要", "交易描述");
  const idxGoods = col("商品说明", "商品", "交易类型", "附言", "备注");
  const idxPlatformCat = col("交易分类", "交易类型", "类别");
  const idxDir = col("收/支", "收支", "借贷标志");
  const idxExpenseAmt = colMatch(
    ["支出金额", "借方发生额", "流出金额", "支出"],
    ["收/支", "收支", "收/付"],
  );
  const idxIncomeAmt = colMatch(
    ["收入金额", "贷方发生额", "流入金额", "收入"],
    ["收/支", "收支", "收/付"],
  );
  const hasSplitAmounts =
    idxExpenseAmt >= 0 && idxIncomeAmt >= 0 && idxExpenseAmt !== idxIncomeAmt;
  const idxAmount = colMatch(
    ["交易金额", "发生额", "金额"],
    ["余额", "收入金额", "支出金额"],
  );
  const idxStatus = col("交易状态", "当前状态", "状态");
  const idxTxId = col("交易订单号", "交易单号", "订单号", "流水号");
  const idxPayMethod = col("支付方式", "收/付款方式", "卡号");

  const records = [];
  for (let r = headerIdx + 1; r < rows.length; r += 1) {
    const cells = rows[r];
    if (!cells || cells.length < 3) continue;
    const rawTime = idxTime >= 0 ? cells[idxTime] : "";
    const occurredAt = parseDateTime(rawTime);
    if (!occurredAt) continue;

    const dirRaw = idxDir >= 0 ? cells[idxDir] : "";
    let amount = 0;
    let direction = "expense";

    if (hasSplitAmounts) {
      const expAmt = parseAmount(cells[idxExpenseAmt]);
      const incAmt = parseAmount(cells[idxIncomeAmt]);
      if (expAmt > 0) {
        amount = expAmt;
        direction = "expense";
      } else if (incAmt > 0) {
        amount = incAmt;
        direction = "income";
      } else {
        continue;
      }
    } else {
      const amtCol = idxAmount >= 0 ? idxAmount : idxExpenseAmt >= 0 ? idxExpenseAmt : idxIncomeAmt;
      const rawAmount = amtCol >= 0 ? String(cells[amtCol] ?? "").trim() : "";
      amount = parseAmount(rawAmount);
      if (amount <= 0) continue;

      if (/收入|转入|贷|\+/.test(dirRaw)) {
        direction = "income";
      } else if (/不计收支|中性交易|\//.test(dirRaw)) {
        direction = "neutral";
      } else if (dirRaw === "") {
        const cleanedNum = rawAmount.replace(/[¥￥,\s元]/g, "");
        if (cleanedNum.startsWith("+") || (amtCol === idxIncomeAmt && idxAmount < 0)) {
          direction = "income";
        } else if (cleanedNum.startsWith("-")) {
          direction = "expense";
        }
      }
    }

    const statusRaw = idxStatus >= 0 ? cells[idxStatus] : "";
    const merchant = (idxMerchant >= 0 ? cells[idxMerchant] : "").replace(/^\/$/, "").trim();
    const goods = (idxGoods >= 0 ? cells[idxGoods] : "").replace(/^\/$/, "").trim();
    const platformCat = idxPlatformCat >= 0 ? cells[idxPlatformCat] : "";
    const txId = (idxTxId >= 0 ? cells[idxTxId] : "").replace(/^[\t'"]+/, "").trim();
    const accountLabel = idxPayMethod >= 0 ? cells[idxPayMethod] : "";

    records.push({
      platform,
      occurred_at: occurredAt,
      amount,
      direction,
      merchant: merchant || goods || "未知商户",
      goods,
      platform_category: platformCat,
      status: statusRaw,
      external_tx_id: txId || null,
      account_label: accountLabel,
    });
  }

  return { platform, records };
}

export class FinanceService {
  constructor({ getConfig, db, deepseek, onLog = console.log }) {
    this.getConfig = getConfig;
    this.db = db;
    this.deepseek = deepseek;
    this.onLog = onLog;
    this.timer = null;
  }

  ensureBillsInboxDir() {
    const dir = this.getConfig().finance.billsInboxDir;
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  startWatcher() {
    try {
      this.ensureBillsInboxDir();
    } catch (err) {
      this.onLog(`[finance] 初始化 BillsInbox 失败：${err.message}`);
      return;
    }
    this.scanBillsInbox().catch(() => {});
    this.timer = setInterval(() => {
      this.scanBillsInbox().catch(() => {});
    }, 30 * 1000);
  }

  stopWatcher() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  importBillFile(filePath, originalName = path.basename(filePath)) {
    const ext = path.extname(originalName || filePath).toLowerCase();
    let rows;
    if (ext === ".xlsx") {
      rows = readXlsxRowsViaPython(filePath);
    } else {
      const buf = fs.readFileSync(filePath);
      const text = decodeTextBuffer(buf);
      rows = parseCsvRows(text);
    }
    return this.reconcileAndImportRows(rows, originalName);
  }

  importBillBuffer(buffer, filename = "bill.csv") {
    const ext = path.extname(filename).toLowerCase();
    if (ext === ".xlsx") {
      const tmpPath = path.join(
        this.getConfig().dataDir,
        `tmp-bill-${Date.now()}.xlsx`,
      );
      fs.writeFileSync(tmpPath, buffer, { mode: 0o600 });
      try {
        return this.importBillFile(tmpPath, filename);
      } finally {
        if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath);
      }
    }
    const text = decodeTextBuffer(buffer);
    const rows = parseCsvRows(text);
    return this.reconcileAndImportRows(rows, filename);
  }

  reconcileAndImportRows(rows, filename = "bill.csv") {
    const { platform, records } = parseOfficialBillRows(rows, filename);
    const customRules = this.db.listMerchantRules();

    const summary = {
      filename,
      platform,
      total_rows: records.length,
      imported: 0,
      merged_duplicates: 0,
      skipped_existing: 0,
      filtered_refund_or_transfer: 0,
    };

    const runImport = () => {
      for (const rec of records) {
      const combinedText = `${rec.merchant} ${rec.goods} ${rec.status}`;

      // 1. Filter refunds, closed orders, neutral/internal transfers
      if (
        rec.direction === "neutral" ||
        REFUND_STATUS_RE.test(rec.status) ||
        IGNORE_TRANSFER_RE.test(combinedText)
      ) {
        summary.filtered_refund_or_transfer += 1;
        continue;
      }

      // 2. Exact external_tx_id idempotency
      if (
        rec.external_tx_id &&
        this.db.findExpenseByExternalId(platform, rec.external_tx_id)
      ) {
        summary.skipped_existing += 1;
        continue;
      }

      const dedupHash = crypto
        .createHash("sha256")
        .update(
          `${platform}|${rec.occurred_at.slice(0, 16)}|${rec.amount.toFixed(2)}|${rec.merchant}|${rec.direction}`,
        )
        .digest("hex")
        .slice(0, 24);

      if (this.db.findExpenseByDedupHash(dedupHash)) {
        summary.skipped_existing += 1;
        continue;
      }

      // 3. Cross-platform reconciliation (manual quick-log vs official bill, or bank card vs Alipay/WeChat)
      const occMs = new Date(rec.occurred_at).getTime();
      const windowMinutes = platform === "bank" ? 15 : 30;
      const matches = this.db.findMatchingExpenseInWindow({
        amount: rec.amount,
        startIso: new Date(occMs - windowMinutes * 60000).toISOString(),
        endIso: new Date(occMs + windowMinutes * 60000).toISOString(),
        direction: rec.direction,
      });

      const manualMatch = matches.find(
        (m) => m.platform === "manual" || m.source === "wechat-direct" || m.source === "review",
      );
      if (manualMatch && platform !== "bank") {
        // Enrich the manual record with official merchant & tx_id instead of double counting
        const classified = classifyMerchant(
          rec.merchant,
          rec.goods,
          rec.platform_category,
          customRules,
        );
        this.db.updateExpense(manualMatch.id, {
          merchant: rec.merchant || manualMatch.merchant,
          platform,
          external_tx_id: rec.external_tx_id,
          is_subscription: classified.is_subscription || manualMatch.is_subscription,
          notes: `${manualMatch.notes ? `${manualMatch.notes} · ` : ""}已与${platform}官方账单核对合并`,
        });
        summary.merged_duplicates += 1;
        continue;
      }

      const thirdPartyMatch = matches.find(
        (m) => m.platform === "alipay" || m.platform === "wechat_pay",
      );
      if (platform === "bank" && thirdPartyMatch && BANK_THIRD_PARTY_RE.test(combinedText)) {
        summary.merged_duplicates += 1;
        continue;
      }

      // Also avoid adding bank-side duplicate if bank was imported first and now Alipay/WeChat arrives
      const bankMatch = matches.find(
        (m) =>
          m.platform === "bank" &&
          BANK_THIRD_PARTY_RE.test(`${m.merchant} ${m.notes}`),
      );
      if (bankMatch && (platform === "alipay" || platform === "wechat_pay")) {
        const classified = classifyMerchant(
          rec.merchant,
          rec.goods,
          rec.platform_category,
          customRules,
        );
        this.db.updateExpense(bankMatch.id, {
          merchant: rec.merchant,
          category: classified.category,
          platform,
          external_tx_id: rec.external_tx_id,
          is_subscription: classified.is_subscription,
          notes: `已合并银行卡重复扣款 · ${rec.goods || ""}`.trim(),
        });
        summary.merged_duplicates += 1;
        continue;
      }

      const classified = classifyMerchant(
        rec.merchant,
        rec.goods,
        rec.platform_category,
        customRules,
      );

      // Mask raw card digits from account_label before saving
      const safeAccount = String(rec.account_label ?? "").replace(/\d{12,19}/g, "[卡号]");

      this.db.insertExpense({
        id: crypto.randomUUID(),
        occurred_at: rec.occurred_at,
        amount: rec.amount,
        currency: "CNY",
        merchant: rec.merchant,
        category: classified.category,
        account_label: safeAccount,
        source: `bill-import:${platform}`,
        notes: rec.goods ? rec.goods.slice(0, 120) : "",
        direction: rec.direction,
        platform,
        external_tx_id: rec.external_tx_id,
        dedup_hash: dedupHash,
        is_subscription: classified.is_subscription,
      });
      summary.imported += 1;
    }

      this.db.audit("finance.bill_imported", null, summary);
    };

    if (typeof this.db.transaction === "function") {
      this.db.transaction(runImport);
    } else {
      runImport();
    }
    return summary;
  }

  async scanBillsInbox() {
    const dir = this.ensureBillsInboxDir();
    const entries = fs
      .readdirSync(dir)
      .filter(
        (n) =>
          !n.startsWith(".") &&
          !n.endsWith(".icloud") &&
          /\.(csv|xlsx)$/i.test(n),
      );
    const results = [];
    for (const name of entries) {
      const full = path.join(dir, name);
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (!stat.isFile() || stat.size === 0 || Date.now() - stat.mtimeMs < 1500) {
        continue;
      }
      try {
        const res = this.importBillFile(full, name);
        results.push(res);
        // Move processed bill out to avoid re-scanning
        const doneDir = path.join(dir, ".imported");
        fs.mkdirSync(doneDir, { recursive: true });
        fs.renameSync(full, path.join(doneDir, `${Date.now()}-${name}`));
        this.onLog(
          `[finance] 自动导入账单 ${name}：新增 ${res.imported} 笔，合并重复 ${res.merged_duplicates} 笔`,
        );
      } catch (err) {
        this.onLog(`[finance] 导入账单 ${name} 失败：${err.message}`);
        this.db.audit("finance.bill_import_failed", null, {
          filename: name,
          error: err.message,
        });
        try {
          const failDir = path.join(dir, ".failed");
          fs.mkdirSync(failDir, { recursive: true });
          fs.renameSync(full, path.join(failDir, `${Date.now()}-${name}`));
        } catch {
          // ignore quarantine move failure
        }
      }
    }
    return results;
  }

  detectSubscriptions(now = new Date()) {
    const cutoff = new Date(now.getTime() - 95 * 24 * 60 * 60 * 1000).toISOString();
    const rows = this.db.listExpensesInRange(cutoff, now.toISOString());
    const expensesOnly = rows.filter((r) => r.direction === "expense");

    const byMerchant = new Map();
    for (const r of expensesOnly) {
      const key = (r.merchant || r.category || "未知").trim();
      if (!byMerchant.has(key)) byMerchant.set(key, []);
      byMerchant.get(key).push(r);
    }

    const alerts = [];
    for (const [merchant, list] of byMerchant.entries()) {
      const sorted = [...list].sort((a, b) =>
        String(a.occurred_at).localeCompare(String(b.occurred_at)),
      );
      const latest = sorted[sorted.length - 1];
      const taggedSub = sorted.some((x) => x.is_subscription || x.category === "订阅");

      // Also detect recurring monthly charges (same amount 2+ times, ~25-35 days apart)
      let recurringMonthly = false;
      if (sorted.length >= 2) {
        const prev = sorted[sorted.length - 2];
        const gapDays =
          (new Date(latest.occurred_at).getTime() -
            new Date(prev.occurred_at).getTime()) /
          (24 * 60 * 60 * 1000);
        if (
          gapDays >= 25 &&
          gapDays <= 35 &&
          Math.abs(latest.amount - prev.amount) <= 2
        ) {
          recurringMonthly = true;
        }
      }

      if (taggedSub || recurringMonthly) {
        const lastDate = new Date(latest.occurred_at);
        const nextExpected = new Date(lastDate.getTime() + 30 * 24 * 60 * 60 * 1000);
        const daysUntil = Math.ceil(
          (nextExpected.getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
        );
        alerts.push({
          merchant,
          amount: latest.amount,
          last_charged_at: latest.occurred_at,
          next_expected_at: nextExpected.toISOString(),
          days_until_renewal: daysUntil,
          upcoming_soon: daysUntil >= -2 && daysUntil <= 7,
          reason: recurringMonthly ? "检测到按月循环扣费" : "命中订阅服务关键词",
        });
      }
    }

    alerts.sort((a, b) => a.days_until_renewal - b.days_until_renewal);
    return alerts;
  }

  computeWeeklyAggregate(now = new Date()) {
    const endIso = now.toISOString();
    const startCur = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const startPrev = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
    const startMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);

    const curRows = this.db.listExpensesInRange(startCur.toISOString(), endIso);
    const prevRows = this.db.listExpensesInRange(
      startPrev.toISOString(),
      startCur.toISOString(),
    );
    const monthRows = this.db.listExpensesInRange(startMonth.toISOString(), endIso);

    const sumByDir = (rows, dir) =>
      Math.round(
        rows
          .filter((r) => (r.direction || "expense") === dir)
          .reduce((acc, r) => acc + (Number(r.amount) || 0), 0) * 100,
      ) / 100;

    const curExpenses = curRows.filter((r) => (r.direction || "expense") === "expense");
    const prevExpenses = prevRows.filter((r) => (r.direction || "expense") === "expense");

    const weekSpend = sumByDir(curRows, "expense");
    const weekIncome = sumByDir(curRows, "income");
    const prevWeekSpend = sumByDir(prevRows, "expense");
    const monthSpend = sumByDir(monthRows, "expense");
    const wowPct =
      prevWeekSpend > 0
        ? Math.round(((weekSpend - prevWeekSpend) / prevWeekSpend) * 1000) / 10
        : null;

    const catMap = {};
    const prevCatMap = {};
    for (const r of curExpenses) {
      const c = r.category || "其他";
      catMap[c] = Math.round(((catMap[c] ?? 0) + Number(r.amount)) * 100) / 100;
    }
    for (const r of prevExpenses) {
      const c = r.category || "其他";
      prevCatMap[c] = Math.round(((prevCatMap[c] ?? 0) + Number(r.amount)) * 100) / 100;
    }

    const categories = Object.entries(catMap)
      .map(([category, amount]) => ({
        category,
        amount,
        share_pct: weekSpend > 0 ? Math.round((amount / weekSpend) * 1000) / 10 : 0,
        prev_amount: prevCatMap[category] ?? 0,
      }))
      .sort((a, b) => b.amount - a.amount);

    const topExpenses = [...curExpenses]
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5)
      .map((r) => ({
        date: String(r.occurred_at || r.created_at).slice(0, 10),
        category: r.category || "其他",
        merchant: String(r.merchant || "").slice(0, 24),
        amount: r.amount,
      }));

    const subscriptions = this.detectSubscriptions(now);

    return {
      period_start: startCur.toISOString(),
      period_end: endIso,
      week_spend: weekSpend,
      week_income: weekIncome,
      prev_week_spend: prevWeekSpend,
      wow_change_pct: wowPct,
      daily_average: Math.round((weekSpend / 7) * 100) / 100,
      transaction_count: curExpenses.length,
      month_spend: monthSpend,
      monthly_budget: this.getConfig().finance.monthlyBudget || 0,
      categories,
      top_expenses: topExpenses,
      subscriptions,
      upcoming_renewals: subscriptions.filter((s) => s.upcoming_soon),
    };
  }

  async generateWeeklyReport(now = new Date()) {
    // Privacy rule: Aggregation-before-LLM — ONLY aggregated anonymized stats go to DeepSeek Flash.
    const aggregate = this.computeWeeklyAggregate(now);
    let summaryMd = "";
    let highlights = [];
    let engine = "local_template";

    if (this.deepseek?.isReady?.() && aggregate.transaction_count > 0) {
      try {
        const res = await this.deepseek.chatJSON(
          [
            {
              role: "system",
              content: `你是用户的私人财务分析顾问。你会收到用户本机聚合好的本周消费统计数据（已完全脱敏，不含卡号和完整流水）。
请用干练、实用、不讲废话的简体中文输出严格 JSON：
{
  "headline": "25字以内一句话点明本周消费核心态势",
  "highlights": ["3条最值得注意的发现，每条不超过40字（如最大支出项、环比波动、订阅续费预警）"],
  "advice": ["2到3条下周具体可执行的控预算或省钱建议，每条不超过45字"],
  "summary_md": "180~280字的Markdown格式周报正文，适合手机微信阅读"
}`,
            },
            {
              role: "user",
              content: JSON.stringify(aggregate),
            },
          ],
          { maxTokens: 700 },
        );
        summaryMd = String(res.parsed?.summary_md ?? "").trim();
        highlights = [
          ...(Array.isArray(res.parsed?.highlights) ? res.parsed.highlights : []),
          ...(Array.isArray(res.parsed?.advice) ? res.parsed.advice : []),
        ];
        engine = `deepseek:${res.model}`;
      } catch {
        // fallback cleanly to local report
      }
    }

    if (!summaryMd) {
      const topCat = aggregate.categories[0];
      const wowText =
        aggregate.wow_change_pct !== null
          ? `较上周 ${aggregate.wow_change_pct >= 0 ? "+" : ""}${aggregate.wow_change_pct}%`
          : "暂无上周对比基准";
      const lines = [
        `### 本周消费概览（近 7 天）`,
        `- **总支出**：¥${aggregate.week_spend.toFixed(2)}（共 ${aggregate.transaction_count} 笔，日均 ¥${aggregate.daily_average.toFixed(2)}，${wowText}）`,
        `- **本月累计**：¥${aggregate.month_spend.toFixed(2)}`,
      ];
      if (topCat) {
        lines.push(
          `- **最大支出分类**：${topCat.category} ¥${topCat.amount.toFixed(2)}（占比 ${topCat.share_pct}%）`,
        );
      }
      if (aggregate.upcoming_renewals.length > 0) {
        lines.push(
          `- **即将自动续费预警**：${aggregate.upcoming_renewals.map((s) => `${s.merchant} ¥${s.amount}（约${s.days_until_renewal}天后）`).join("、")}`,
        );
      }
      summaryMd = lines.join("\n");
      highlights = topCat
        ? [`最大支出项为「${topCat.category}」（占 ${topCat.share_pct}%）`]
        : ["本周暂无支出记录，导入支付宝/微信账单或在微信随手记账即可生成分析。"];
    }

    const saved = this.db.insertFinanceReport({
      id: crypto.randomUUID(),
      period_start: aggregate.period_start,
      period_end: aggregate.period_end,
      aggregate,
      ai_engine: engine,
      summary_md: summaryMd,
      highlights,
    });
    this.db.audit("finance.weekly_report_generated", saved.id, {
      engine,
      week_spend: aggregate.week_spend,
      count: aggregate.transaction_count,
    });
    return saved;
  }
}
