import { loadConfig } from "./config.mjs";

const config = loadConfig();
const connectHost =
  config.host === "0.0.0.0" || config.host === "::" ? "127.0.0.1" : config.host;
const BASE_URL = `http://${connectHost}:${config.port}`;

async function callCore(pathname, { method = "GET", body = null } = {}) {
  const res = await fetch(`${BASE_URL}${pathname}`, {
    method,
    headers: {
      authorization: `Bearer ${config.token}`,
      ...(body !== null ? { "content-type": "application/json" } : {}),
    },
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { ok: false, error: text.slice(0, 300) };
  }
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Core HTTP ${res.status}`);
  }
  return data;
}

const TOOLS = [
  {
    name: "get_today_brief",
    description:
      "查询用户今天有哪些待办清单、今天有哪些 Apple 日历日程、今日总预计耗时、扣除日历后的净空闲时间、以及哪些任务快做不完了。当用户问「我还有什么事没完成」「今天忙不忙」「有什么日程」「帮我看看待办」时优先调用。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "get_inbox_summary",
    description:
      "查询晚间审核台目前积压了多少条待审核截图/转发消息（含高置信度、低置信度与 L0 隐私隔离数量）。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "get_finance_summary",
    description:
      "查询用户近期（默认最近 7 天）本地账本的消费汇总：总笔数、总金额、按分类统计以及最近消费摘要（仅返回聚合摘要，绝不暴露银行卡号）。",
    inputSchema: {
      type: "object",
      properties: {
        days: {
          type: "integer",
          description: "统计最近多少天，默认 7 天（范围 1-90）",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "add_direct_todo",
    description:
      "仅当用户在微信中【亲口明确下达待办指令】（例如「明早9点提醒我交报告」「提醒我晚上买牛奶，预计20分钟」）时调用，直接写入 Apple 提醒事项和工期追踪表，并支持用户回复「撤销」一键回滚。若是用户转发的聊天记录、长通知或截图，请改用 queue_for_review。",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "简短清晰的任务标题" },
        due_at: {
          type: "string",
          description: "可选，ISO 8601 带时区截止时间，例如 2026-12-29T18:00:00+08:00",
        },
        remind_at: {
          type: "string",
          description: "可选，ISO 8601 提醒时间；留空时若有截止时间会自动按耗时倒推",
        },
        estimated_minutes: {
          type: "integer",
          description: "预期耗时（分钟），例如 15、30、60、120；默认 30",
        },
        notes: { type: "string", description: "可选补充备注" },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  {
    name: "add_direct_calendar",
    description:
      "仅当用户在微信中【亲口明确安排固定时间日程】（例如「今晚7点到8点开组会」「明天下午2点在301上课」）时调用，直接写入 Apple 日历并重新测算今日净空闲时间，支持用户回复「撤销」回滚。",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "日程标题" },
        start_at: {
          type: "string",
          description: "ISO 8601 开始时间，例如 2026-12-28T19:00:00+08:00",
        },
        end_at: {
          type: "string",
          description: "可选，ISO 8601 结束时间；留空默认开始后 60 分钟",
        },
        location: { type: "string", description: "可选，地点或会议室" },
        calendar: {
          type: "string",
          description: "可选，目标 Apple 日历名称（如：工作、学习、个人；留空使用默认日历）",
        },
        notes: { type: "string", description: "可选备注" },
      },
      required: ["title", "start_at"],
      additionalProperties: false,
    },
  },
  {
    name: "add_direct_expense",
    description:
      "仅当用户在微信中【亲口随手记账】（例如「刚午饭麦当劳花了38.5」「打车26块」）时调用，直接记入本地账本并支持「撤销」。",
    inputSchema: {
      type: "object",
      properties: {
        amount: { type: "number", description: "消费金额（元，大于 0）" },
        merchant: { type: "string", description: "商户或消费对象名称" },
        category: {
          type: "string",
          description: "餐饮 | 交通 | 购物 | 居住 | 娱乐 | 医疗 | 学习 | 订阅 | 其他",
        },
        occurred_at: { type: "string", description: "可选，ISO 8601 消费时间" },
        notes: { type: "string", description: "可选备注" },
      },
      required: ["amount"],
      additionalProperties: false,
    },
  },
  {
    name: "complete_todo",
    description:
      "当用户在微信里说「XX那件事我做完了」「划掉XX」时，按关键词或任务ID将其标记完成并停止工期催办。",
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string", description: "可选，精确任务ID" },
        title_keyword: { type: "string", description: "可选，任务标题关键词" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "undo_last_action",
    description:
      "当用户在微信里回复「撤销」「撤回」「删掉刚才那个」时调用，安全回滚最近一次通过微信直接创建的提醒事项、日历日程或记账记录。",
    inputSchema: {
      type: "object",
      properties: {
        action_id: {
          type: "string",
          description: "可选，指定要撤销的动作ID；留空默认撤销最近一次微信直接写入动作",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "queue_for_review",
    description:
      "当用户在微信转发聊天记录、截图文字、长通知、不确定的杂项或含敏感信息的内容时调用。内容会先过本机 L0/L1 隐私安检门和 DeepSeek Flash 整理，放入晚间电脑 /review 审核台，绝不直接污染提醒事项或日历。",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "待整理的文字内容或 OCR 文本" },
        image_path: {
          type: "string",
          description: "可选，本机已下载的微信图片文件路径（若传入，本机自动离线 Vision OCR 提字并保存供晚间对照）",
        },
        source: {
          type: "string",
          description: "来源标记，默认 wechat-forward",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_weekly_finance_report",
    description:
      "生成或获取用户的「每周个人财务分析周报」（纯本地统计聚合后交 DeepSeek Flash 点评，含本周总支出、环比变化、分类占比、大额支出、即将自动续费订阅预警与控预算建议）。当用户问「给我看看本周财务分析」「我这周消费合理吗」「有什么快续费的会员」时调用。",
    inputSchema: {
      type: "object",
      properties: {
        refresh: {
          type: "boolean",
          description: "是否重新基于最新账本实时生成周报，默认 true",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_watchers",
    description:
      "查看用户当前配置的所有后台 0 Token 定时盯梢任务状态以及最近触发的变动提醒（如网页通知更新、关键词出现、降价提醒）。当用户问「我盯的东西有动静吗」「有哪些后台监控」时调用。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "create_watcher",
    description:
      "为用户新建一个后台 0 Token 定时盯梢任务（纯本地脚本定期检查，无变化不打扰，命中才通知）。仅支持公开 http/https 网址。",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "监控任务名称，如：教务处选课通知" },
        kind: {
          type: "string",
          description: "url_keyword（关键词出现/消失） | url_change（页面更新） | price_below（价格低于阈值）",
        },
        url: { type: "string", description: "公开网页 URL（http/https）" },
        keyword: { type: "string", description: "kind=url_keyword 时必填，要盯的关键词" },
        mode: { type: "string", description: "kind=url_keyword 时可选：appear（出现）或 disappear（消失）" },
        threshold: { type: "number", description: "kind=price_below 时必填，目标价格阈值" },
        engine: {
          type: "string",
          description: "可选抓取引擎：fetch（默认快速HTTP） | scrapling_get（隐身HTTP+CSS提取） | scrapling_fetch（无头浏览器JS渲染）",
        },
        css_selector: {
          type: "string",
          description: "可选，配合 Scrapling 使用的 CSS 选择器（如 .price 或 #notice-list），精准缩小盯梢范围",
        },
        interval_minutes: { type: "integer", description: "检查间隔（分钟），默认 30，最小 5" },
      },
      required: ["name", "kind", "url"],
      additionalProperties: false,
    },
  },
  {
    name: "check_watchers_now",
    description: "立即手动触发一次后台盯梢检测（可指定 watcher_id 或检测全部已启用任务）。",
    inputSchema: {
      type: "object",
      properties: {
        watcher_id: { type: "string", description: "可选，指定单个监控ID；留空检查全部" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "read_social_link",
    description:
      "只读提取用户在微信里发来的公开平台链接正文/标题/字幕（支持 B站、小红书、YouTube、GitHub、V2EX、小宇宙播客、Reddit、X/Twitter、雪球）。当用户丢来一个链接问「帮我看看讲了啥」「总结一下」或「整理成学习待办」时先调用此工具读取真实内容，绝不做任何写操作或代登录。",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "要只读读取的公开平台链接（http/https）" },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
];

async function executeTool(name, args = {}) {
  switch (name) {
    case "get_today_brief":
      return callCore("/v1/proactive/brief");
    case "get_inbox_summary":
      return callCore("/v1/status");
    case "get_finance_summary": {
      const days = Number(args.days) || 7;
      return callCore(`/v1/finance/summary?days=${encodeURIComponent(days)}`);
    }
    case "add_direct_todo":
      return callCore("/v1/wechat/direct-todo", { method: "POST", body: args });
    case "add_direct_calendar":
      return callCore("/v1/wechat/direct-calendar", { method: "POST", body: args });
    case "add_direct_expense":
      return callCore("/v1/wechat/direct-expense", { method: "POST", body: args });
    case "complete_todo":
      return callCore("/v1/wechat/complete-todo", { method: "POST", body: args });
    case "undo_last_action":
      return callCore("/v1/wechat/undo-last", { method: "POST", body: args });
    case "queue_for_review":
      return callCore("/v1/wechat/queue-review", { method: "POST", body: args });
    case "get_weekly_finance_report":
      return callCore("/v1/finance/weekly-report", {
        method: "POST",
        body: { refresh: args.refresh !== false },
      });
    case "list_watchers":
      return callCore("/v1/watchers");
    case "create_watcher": {
      const config = {};
      if (args.keyword) config.keyword = args.keyword;
      if (args.mode) config.mode = args.mode;
      if (args.threshold !== undefined) config.threshold = args.threshold;
      if (args.engine) config.engine = args.engine;
      if (args.css_selector) config.css_selector = args.css_selector;
      return callCore("/v1/watchers", {
        method: "POST",
        body: {
          name: args.name,
          kind: args.kind,
          url: args.url,
          interval_minutes: args.interval_minutes || 30,
          config,
        },
      });
    }
    case "check_watchers_now":
      return callCore("/v1/watchers/check", {
        method: "POST",
        body: { watcher_id: args.watcher_id || null },
      });
    case "read_social_link":
      return callCore("/v1/links/read", {
        method: "POST",
        body: { url: args.url },
      });
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// ---- Zero-dependency MCP Stdio JSON-RPC 2.0 Transport ----
// Supports both newline-delimited JSON-RPC (MCP 2024-11-05 / 2025+) and Content-Length framing.

let framingMode = "jsonl";

function sendMessage(msg) {
  const payload = JSON.stringify(msg);
  if (framingMode === "lsp") {
    const byteLen = Buffer.byteLength(payload, "utf8");
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${payload}`);
  } else {
    process.stdout.write(`${payload}\n`);
  }
}

