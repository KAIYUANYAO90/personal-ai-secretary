import fs from "node:fs";
import path from "node:path";

const DEFAULT_ENTITIES_MD = `# 个人实体字典（Entities）

> 你可以直接在这里或「透明记忆库」页面编辑。发给 DeepSeek Flash 整理截图时会自动带上，且走 Context Caching 省钱。
> 注意：不要把真实身份证号、完整银行卡号或完整门牌号写在这里（高敏词请放「隐私保险箱」）。

## 群聊与频道
- （示例）高数课程通知群：只提取作业、测验、调课通知，忽略日常水群

## 人物与角色
- （示例）张老师：课程助教，她发的截止时间优先级高

## 常用商户与账单分类映射
- （示例）瑞幸 / 星巴克 / 喜茶：餐饮-饮品
- （示例）美团买菜 / 叮咚买菜：餐饮-生鲜买菜
`;

const DEFAULT_RULES_MD = `# 个人偏好规则库（Preference Rules）

> 每当你在审核页勾选「记住这条规则」，或同意每周提纯的新规则，都会透明追加在这里；随时可删改。

- 快递取件码或物流到达通知：默认归类为「备忘（memo）」，不设提醒事项闹钟。
- 有明确截止日期但未写具体几点的重要作业/提交任务：截止设为当天 18:00，提醒提前到前一天 20:00。
- 支付成功/扣款截图：优先识别为「账单（expense）」，提取金额、商户名与分类。
- 明显是广告推送、营销短信、无动作意义的闲聊截屏：归类为「忽略（ignore）」。
`;

export function extractKeywords(text) {
  const cleaned = String(text ?? "")
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .toLowerCase();
  const tokens = new Set();

  // English/alphanumeric words
  for (const m of cleaned.matchAll(/[a-z0-9]{2,20}/g)) {
    tokens.add(m[0]);
  }
  // Chinese 2-char bigrams for lightweight zero-dependency semantic matching
  const cnRuns = cleaned.match(/[\u4e00-\u9fa5]{2,}/g) ?? [];
  for (const run of cnRuns) {
    if (run.length <= 4) tokens.add(run);
    for (let i = 0; i < run.length - 1 && tokens.size < 80; i += 1) {
      tokens.add(run.slice(i, i + 2));
    }
  }
  return [...tokens].slice(0, 80);
}

function jaccardScore(setA, listB) {
  if (setA.size === 0 || !Array.isArray(listB) || listB.length === 0) return 0;
  let inter = 0;
  const setB = new Set(listB);
  for (const token of setB) {
    if (setA.has(token)) inter += 1;
  }
  if (inter === 0) return 0;
  return inter / (setA.size + setB.size - inter);
}

export class MemoryStore {
  constructor(dataDir, db) {
    this.memoryDir = path.join(dataDir, "memory");
    this.db = db;
    fs.mkdirSync(this.memoryDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.memoryDir, 0o700);
    this.entitiesPath = path.join(this.memoryDir, "entities.md");
    this.rulesPath = path.join(this.memoryDir, "rules.md");

    if (!fs.existsSync(this.entitiesPath)) {
      this.writeFileSecure(this.entitiesPath, DEFAULT_ENTITIES_MD);
    }
    if (!fs.existsSync(this.rulesPath)) {
      this.writeFileSecure(this.rulesPath, DEFAULT_RULES_MD);
    }
  }

  writeFileSecure(filePath, content) {
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, String(content ?? ""), {
      encoding: "utf8",
      mode: 0o600,
    });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, filePath);
    fs.chmodSync(filePath, 0o600);
  }

  readEntities() {
    return fs.readFileSync(this.entitiesPath, "utf8");
  }

  writeEntities(content) {
    this.writeFileSecure(this.entitiesPath, content);
    return this.readEntities();
  }

  readRules() {
    return fs.readFileSync(this.rulesPath, "utf8");
  }

  writeRules(content) {
    this.writeFileSecure(this.rulesPath, content);
    return this.readRules();
  }

  appendRule(ruleText) {
    const cleaned = String(ruleText ?? "")
      .replace(/^[-*•\d.)\s]+/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) return false;
    const current = this.readRules();
    if (current.includes(cleaned)) return false;
    const dateTag = new Date().toISOString().slice(0, 10);
    const suffix = `${current.endsWith("\n") ? "" : "\n"}- ${cleaned}（记录于 ${dateTag}）\n`;
    this.writeRules(current + suffix);
    return true;
  }

  recordEpisode({
    reviewItemId,
    source,
    redactedText,
    aiCategory,
    finalCategory,
    finalSummary,
    finalPayload,
    userNote = "",
    wasCorrected = false,
  }) {
    const snippet = String(redactedText ?? "").trim().slice(0, 500);
    const keywords = extractKeywords(snippet);
    return this.db.insertEpisode({
      review_item_id: reviewItemId,
      source,
      redacted_snippet: snippet,
      keywords,
      ai_category: aiCategory,
      final_category: finalCategory,
      final_summary: finalSummary,
      final_payload: finalPayload,
      user_note: userNote,
      was_corrected: wasCorrected,
    });
  }

  retrieveSimilarEpisodes(redactedText, source = "", limit = 4) {
    const queryTokens = new Set(extractKeywords(redactedText));
    const candidates = this.db.listEpisodes(120);
    const scored = [];
    for (const ep of candidates) {
      let score = jaccardScore(queryTokens, ep.keywords);
      if (source && ep.source === source) score += 0.08;
      if (ep.was_corrected) score += 0.06;
      if (score >= 0.08) {
        scored.push({ ep, score });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((item) => item.ep);
  }
}
