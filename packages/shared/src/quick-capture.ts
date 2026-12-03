import { addDays, formatLocalDate, getLocalToday, parseLocalDate } from "./dates";
import type { ParsedQuickCapture, QuickCaptureToken, TaskPriority } from "./types";

const WEEKDAY_MAP: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

const MONTH_MAP: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

function resolveWeekday(targetDay: number, todayIso: string, forceNextWeek: boolean): string {
  const today = parseLocalDate(todayIso);
  const currentDay = today.getDay();
  let delta = (targetDay - currentDay + 7) % 7;
  if (delta === 0) delta = 7;
  if (forceNextWeek && delta < 7) {
    // "next mon" means the Monday of next calendar week (or +7 if already next week)
    const daysUntilNextMonday = currentDay === 0 ? 1 : 8 - currentDay;
    const offsetFromMon = targetDay === 0 ? 6 : targetDay - 1;
    delta = daysUntilNextMonday + offsetFromMon;
  }
  return addDays(todayIso, delta);
}

function resolveMonthDay(monthIdx: number, dayNum: number, todayIso: string): string | null {
  if (dayNum < 1 || dayNum > 31) return null;
  const today = parseLocalDate(todayIso);
  let year = today.getFullYear();
  let candidate = new Date(year, monthIdx, dayNum);
  // Guard against invalid calendar dates like Feb 30
  if (candidate.getMonth() !== monthIdx || candidate.getDate() !== dayNum) return null;
  if (formatLocalDate(candidate) < todayIso) {
    year += 1;
    candidate = new Date(year, monthIdx, dayNum);
  }
  return formatLocalDate(candidate);
}

function resolveDateExpression(expr: string, todayIso: string): string | null {
  const lower = expr.trim().toLowerCase();
  if (/^\d{4}-\d{2}-\d{2}$/.test(lower)) return lower;
  if (lower === "today" || lower === "tod") return todayIso;
  if (lower === "tomorrow" || lower === "tom") return addDays(todayIso, 1);

  const inDays = lower.match(/^in\s+(\d+)\s*d(?:ays?)?$/);
  if (inDays) {
    return addDays(todayIso, Number(inDays[1]));
  }

  const nextDay = lower.match(/^next\s+([a-z]+)$/);
  if (nextDay && nextDay[1] && nextDay[1] in WEEKDAY_MAP) {
    return resolveWeekday(WEEKDAY_MAP[nextDay[1]]!, todayIso, true);
  }

  if (lower in WEEKDAY_MAP) {
    return resolveWeekday(WEEKDAY_MAP[lower]!, todayIso, false);
  }

  const monthFirst = lower.match(/^([a-z]{3,9})\s+(\d{1,2})$/);
  if (monthFirst && monthFirst[1] && monthFirst[1] in MONTH_MAP) {
    return resolveMonthDay(MONTH_MAP[monthFirst[1]]!, Number(monthFirst[2]), todayIso);
  }

  return null;
}

interface CandidateMatch {
  start: number;
  end: number;
  token: Omit<QuickCaptureToken, "id">;
}

/**
 * Deterministic, zero-latency client-side parser for Orbit Quick Capture.
 * Supports:
 *   #project, @label, p1-p4, !waiting, 10m/30m/2h,
 *   due:<date>, today, tom/tomorrow, mon-sun, next mon, in 3d, Dec 12.
 * Ambiguous words stay untouched in the title; dismissed token IDs are skipped.
 */
