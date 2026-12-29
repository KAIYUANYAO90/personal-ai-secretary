import { formatLocalISO, parseCapture } from "./parser.mjs";

const SYSTEM_BASE_PROMPT = `你是用户的「个人事务与财务初筛整理助手」。
你的工作是阅读用户白天随手截屏或转发的已脱敏文本，结合用户的【实体字典】、【偏好规则】和【相似历史判例】，把这条内容初步整理成结构化 JSON 供用户晚上在电脑上快速审核。

严格遵守以下原则：
1. 文本里形如 [家庭住址#1]、[银行卡号#1]、[手机号#1]、[私密身份#1] 的占位符是本地隐私安检门打码结果，必须原样保留或忽略，绝对不要猜测或编造原始内容。
2. 你必须只输出严格合法的 JSON 对象，不要输出任何额外说明或 Markdown 代码块。
3. 分类（category）只能是以下 5 个之一：
   - "calendar"：有明确固定时间段的日程/预约/会议/上课/考试/航班高铁/聚餐/看电影（应该放进 Apple 日历占时间块，填充 event 字段）
   - "todo"：需要找空闲时间去完成的工作/作业/回复/提交/购买/杂事（放进 Apple 提醒事项待办清单，填充 tasks 字段）
   - "expense"：明确的支付成功、消费扣款、外卖/打车/购物账单记录（填充 expense 字段）
   - "memo"：值得记住但不需要设闹钟提醒的信息（如快递取件码、Wi-Fi、参考信息）
   - "ignore"：纯广告、营销推送、界面噪音、毫无行动意义的闲聊
4. 置信度（confidence，0.0 到 1.0）必须诚实：
   - 信息完整且规则明确：0.85 ~ 0.98
   - 有歧义（比如分不清是不是在喊用户本人、缺关键截止日期、不知道该归待办还是忽略）：0.35 ~ 0.78，并在 question 字段写出一句最精准的追问，方便用户晚上 3 秒拍板。
5. 如果你认为用户对这类截图的判断逻辑可以沉淀成一句长期通用的个人规则，请在 suggested_rule 填一句简短中文（不超过 35 字）；否则填空字符串 ""。
6. 所有时间请使用带时区的 ISO 8601 格式（如 2026-12-29T15:00:00+08:00），参考用户提供的「当前本地时间」与「捕获时间」。
7. 每条待办任务必须给出合理的「预期耗时」estimated_minutes（整数，5~480 分钟，如发消息/填表 10~15 分钟，整理材料 30~45 分钟，写报告/做作业 60~120 分钟），如果未明确提醒时间但有截止时间，请按「截止时间 - 预期耗时 - 15分钟缓冲」倒推一个合理的 remind_at，防止用户来不及做。

输出 JSON Schema：
{
  "category": "todo | calendar | expense | memo | ignore",
  "summary": "20字以内一句话总结这条内容",
  "confidence": 0.88,
  "reason": "一句简短说明判断依据，命中了哪条记忆或规则",
  "question": "若把握不够，给用户的简短问题；否则为空字符串",
  "suggested_rule": "可勾选记住的一句话规则草稿；无则为空字符串",
  "tasks": [
    {
      "title": "具体可执行标题（简短清晰）",
      "due_at": "ISO8601 或 null",
      "remind_at": "ISO8601 或 null",
      "estimated_minutes": 45,
      "priority": 0,
      "notes": "补充上下文"
    }
  ],
  "event": {
    "title": "日程标题（如：高数课 / 产品评审会 / 电影）",
    "start_at": "ISO8601 开始时间",
    "end_at": "ISO8601 结束时间（若未写默认开始后60分钟）",
    "all_day": false,
    "location": "地点或会议室/链接",
    "notes": "简短备注"
  },
  "expense": {
    "amount": 38.5,
    "currency": "CNY",
    "merchant": "商户名称",
    "category": "餐饮 | 交通 | 购物 | 居住 | 娱乐 | 医疗 | 学习 | 订阅 | 其他",
    "occurred_at": "ISO8601 或 null",
    "notes": "简短备注"
  }
}
当 category 不是 "todo" 时，tasks 为 []；不是 "calendar" 时，event 为 null；不是 "expense" 时，expense 为 null。`;

