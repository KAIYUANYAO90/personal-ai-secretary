const CN_DIGITS = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const PERIOD_WORDS = ["凌晨", "早上", "上午", "中午", "下午", "傍晚", "晚上", "夜里"];
const WEEKDAY_MAP = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 0,
  天: 0,
};

function pad(value) {
  return String(value).padStart(2, "0");
}

export function formatLocalISO(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return null;
  }
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absolute = Math.abs(offsetMinutes);
  const offset = `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`;
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${offset}`
  );
}

function normalizeTimestamp(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`无效时间：${value}`);
  }
  return date.toISOString();
}

function cnToInt(value) {
  if (/^\d+$/.test(value)) {
    return Number.parseInt(value, 10);
  }
  if (value === "十") {
    return 10;
  }
  if (value.includes("十")) {
    const [left, right] = value.split("十");
    const tens = left ? CN_DIGITS[left] : 1;
    const ones = right ? CN_DIGITS[right] : 0;
    if (tens === undefined || ones === undefined) {
      return Number.NaN;
    }
    return tens * 10 + ones;
  }
  if (value.length === 1 && CN_DIGITS[value] !== undefined) {
    return CN_DIGITS[value];
  }
  return Number.NaN;
}

function localDate(base, year, month, day, hour = 0, minute = 0) {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

function addDays(date, days) {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + days,
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
    0,
  );
}

function sameCalendarDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function extractExplicitDate(text, now) {
  const numeric = text.match(
    /(?:(?<year>\d{4})\s*[年\-/]\s*)?(?<month>\d{1,2})\s*[月\-/]\s*(?<day>\d{1,2})\s*[日号]?(?:(?<sep>T|\s+)(?<hour>\d{1,2})[:：](?<minute>\d{2}))?/,
  );
  if (numeric?.groups) {
    let year = numeric.groups.year
      ? Number(numeric.groups.year)
      : now.getFullYear();
    let month = Number(numeric.groups.month);
    let day = Number(numeric.groups.day);
    const hour = numeric.groups.hour
      ? Number(numeric.groups.hour)
      : null;
    const minute = numeric.groups.minute
      ? Number(numeric.groups.minute)
      : 0;

    if (numeric.groups.year && numeric.groups.sep === "T") {
      const iso = new Date(numeric[0]);
      if (!Number.isNaN(iso.getTime())) {
        return {
          date: iso,
          hasTime: true,
          matched: [numeric[0]],
          deadline: false,
        };
      }
    }

    let date = localDate(now, year, month, day, hour ?? 0, minute);
    if (
      !numeric.groups.year &&
      date.getTime() <
        new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate(),
          0,
          0,
          0,
          0,
        ).getTime() &&
      !hour
    ) {
      year += 1;
      date = localDate(now, year, month, day, hour ?? 0, minute);
    }

    if (
      date.getMonth() + 1 !== month ||
      date.getDate() !== day ||
      (hour !== null && (hour < 0 || hour > 23 || minute < 0 || minute > 59))
    ) {
      throw new Error(`识别到无效日期：${numeric[0]}`);
    }

    return {
      date,
      hasTime: hour !== null,
      matched: [numeric[0]],
      deadline: false,
    };
  }

  const chineseNumeric = text.match(
    /(?:(?<year>\d{4})\s*年\s*)?(?<month>[一二三四五六七八九十]{1,3})\s*月\s*(?<day>[一二三四五六七八九十]{1,3})\s*[日号]/,
  );
  if (chineseNumeric?.groups) {
    const year = chineseNumeric.groups.year
      ? Number(chineseNumeric.groups.year)
      : now.getFullYear();
    const month = cnToInt(chineseNumeric.groups.month);
    const day = cnToInt(chineseNumeric.groups.day);
    let date = localDate(now, year, month, day);
    if (
      !chineseNumeric.groups.year &&
      date.getTime() <
        new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate(),
          0,
          0,
          0,
          0,
        ).getTime()
    ) {
      date = localDate(now, year + 1, month, day);
    }
    return {
      date,
      hasTime: false,
      matched: [chineseNumeric[0]],
      deadline: false,
    };
  }
  return null;
}

function extractRelativeDate(text, now) {
  const relativeDays = [
    ["大后天", 3],
    ["后天", 2],
    ["明天", 1],
    ["明日", 1],
    ["今天", 0],
    ["今日", 0],
  ];
  for (const [word, offset] of relativeDays) {
    if (text.includes(word)) {
      const date = addDays(now, offset);
      return {
        date: localDate(
          now,
          date.getFullYear(),
          date.getMonth() + 1,
          date.getDate(),
        ),
        hasTime: false,
        matched: [word],
        deadline: false,
      };
    }
  }

  const weekday = text.match(
    /(?<prefix>下下|下|这|本)?(?:周|星期|礼拜)(?<day>[一二三四五六日天])(?<deadline>之前|前)?/,
  );
  if (weekday?.groups) {
    const target = WEEKDAY_MAP[weekday.groups.day];
    const current = now.getDay();
    let delta = (target - current + 7) % 7;
    if (weekday.groups.prefix === "下") {
      const daysSinceMonday = (current + 6) % 7;
      const targetOffsetFromMonday = (target + 6) % 7;
      delta = 7 - daysSinceMonday + targetOffsetFromMonday;
    } else if (weekday.groups.prefix === "下下") {
      const daysSinceMonday = (current + 6) % 7;
      const targetOffsetFromMonday = (target + 6) % 7;
      delta = 14 - daysSinceMonday + targetOffsetFromMonday;
    }
    const date = addDays(now, delta);
    return {
      date: localDate(
        now,
        date.getFullYear(),
        date.getMonth() + 1,
        date.getDate(),
      ),
      hasTime: false,
      matched: [weekday[0]],
      deadline: Boolean(weekday.groups.deadline),
    };
  }
  return null;
}

function extractDuration(text, now) {
  const match = text.match(
    /(?<amount>\d+|[一二两三四五六七八九十]{1,3})\s*(?<unit>分钟|小时)后/,
  );
  if (!match?.groups) {
    return null;
  }
  const amount = cnToInt(match.groups.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return null;
  }
  const date = new Date(now.getTime());
  date.setSeconds(0, 0);
  if (match.groups.unit === "小时") {
    date.setHours(date.getHours() + amount);
  } else {
    date.setMinutes(date.getMinutes() + amount);
  }
  return {
    date,
    hasTime: true,
    matched: [match[0]],
    deadline: false,
  };
}

function extractTime(text, now, dateInfo) {
  const periodPattern = PERIOD_WORDS.join("|");
  const pattern = new RegExp(
    `(?<period>${periodPattern})?\\s*(?<hour>\\d{1,2}|[一二两三四五六七八九十]{1,3})(?:(?:[:：](?<colonMinute>\\d{1,2}))|(?:点钟?|时)(?:的时候|候)?(?:(?<half>半)|(?<minute>\\d{1,2})分?)?)`,
  );
  const match = text.match(pattern);
  if (!match?.groups) {
    return null;
  }

  let hour = cnToInt(match.groups.hour);
  const minute = match.groups.half
    ? 30
    : match.groups.colonMinute
      ? Number(match.groups.colonMinute)
      : match.groups.minute
        ? Number(match.groups.minute)
        : 0;
  const period = match.groups.period;

  if (!Number.isFinite(hour) || hour < 0 || hour > 23) {
    return null;
  }
  if (minute < 0 || minute > 59) {
    return null;
  }

  if (period === "下午" || period === "傍晚" || period === "晚上" || period === "夜里") {
    if (hour < 12) hour += 12;
  } else if (period === "中午") {
    if (hour < 11) hour += 12;
  } else if (period === "凌晨" && hour === 12) {
    hour = 0;
  }

  let baseDate;
  if (dateInfo) {
    baseDate = new Date(dateInfo.date.getTime());
  } else {
    baseDate = new Date(now.getTime());
  }
  baseDate.setHours(hour, minute, 0, 0);

  if (!dateInfo && baseDate.getTime() <= now.getTime()) {
    baseDate = addDays(baseDate, 1);
  }
  if (dateInfo && sameCalendarDay(baseDate, now) && baseDate <= now) {
    return {
      past: true,
      matched: [match[0]],
    };
  }

  return {
    date: baseDate,
    matched: [match[0]],
    past: false,
  };
}

function cleanTitle(text, matchedParts) {
  let title = text;
  for (const part of [...matchedParts].sort((a, b) => b.length - a.length)) {
    title = title.replace(part, " ");
  }
  title = title
    .replace(/[ \t]+/g, " ")
    .replace(/^[\s,，。；;：:\-—]+/, "")
    .replace(/[\s,，。；;：:\-—]+$/, "")
    .replace(
      /^(?:请|麻烦)?(?:你)?(?:帮我)?(?:记一下|记录一下|记下来|记住|提醒我|提醒|记得)\s*/,
      "",
    )
    .replace(/^(?:在|于)\s*/, "")
    .replace(/^到(?:时候)?提醒我\s*/, "")
    .replace(/\s*(?:的时候|时)?提醒我.*$/, (suffix) =>
      suffix.includes("提醒我") ? "" : suffix,
    )
    .replace(/\s+/g, " ")
    .trim();

  if (!title || /^(提醒我|记一下|记录|待办|这件事)$/.test(title)) {
    return "";
  }
  return title.slice(0, 300);
}

function parseLine(line, now) {
  const duration = extractDuration(line, now);
  if (duration) {
    const title = cleanTitle(line, duration.matched);
    if (!title) {
      return { question: "要提醒你做什么？" };
    }
    return {
      task: {
        title,
        remind_at: normalizeTimestamp(duration.date),
        due_at: normalizeTimestamp(duration.date),
        priority: 0,
        precision: "exact",
      },
    };
  }

  const explicitDate = extractExplicitDate(line, now);
  const dateInfo = explicitDate ?? extractRelativeDate(line, now);
  const remainderAfterDate = dateInfo
    ? dateInfo.matched.reduce((current, part) => current.replace(part, " "), line)
    : line;
  const timeInfo = extractTime(remainderAfterDate, now, dateInfo);

  if (timeInfo?.past) {
    return {
      question: `“${timeInfo.matched[0]}”这个时间今天已经过去，你是指明天吗？`,
    };
  }

  const matched = [
    ...(dateInfo?.matched ?? []),
    ...(timeInfo?.matched ?? []),
  ];
  const title = cleanTitle(line, matched);
  if (!title) {
    return { question: "要记录的具体事项是什么？" };
  }

  const priority = /紧急|立刻|马上|尽快|最高优先级/.test(line) ? 1 : 0;
  const task = {
    title,
    priority,
    precision: "unscheduled",
  };

  if (timeInfo?.date) {
    task.remind_at = normalizeTimestamp(timeInfo.date);
    task.due_at = normalizeTimestamp(timeInfo.date);
    task.precision = "exact";
  } else if (dateInfo?.date) {
    const endOfDay = new Date(dateInfo.date.getTime());
    endOfDay.setHours(18, 0, 0, 0);
    if (endOfDay.getTime() <= now.getTime()) {
      return {
        question: `“${dateInfo.matched[0]}”对应的时间已经过去，请确认具体日期。`,
      };
    }
    task.due_at = normalizeTimestamp(endOfDay);
    task.precision = dateInfo.deadline ? "deadline_date" : "date_only";

    if (dateInfo.deadline) {
      const morning = new Date(dateInfo.date.getTime());
      morning.setHours(9, 0, 0, 0);
      if (morning.getTime() > now.getTime()) {
        task.remind_at = normalizeTimestamp(morning);
      }
    }
  }

  return { task };
}

function parseLongNaturalText(text, now) {
  const lines = text
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 4 && line.length <= 260);
  const cuePattern =
    /提醒我|记一下|记录一下|记得|别忘|待办|要做|需在.+?(?:前|之前)|截止|之前交|前交/;
  const candidates = lines.filter((line) => cuePattern.test(line));

  if (candidates.length === 0) {
    return {
      tasks: [],
      questions: [
        "屏幕里文字较多，但没有找到明确的待办句。请只截取包含任务的那一段，或在句子里带上“提醒我 / 记一下 / 截止”。",
      ],
      warnings: [],
    };
  }

  const tasks = [];
  const questions = [];
  for (const candidate of candidates.slice(0, 10)) {
    const taskPhrase = candidate.replace(
      /^.{0,30}?(?=(?:请|麻烦)?(?:你)?(?:帮我)?(?:提醒我|记一下|记录一下|记得))/,
      "",
    );
    const parsed = parseLine(taskPhrase || candidate, now);
    if (parsed.task) tasks.push(parsed.task);
    else if (parsed.question) questions.push(parsed.question);
  }
  return {
    tasks,
    questions,
    warnings:
      candidates.length > 10
        ? ["待办句超过 10 条，已仅处理前面的 10 条。"]
        : [],
  };
}

function normalizePriority(value) {
  if (["高", "high", "urgent", "紧急"].includes(value)) return 1;
  if (["中", "medium"].includes(value)) return 5;
  if (["低", "low"].includes(value)) return 9;
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? Math.max(0, Math.min(9, Math.trunc(number))) : 0;
}

function parseExplicitTask(task, index) {
  const title = String(task.title ?? "").trim();
  if (!title) {
    return { error: `第 ${index + 1} 个任务缺少 title。` };
  }
  try {
    return {
      task: {
        title: title.slice(0, 300),
        due_at: normalizeTimestamp(task.due_at),
        remind_at: normalizeTimestamp(task.remind_at),
        priority: normalizePriority(task.priority),
        notes: task.notes ? String(task.notes).slice(0, 3000) : "",
        precision: "explicit",
      },
    };
  } catch (error) {
    return { error: `第 ${index + 1} 个任务：${error.message}` };
  }
}

export function parseCapture(payload, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const source = String(payload.source ?? "unknown");
  const tasks = [];
  const questions = [];
  const warnings = [];

  if (Array.isArray(payload.tasks)) {
    payload.tasks.forEach((task, index) => {
      const parsed = parseExplicitTask(task, index);
      if (parsed.task) {
        tasks.push({
          ...parsed.task,
          notes:
            parsed.task.notes ||
            `来源：${source}；由个人 Agent 捕获。`,
        });
      } else {
        questions.push(parsed.error);
      }
    });
  } else {
    const text = String(payload.text ?? "").trim();
    if (!text) {
      questions.push("没有收到可以记录的文字或任务内容。");
    } else if (text.length > 12000) {
      questions.push("输入内容过长，请拆分后重试。");
    } else {
      const looksLikeFullScreenOCR =
        text.length > 180 || text.split(/\r?\n/).length >= 5;
      const parsedTasks = [];
      if (looksLikeFullScreenOCR) {
        const longResult = parseLongNaturalText(text, now);
        parsedTasks.push(...longResult.tasks);
        questions.push(...longResult.questions);
        warnings.push(...longResult.warnings);
      } else {
        const parsed = parseLine(text, now);
        if (parsed.task) parsedTasks.push(parsed.task);
        else if (parsed.question) questions.push(parsed.question);
      }

      for (const task of parsedTasks) {
        tasks.push({
          ...task,
          notes: `来源：${source}；本地整理，未经云端模型处理。`,
        });
        if (task.precision === "unscheduled") {
          warnings.push("未识别到明确时间，已作为无日期提醒记录。");
        }
      }
    }
  }

  return { tasks, questions, warnings };
}
