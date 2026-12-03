import { addDays, formatLocalDate, parseLocalDate } from "./dates";
import type { RecurrenceRule } from "./types";

export function parseRecurrenceRule(raw: string | null | undefined): RecurrenceRule | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as Partial<RecurrenceRule>;
    if (
      !obj ||
      !["daily", "weekly", "weekdays", "monthly"].includes(String(obj.freq)) ||
      typeof obj.interval !== "number" ||
      obj.interval < 1
    ) {
      return null;
    }
    return {
      freq: obj.freq as RecurrenceRule["freq"],
      interval: Math.max(1, Math.min(365, Math.floor(obj.interval))),
      mode: obj.mode === "after_completion" ? "after_completion" : "scheduled",
      endDate: obj.endDate,
    };
  } catch {
    return null;
  }
}

export function computeNextOccurrence(
  rule: RecurrenceRule,
  baseScheduledDate: string | null,
  completedTodayIso: string
): string | null {
  const anchor =
    rule.mode === "after_completion" || !baseScheduledDate
      ? completedTodayIso
      : baseScheduledDate;

  let nextIso: string;

  if (rule.freq === "daily") {
    nextIso = addDays(anchor, rule.interval);
  } else if (rule.freq === "weekly") {
    nextIso = addDays(anchor, 7 * rule.interval);
  } else if (rule.freq === "weekdays") {
    let dt = parseLocalDate(anchor);
    let remaining = rule.interval;
    while (remaining > 0) {
      dt.setDate(dt.getDate() + 1);
      const day = dt.getDay();
      if (day !== 0 && day !== 6) remaining -= 1;
    }
    nextIso = formatLocalDate(dt);
  } else {
    // monthly
    const dt = parseLocalDate(anchor);
    const targetDay = dt.getDate();
    dt.setDate(1);
    dt.setMonth(dt.getMonth() + rule.interval);
    const maxDay = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
    dt.setDate(Math.min(targetDay, maxDay));
    nextIso = formatLocalDate(dt);
  }

  if (rule.endDate && nextIso > rule.endDate) return null;
  return nextIso;
}

export function formatRecurrenceLabel(raw: string | null | undefined): string {
  const rule = parseRecurrenceRule(raw);
  if (!rule) return "";
  if (rule.freq === "weekdays") return "Weekdays";
  if (rule.interval === 1) {
    return rule.freq.charAt(0).toUpperCase() + rule.freq.slice(1);
  }
  const unit =
    rule.freq === "daily" ? "days" : rule.freq === "weekly" ? "weeks" : "months";
  return `Every ${rule.interval} ${unit}`;
}
