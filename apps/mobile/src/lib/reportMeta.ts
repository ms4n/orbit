import type { Report, ReportPriority, ReportStatus, ReportType, ReportUser } from "@orbit/shared";
import type { IconName } from "../components/icons/Icon";
import type { OrbitTheme } from "../theme/tokens";

type PaletteKey = keyof OrbitTheme["palette"];

/** Port of web `reportTypeMeta.ts`: one icon and tint per item type. */
export const TYPE_META: Record<
  ReportType,
  { icon: IconName; color: PaletteKey; one: string; shortMany: string; newLabel: string; noun: string }
> = {
  bug: { icon: "Bug", color: "red", one: "Bug report", shortMany: "Bugs", newLabel: "New Bug Report", noun: "bug reports" },
  feature: {
    icon: "Lightbulb",
    color: "yellow",
    one: "Feature request",
    shortMany: "Features",
    newLabel: "New Feature Request",
    noun: "feature requests",
  },
  task: { icon: "ListChecks", color: "blue", one: "Work item", shortMany: "Work", newLabel: "New Work Item", noun: "work items" },
};

export const STATUS_ORDER: ReportStatus[] = ["new", "in_progress", "done"];

export const PRIORITY_ORDER: ReportPriority[] = ["urgent", "high", "medium", "low"];

export function capitalize(s: string | number | null | undefined): string {
  const str = typeof s === "string" ? s : s == null ? "" : String(s);
  return str ? str[0]!.toUpperCase() + str.slice(1) : str;
}

export function checklistCount(md: string): { done: number; total: number } {
  const all = md.match(/^\s*[-*] \[( |x|X)\]/gm) ?? [];
  return { done: all.filter((m) => /\[(x|X)\]/.test(m)).length, total: all.length };
}

export function attachmentCount(md: string): number {
  return (md.match(/!\[[^\]]*\]\([^)]+\)/g) ?? []).length;
}

export function userName(email: string, users: ReportUser[]): string {
  const u = users.find((x) => x.email.toLowerCase() === email.toLowerCase());
  return u?.name || email.split("@")[0] || email;
}

export function daysSince(iso: string): number {
  const ms = Date.now() - Date.parse(iso);
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86400000)) : 0;
}

/** "20 Dec 2026, 12:00 AM IST", the format the web timeline prints. */
export function formatIst(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    const date = d.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    });
    const time = d
      .toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
        timeZone: "Asia/Kolkata",
      })
      .replace(/ /g, " ");
    return `${date}, ${time} IST`;
  } catch {
    return d.toLocaleString();
  }
}

/** Markdown export used by "Copy as markdown" on the report sheet. */
export function reportToMarkdown(r: Report): string {
  const parts = [`# #${r.number} ${r.title}`, "", r.body.trim()];
  for (const p of r.pages) {
    parts.push("", `## ${p.title}`, "", p.body.trim());
  }
  return parts.join("\n").trim() + "\n";
}