export function parseQuickCapture(
  input: string,
  options?: {
    todayIso?: string;
    dismissedTokenIds?: Set<string>;
  }
): ParsedQuickCapture {
  const todayIso = options?.todayIso ?? getLocalToday();
  const dismissed = options?.dismissedTokenIds ?? new Set<string>();
  const matches: CandidateMatch[] = [];

  const overlaps = (start: number, end: number) =>
    matches.some((m) => start < m.end && end > m.start);

  const scan = (
    regex: RegExp,
    build: (m: RegExpExecArray) => Omit<QuickCaptureToken, "id"> | null
  ) => {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(input)) !== null) {
      const start = m.index;
      const end = m.index + m[0].length;
      if (overlaps(start, end)) continue;
      const token = build(m);
      if (token) {
        matches.push({ start, end, token });
      }
    }
  };

  // 1. Explicit deadline: due:fri | due:2026-12-15 | due:tomorrow
  scan(/(?:^|\s)(due:([^\s]+))(?=\s|$)/gi, (m) => {
    const raw = m[1]!;
    const expr = m[2]!;
    const resolved = resolveDateExpression(expr, todayIso);
    if (!resolved) return null;
    const offset = m[0].indexOf(raw);
    return {
      kind: "deadline",
      raw,
      label: `Due ${resolved}`,
      value: resolved,
      start: m.index + offset,
      end: m.index + offset + raw.length,
    };
  });

  // 2. Waiting status: !waiting
  scan(/(?:^|\s)(!waiting)(?=\s|$)/gi, (m) => {
    const raw = m[1]!;
    const offset = m[0].indexOf(raw);
    return {
      kind: "waiting",
      raw,
      label: "Waiting",
      value: "waiting",
      start: m.index + offset,
      end: m.index + offset + raw.length,
    };
  });

  // 3. Project: #ops (first one wins)
  scan(/(?:^|\s)(#([a-zA-Z0-9_-]{1,50}))(?=\s|$)/g, (m) => {
    const raw = m[1]!;
    const name = m[2]!;
    const offset = m[0].indexOf(raw);
    return {
      kind: "project",
      raw,
      label: `#${name}`,
      value: name,
      start: m.index + offset,
      end: m.index + offset + raw.length,
    };
  });

  // 4. Labels: @followup
  scan(/(?:^|\s)(@([a-zA-Z0-9_-]{1,50}))(?=\s|$)/g, (m) => {
    const raw = m[1]!;
    const name = m[2]!;
    const offset = m[0].indexOf(raw);
    return {
      kind: "label",
      raw,
      label: `@${name}`,
      value: name,
      start: m.index + offset,
      end: m.index + offset + raw.length,
    };
  });

  // 5. Priority: p1 - p4
  scan(/(?:^|\s)(p([1-4]))(?=\s|$)/gi, (m) => {
    const raw = m[1]!;
    const num = Number(m[2]) as TaskPriority;
    const offset = m[0].indexOf(raw);
    return {
      kind: "priority",
      raw,
      label: `P${num}`,
      value: num,
      start: m.index + offset,
      end: m.index + offset + raw.length,
    };
  });

  // 6. Duration: 10m, 30m, 2h, 1.5h
  scan(/(?:^|\s)((\d+(?:\.\d+)?)(m|min|mins|h|hr|hrs))(?=\s|$)/gi, (m) => {
    const raw = m[1]!;
    const amount = Number(m[2]);
    const unit = m[3]!.toLowerCase();
    const minutes = unit.startsWith("h") ? Math.round(amount * 60) : Math.round(amount);
    if (minutes <= 0 || minutes > 1440) return null;
    const offset = m[0].indexOf(raw);
    return {
      kind: "duration",
      raw,
      label: minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`,
      value: minutes,
      start: m.index + offset,
      end: m.index + offset + raw.length,
    };
  });

  // 7. Scheduled Date: in 3d | next mon | Dec 12 | today | tom/tomorrow | mon-sun
  scan(
    /(?:^|\s)((?:in\s+\d+\s*d(?:ays?)?)|(?:next\s+(?:sun|sunday|mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday))|(?:(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\s+\d{1,2})|(?:today|tomorrow|tom|sun|sunday|mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday))(?=\s|$)/gi,
    (m) => {
      const raw = m[1]!;
      const resolved = resolveDateExpression(raw, todayIso);
      if (!resolved) return null;
      const offset = m[0].indexOf(raw);
      return {
        kind: "scheduledDate",
        raw,
        label: resolved === todayIso ? "Today" : resolved,
        value: resolved,
        start: m.index + offset,
        end: m.index + offset + raw.length,
      };
    }
  );

  // Sort matches left-to-right and assign deterministic IDs
  matches.sort((a, b) => a.start - b.start);

  const tokens: QuickCaptureToken[] = [];
  let projectQuery: string | null = null;
  const labelNames: string[] = [];
  let priority: TaskPriority | null = null;
  let scheduledDate: string | null = null;
  let deadline: string | null = null;
  let estimatedMinutes: number | null = null;
  let status: "open" | "waiting" = "open";

  const activeRanges: Array<{ start: number; end: number }> = [];

  for (const m of matches) {
    const id = `${m.token.kind}:${m.token.raw.toLowerCase()}:${m.start}`;
    if (dismissed.has(id)) continue;

    // Enforce single-value fields (first match wins)
    if (m.token.kind === "project" && projectQuery !== null) continue;
    if (m.token.kind === "priority" && priority !== null) continue;
    if (m.token.kind === "scheduledDate" && scheduledDate !== null) continue;
    if (m.token.kind === "deadline" && deadline !== null) continue;
    if (m.token.kind === "duration" && estimatedMinutes !== null) continue;

    const fullToken: QuickCaptureToken = { id, ...m.token };
    tokens.push(fullToken);
    activeRanges.push({ start: m.token.start, end: m.token.end });

    switch (fullToken.kind) {
      case "project":
        projectQuery = String(fullToken.value);
        break;
      case "label": {
        const val = String(fullToken.value);
        if (!labelNames.some((l) => l.toLowerCase() === val.toLowerCase())) {
          labelNames.push(val);
        }
        break;
      }
      case "priority":
        priority = fullToken.value as TaskPriority;
        break;
      case "scheduledDate":
        scheduledDate = String(fullToken.value);
        break;
      case "deadline":
        deadline = String(fullToken.value);
        break;
      case "duration":
        estimatedMinutes = Number(fullToken.value);
        break;
      case "waiting":
        status = "waiting";
        break;
    }
  }

  // Strip active token ranges from title and normalize spacing
  let title = "";
  let cursor = 0;
  for (const r of activeRanges) {
    title += input.slice(cursor, r.start);
    cursor = r.end;
  }
  title += input.slice(cursor);
  title = title.replace(/\s+/g, " ").trim();

  return {
    title,
    projectQuery,
    labelNames,
    priority,
    scheduledDate,
    deadline,
    estimatedMinutes,
    status,
    tokens,
  };
}
