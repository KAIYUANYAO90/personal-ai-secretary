const LEGACY_RULES = [
  {
    type: "email",
    pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    replacement: "[邮箱]",
  },
  {
    type: "id_card",
    pattern: /(?<!\d)\d{17}[\dXx](?!\d)/g,
    replacement: "[证件号]",
  },
  {
    type: "bank_card",
    pattern: /(?<!\d)(?:\d[ -]?){15,18}\d(?!\d)/g,
    replacement: "[银行卡号]",
  },
  {
    type: "phone",
    pattern: /(?<!\d)1[3-9]\d{9}(?!\d)/g,
    replacement: "[手机号]",
  },
  {
    type: "url",
    pattern: /https?:\/\/[^\s<>"']+/gi,
    replacement: "[链接]",
  },
  {
    type: "credential",
    pattern: /\b(?:sk|pk|api|token)[-_][A-Za-z0-9_-]{16,}\b/gi,
    replacement: "[凭证]",
  },
];

// Keep backward compatibility with existing MVP callers and unit tests.
export function redactText(input) {
  let text = String(input ?? "");
  const findings = {};

  for (const rule of LEGACY_RULES) {
    let count = 0;
    text = text.replace(rule.pattern, () => {
      count += 1;
      return rule.replacement;
    });
    if (count > 0) {
      findings[rule.type] = count;
    }
  }

  return {
    text: text.replace(/[ \t]+/g, " ").trim(),
    findings,
  };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function detectL0Block(text) {
  const reasons = [];
  const hasIdCardNumber =
    /(?<!\d)\d{6}[\s-]?\d{8}[\s-]?\d{3}[\dXx](?!\d)/.test(text);
  const hasIdDocKeywords =
    /(?:公民身份号码|居民身份证|中华人民共和国居民身份证|签发机关.{0,20}有效期限)/.test(
      text,
    );
  const hasSecretAuthKeywords =
    /(?:支付密码|交易密码|取款密码|银行卡密码|安全码|CVV2?|CVC|助记词|私钥|recovery phrase)/i.test(
      text,
    );
  const hasBankCardWithPinOrCvv =
    /(?:银行卡|储蓄卡|信用卡|卡号)[\s\S]{0,80}(?:密码|PIN|CVV2?|CVC|安全码|有效期)/i.test(text) ||
    /(?:密码|PIN|CVV2?|CVC|安全码)[\s\S]{0,80}(?:银行卡|储蓄卡|信用卡|卡号)/i.test(text) ||
    (/(?<!\d)(?:\d[ -]?){15,18}\d(?!\d)/.test(text) &&
      /(?:密码|PIN|CVV2?|CVC|安全码|有效期)/i.test(text));

  if (hasIdDocKeywords || (hasIdCardNumber && /(?:身份证|证件号|住址|民族)/.test(text))) {
    reasons.push("检测到身份证件完整敏感信息（L0 熔断隔离，禁止发往云端）");
  }
  if (hasSecretAuthKeywords || hasBankCardWithPinOrCvv) {
    reasons.push("检测到密码 / 安全码 / 私钥类高敏凭证（L0 熔断隔离，禁止发往云端）");
  }
  return reasons;
}

const ORDER_PREFIX_RE =
  /(?:订单号|交易单号|商户单号|运单号|快递单号|流水号|单号|编号|No\.?|ID)[:：\s#]*$/i;

const CLOUD_RULES = [
  {
    type: "credential",
    label: "凭证",
    pattern:
      /\b(?:sk|pk|api|token|secret|key)[-_][A-Za-z0-9_-]{14,}\b|\bghp_[A-Za-z0-9]{20,}\b/gi,
  },
  {
    type: "id_card",
    label: "证件号",
    pattern: /(?<!\d)\d{6}[\s-]?(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[\s-]?\d{3}[\dXx](?!\d)/g,
  },
  {
    type: "bank_card",
    label: "银行卡号",
    pattern: /(?<!\d)(?:\d[ -]?){15,18}\d(?!\d)/g,
    filter: (match, offset, fullText) => {
      const digitsOnly = match.replace(/\D/g, "");
      if (digitsOnly.length < 16 || digitsOnly.length > 19) return false;
      const before = fullText.slice(Math.max(0, offset - 16), offset);
      if (ORDER_PREFIX_RE.test(before)) return false;
      return true;
    },
  },
  {
    type: "phone",
    label: "手机号",
    pattern: /(?<!\d)1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g,
  },
  {
    type: "email",
    label: "邮箱",
    pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
  },
  {
    type: "address",
    label: "地址",
    pattern:
      /(?:[\u4e00-\u9fa5]{2,8}(?:省|自治区|市))?(?:[\u4e00-\u9fa5]{2,8}(?:市|区|县|旗))?[\u4e00-\u9fa5A-Za-z0-9]{2,16}(?:路|街|大道|道|巷|弄|胡同|小区|花园|公寓|家园|苑|新村|社区|广场|大厦)\s*[A-Za-z0-9一二三四五六七八九十\-－]{1,10}(?:号|号院|号楼|栋|幢|座|单元|期)(?:\s*[A-Za-z0-9一二三四五六七八九十\-－]{1,10}(?:单元|栋|幢|楼|层|室|房|户))*/g,
  },
  {
    type: "plate",
    label: "车牌号",
    pattern:
      /[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Z][·•\-\s]?[A-HJ-NP-Z0-9]{5,6}/g,
  },
  {
    type: "url_query",
    label: "链接参数",
    pattern: /(https?:\/\/[^\s<>"'?#]+)\?[^\s<>"']+/gi,
    customReplace: (match, p1, register) => `${p1}?${register(match)}`,
  },
];

const VAULT_GROUPS = [
  { key: "addresses", type: "vault_address", label: "家庭住址" },
  { key: "bank_hints", type: "vault_bank", label: "银行线索" },
  { key: "identities", type: "vault_identity", label: "私密身份" },
  { key: "custom", type: "vault_custom", label: "私密词" },
];

export function sanitizeForCloud(input, options = {}) {
  const original = String(input ?? "");
  const vaultData = options.vault ?? {};
  const l0Reasons = detectL0Block(original);

  let text = original;
  const findings = {};
  const mapping = {};
  const valueToToken = new Map();
  const counters = {};

  function registerPlaceholder(type, label, rawValue) {
    const key = `${type}::${rawValue}`;
    if (valueToToken.has(key)) {
      findings[type] = (findings[type] ?? 0) + 1;
      return valueToToken.get(key);
    }
    counters[type] = (counters[type] ?? 0) + 1;
    const token = `[${label}#${counters[type]}]`;
    valueToToken.set(key, token);
    mapping[token] = rawValue;
    findings[type] = (findings[type] ?? 0) + 1;
    return token;
  }

  // 1. Apply user's Private Lexicon Vault first (longest terms first for exact match).
  const vaultEntries = [];
  for (const group of VAULT_GROUPS) {
    const terms = Array.isArray(vaultData[group.key]) ? vaultData[group.key] : [];
    for (const term of terms) {
      const cleaned = String(term ?? "").trim();
      if (cleaned.length >= 2) {
        vaultEntries.push({
          term: cleaned,
          type: group.type,
          label: group.label,
        });
      }
    }
  }
  vaultEntries.sort((a, b) => b.term.length - a.term.length);

  for (const entry of vaultEntries) {
    const re = new RegExp(escapeRegExp(entry.term), "gi");
    text = text.replace(re, (matched) =>
      registerPlaceholder(entry.type, entry.label, matched),
    );
  }

  // 2. Apply enhanced PII regex rules.
  for (const rule of CLOUD_RULES) {
    if (rule.customReplace) {
      text = text.replace(rule.pattern, (match, p1) =>
        rule.customReplace(match, p1, (val) =>
          registerPlaceholder(rule.type, rule.label, val),
        ),
      );
      continue;
    }

    text = text.replace(rule.pattern, (match, ...args) => {
      const offset = args[args.length - 2];
      const fullText = args[args.length - 1];
      if (rule.filter && !rule.filter(match, offset, fullText)) {
        return match;
      }
      return registerPlaceholder(rule.type, rule.label, match);
    });
  }

  return {
    text: text.replace(/[ \t]+\n/g, "\n").trim(),
    findings,
    mapping,
    blockedL0: l0Reasons.length > 0,
    l0Reasons,
  };
}

export function restorePlaceholders(text, mapping = {}) {
  let output = String(text ?? "");
  for (const [token, original] of Object.entries(mapping ?? {})) {
    output = output.split(token).join(original);
  }
  return output;
}