function extractJsonObject(raw) {
  const text = String(raw ?? "").trim();
  if (!text) throw new Error("DeepSeek 返回空内容。");
  try {
    return JSON.parse(text);
  } catch {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      return JSON.parse(fenced[1].trim());
    }
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(text.slice(start, end + 1));
    }
    throw new Error("DeepSeek 未返回可解析的 JSON。");
  }
}

function normalizeIsoOrNull(val) {
  if (!val) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function normalizeTriageOutput(raw) {
  const allowed = new Set(["todo", "calendar", "expense", "memo", "ignore"]);
  const category = allowed.has(raw.category) ? raw.category : "memo";
  const confidenceNum = Number(raw.confidence);
  const confidence = Number.isFinite(confidenceNum)
    ? Math.max(0, Math.min(1, Math.round(confidenceNum * 100) / 100))
    : 0.5;

  const tasks = Array.isArray(raw.tasks)
    ? raw.tasks
        .map((t) => {
          const estNum = Number(t?.estimated_minutes);
          const estimated_minutes = Number.isFinite(estNum)
            ? Math.max(5, Math.min(480, Math.round(estNum)))
            : 30;
          return {
            title: String(t?.title ?? "").trim().slice(0, 200),
            due_at: normalizeIsoOrNull(t?.due_at),
            remind_at: normalizeIsoOrNull(t?.remind_at),
            estimated_minutes,
            priority: [0, 1, 5, 9].includes(Number(t?.priority))
              ? Number(t.priority)
              : 0,
            notes: String(t?.notes ?? "").trim().slice(0, 1000),
          };
        })
        .filter((t) => t.title.length > 0)
    : [];

  let expense = null;
  if (raw.expense && typeof raw.expense === "object") {
    const amount = Number(raw.expense.amount);
    if (Number.isFinite(amount) && amount > 0) {
      expense = {
        amount: Math.round(amount * 100) / 100,
        currency: String(raw.expense.currency ?? "CNY").slice(0, 8),
        merchant: String(raw.expense.merchant ?? "").trim().slice(0, 100),
        category: String(raw.expense.category ?? "其他").trim().slice(0, 30),
        occurred_at: normalizeIsoOrNull(raw.expense.occurred_at),
        notes: String(raw.expense.notes ?? "").trim().slice(0, 300),
      };
    }
  }

  let event = null;
  if (raw.event && typeof raw.event === "object") {
    const title = String(raw.event.title ?? "").trim().slice(0, 200);
    const startAt = normalizeIsoOrNull(raw.event.start_at);
    let endAt = normalizeIsoOrNull(raw.event.end_at);
    if (startAt && !endAt) {
      endAt = new Date(new Date(startAt).getTime() + 60 * 60000).toISOString();
    }
    if (title) {
      event = {
        title,
        start_at: startAt,
        end_at: endAt,
        all_day: Boolean(raw.event.all_day),
        location: String(raw.event.location ?? "").trim().slice(0, 200),
        notes: String(raw.event.notes ?? "").trim().slice(0, 1000),
      };
    }
  }

  return {
    category,
    summary: String(raw.summary ?? "").trim().slice(0, 120) || "待确认条目",
    confidence,
    reason: String(raw.reason ?? "").trim().slice(0, 300),
    question: String(raw.question ?? "").trim().slice(0, 300),
    suggested_rule: String(raw.suggested_rule ?? "").trim().slice(0, 120),
    tasks: category === "todo" ? tasks : [],
    event: category === "calendar" ? event : null,
    expense: category === "expense" ? expense : null,
  };
}

export function fallbackLocalTriage(redactedText, options = {}) {
  const { blockedL0 = false, l0Reasons = [], source = "unknown", now = new Date() } = options;

  if (blockedL0) {
    return {
      engine: "local_l0_blocked",
      category: "memo",
      summary: "触发 L0 高敏隔离（未发往云端）",
      confidence: 0.1,
      reason: l0Reasons.join("；") || "命中高敏特征，已本地熔断拦截。",
      question: "此截图含高度敏感信息，未发送给 DeepSeek。请亲自判断保留、手动建待办或直接忽略。",
      suggested_rule: "",
      tasks: [],
      expense: null,
      usage: null,
    };
  }

  const parsed = parseCapture({ text: redactedText, source }, { now });
  if (parsed.tasks.length > 0) {
    return {
      engine: "local_rules",
      category: "todo",
      summary: parsed.tasks[0].title.slice(0, 50),
      confidence: 0.72,
      reason: "本地规则匹配到明确待办句（未调用云端模型）。",
      question: "请核对标题与提醒时间是否准确。",
      suggested_rule: "",
      tasks: parsed.tasks.map((t) => ({
        title: t.title,
        due_at: t.due_at ?? null,
        remind_at: t.remind_at ?? null,
        estimated_minutes: 30,
        priority: t.priority ?? 0,
        notes: t.notes ?? "",
      })),
      expense: null,
      usage: null,
    };
  }

  return {
    engine: "local_rules",
    category: "memo",
    summary: String(redactedText ?? "").replace(/\s+/g, " ").trim().slice(0, 36) || "待确认内容",
    confidence: 0.3,
    reason: "未配置或未启用 DeepSeek Flash，本地规则未能自动判断。",
    question: parsed.questions[0] || "请确认要转为待办、账单、备忘还是忽略。",
    suggested_rule: "",
    tasks: [],
    expense: null,
    usage: null,
  };
}

export class DeepSeekClient {
  constructor(getConfig) {
    this.getConfig = getConfig;
  }

  isReady() {
    const cfg = this.getConfig();
    return Boolean(cfg.privacy.cloudEnabled && cfg.llm.apiKey);
  }

  async chatJSON(messages, { maxTokens = 900 } = {}) {
    const cfg = this.getConfig();
    if (!cfg.llm.apiKey) {
      throw new Error("未配置 DeepSeek API Key。");
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.llm.timeoutMs || 35000);
    try {
      const body = {
        model: cfg.llm.model || "deepseek-flash",
        messages,
        max_tokens: maxTokens,
        stream: false,
        response_format: { type: "json_object" },
        thinking: { type: cfg.llm.thinking ? "enabled" : "disabled" },
      };
      const res = await fetch(`${cfg.llm.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${cfg.llm.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();
      if (!res.ok) {
        let msg = text.slice(0, 260);
        try {
          const errJson = JSON.parse(text);
          msg = errJson?.error?.message || msg;
        } catch {
          // ignore
        }
        throw new Error(`DeepSeek API 错误 (${res.status})：${msg}`);
      }
      const data = JSON.parse(text);
      const content = data?.choices?.[0]?.message?.content ?? "";
      return {
        parsed: extractJsonObject(content),
        usage: data?.usage ?? null,
        model: data?.model ?? body.model,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async testConnection() {
    const res = await this.chatJSON(
      [
        {
          role: "system",
          content: 'Reply with strict JSON: {"ok": true, "greeting": "ready"}',
        },
        { role: "user", content: "ping" },
      ],
      { maxTokens: 64 },
    );
    return {
      ok: true,
      model: res.model,
      usage: res.usage,
      reply: res.parsed,
    };
  }

  async triage({
    redactedText,
    source = "unknown",
    capturedAt = new Date().toISOString(),
    entitiesMd = "",
    rulesMd = "",
    episodes = [],
  }) {
    // Keep System Message stable to maximize DeepSeek Context Caching hits.
    const systemPrompt = [
      SYSTEM_BASE_PROMPT,
      "\n【用户的实体字典（entities.md）】\n" + entitiesMd.trim(),
      "\n【用户的偏好规则（rules.md）】\n" + rulesMd.trim(),
    ].join("\n");

    const episodeBlock =
      episodes.length > 0
        ? "\n【相似历史判例（用户过去亲自确认过的处理方式，请高度参考）】\n" +
          episodes
            .map(
              (ep, idx) =>
                `${idx + 1}. 原文片段：${ep.redacted_snippet.slice(0, 140).replace(/\s+/g, " ")}\n   用户最终归类：${ep.final_category}｜摘要：${ep.final_summary || ""}${ep.user_note ? `｜备注：${ep.user_note}` : ""}`,
            )
            .join("\n")
        : "";

    const userPrompt = [
      `当前本地时间：${formatLocalISO(new Date())}`,
      `截图捕获时间：${capturedAt}`,
      `内容来源：${source}`,
      episodeBlock,
      "\n【待整理的已脱敏内容】",
      redactedText,
    ].join("\n");

    const res = await this.chatJSON(
      [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      { maxTokens: 900 },
    );

    const normalized = normalizeTriageOutput(res.parsed);
    return {
      engine: `deepseek:${res.model}`,
      ...normalized,
      usage: res.usage,
    };
  }

  async distillWeeklyRules({ episodes = [], currentRulesMd = "" }) {
    if (episodes.length === 0) {
      return { suggestions: [], usage: null };
    }
    const systemPrompt = `你是用户的个人记忆整理师。请阅读用户近期在审核台亲自修正/确认过的判例，对照用户现有的【偏好规则库】，提炼出 1 到 3 条**尚未存在、真正可复用**的高价值新规则。
不要把一次性的具体事件（如“周五买牛奶”）写成规则，只提炼跨多次出现或某类场景通用的规律。
严格输出 JSON：
{
  "suggestions": [
    {
      "rule_text": "一句简短清晰的新规则（35字以内）",
      "rationale": "一句简短说明为什么提炼这条规则",
      "episode_ids": [1, 2]
    }
  ]
}
如果没有值得新增的通用规则，返回 {"suggestions": []}。`;

    const userPrompt = [
      "【现有偏好规则库】",
      currentRulesMd,
      "\n【近期历史判例】",
      episodes
        .map(
          (ep) =>
            `#${ep.id} [${ep.was_corrected ? "人工修正" : "人工确认"}] 来源:${ep.source}｜AI原判:${ep.ai_category} -> 用户终判:${ep.final_category}｜片段:${ep.redacted_snippet.slice(0, 120).replace(/\s+/g, " ")}｜终判摘要:${ep.final_summary || ""}`,
        )
        .join("\n"),
    ].join("\n");

    const res = await this.chatJSON(
      [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      { maxTokens: 700 },
    );
    const list = Array.isArray(res.parsed?.suggestions)
      ? res.parsed.suggestions
          .map((s) => ({
            rule_text: String(s?.rule_text ?? "").trim().slice(0, 120),
            rationale: String(s?.rationale ?? "").trim().slice(0, 200),
            episode_ids: Array.isArray(s?.episode_ids) ? s.episode_ids : [],
          }))
          .filter((s) => s.rule_text.length >= 4)
      : [];
    return { suggestions: list, usage: res.usage };
  }

  async composeProactiveMessage({ kind, summaryData }) {
    const systemPrompt = `你是用户的私人秘书（Proactive Agent），风格：干练、直给、温和但带紧迫感，像靠谱的真人助理。
请根据提供的今日待办与工期吃紧数据，写一条适合桌面通知/微信推送的简短提醒：
- title：16字以内（带一个贴切 emoji）
- body：70字以内，点明最紧迫的事、预计要花多久、以及再拖就做不完的提醒，不要客套废话。
严格输出 JSON：{"title": "...", "body": "..."}`;

    const res = await this.chatJSON(
      [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: JSON.stringify({ kind, ...summaryData }),
        },
      ],
      { maxTokens: 200 },
    );
    return {
      title: String(res.parsed?.title ?? "").trim().slice(0, 60),
      body: String(res.parsed?.body ?? "").trim().slice(0, 220),
    };
  }
}