async function handleRequest(msg) {
  if (!msg || typeof msg !== "object") return;
  const { id, method, params } = msg;

  // Notifications have no id
  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return;
  }

  try {
    if (method === "initialize") {
      sendMessage({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "personal-agent-core", version: "0.2.0" },
        },
      });
      return;
    }

    if (method === "ping") {
      sendMessage({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      sendMessage({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const toolArgs = params?.arguments ?? {};
      const result = await executeTool(toolName, toolArgs);
      sendMessage({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          isError: false,
        },
      });
      return;
    }

    if (id !== undefined) {
      sendMessage({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    }
  } catch (error) {
    if (id !== undefined) {
      if (method === "tools/call") {
        sendMessage({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ ok: false, error: error.message }) }],
            isError: true,
          },
        });
      } else {
        sendMessage({
          jsonrpc: "2.0",
          id,
          error: { code: -32000, message: error.message },
        });
      }
    }
  }
}

let buffer = Buffer.alloc(0);

function drainBuffer() {
  while (buffer.length > 0) {
    const asStr = buffer.toString("utf8");
    if (asStr.startsWith("Content-Length:")) {
      framingMode = "lsp";
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) return;
      const header = buffer.slice(0, headerEnd).toString("utf8");
      const m = header.match(/Content-Length:\s*(\d+)/i);
      if (!m) {
        buffer = buffer.slice(headerEnd + 4);
        continue;
      }
      const len = Number(m[1]);
      const bodyStart = headerEnd + 4;
      if (buffer.length < bodyStart + len) return;
      const body = buffer.slice(bodyStart, bodyStart + len).toString("utf8");
      buffer = buffer.slice(bodyStart + len);
      try {
        handleRequest(JSON.parse(body));
      } catch {
        // ignore malformed frame
      }
    } else {
      const nl = buffer.indexOf("\n");
      if (nl === -1) return;
      const line = buffer.slice(0, nl).toString("utf8").trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      try {
        handleRequest(JSON.parse(line));
      } catch {
        // ignore malformed line
      }
    }
  }
}

process.stdout.on("error", (err) => {
  if (err && err.code === "EPIPE") process.exit(0);
});

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  drainBuffer();
});
