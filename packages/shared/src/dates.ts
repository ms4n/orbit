/**
 * Timezone-safe local ISO date utilities ('YYYY-MM-DD').
 * Dates are never converted through UTC midnight to prevent off-by-one shifts.
 */

export function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getLocalToday(now: Date = new Date()): string {
  return formatLocalDate(now);
}

export function parseLocalDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

export function addDays(iso: string, days: number): string {
  const dt = parseLocalDate(iso);
  dt.setDate(dt.getDate() + days);
  return formatLocalDate(dt);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = parseLocalDate(fromIso);
  const b = parseLocalDate(toIso);
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86_400_000);
}

export function isWithinNext48Hours(deadlineIso: string | null, todayIso: string): boolean {
  if (!deadlineIso) return false;
  const diff = daysBetween(todayIso, deadlineIso);
  return diff >= 0 && diff <= 2;
}

export function isOverdue(dateIso: string | null, todayIso: string): boolean {
  if (!dateIso) return false;
  return dateIso < todayIso;
}

export type UpcomingBucket = "tomorrow" | "this_week" | "next_week" | "later";

export function classifyUpcomingBucket(dateIso: string, todayIso: string): UpcomingBucket | null {
  const diff = daysBetween(todayIso, dateIso);
  if (diff <= 0) return null;
  if (diff === 1) return "tomorrow";

  const today = parseLocalDate(todayIso);
  // Days remaining until Sunday (end of current week, Mon-Sun)
  const dayOfWeek = today.getDay(); // 0=Sun, 1=Mon..6=Sat
  const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;

  if (diff <= Math.max(daysUntilSunday, 1)) return "this_week";
  if (diff <= daysUntilSunday + 7) return "next_week";
  return "later";
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function formatFriendlyDate(iso: string | null, todayIso: string): string {
  if (!iso) return "";
  const diff = daysBetween(todayIso, iso);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  const dt = parseLocalDate(iso);
  if (diff > 1 && diff <= 6) {
    return DAYS_SHORT[dt.getDay()] ?? iso;
  }
  const sameYear = dt.getFullYear() === parseLocalDate(todayIso).getFullYear();
  const base = `${MONTHS_SHORT[dt.getMonth()]} ${dt.getDate()}`;
  return sameYear ? base : `${base}, ${dt.getFullYear()}`;
}

export function formatDuration(minutes: number | null): string {
  if (!minutes) return "";
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}
