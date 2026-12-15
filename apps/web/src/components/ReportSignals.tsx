import { REPORT_STALE_DAYS, isReportStale, type ReportStatus } from "@orbit/shared";
import { cn } from "./ui";
import { CalendarDays, HelpCircle, Hourglass } from "./ui/Icon";

/**
 * Quiet signals on a report: waiting on the reporter, a target pickup window,
 * and a whisper when it has sat in New untouched. Shared by the board cards,
 * the public board and the public report page so they read the same everywhere.
 */

const base =
  "inline-flex items-center gap-1 h-[18px] rounded-full text-[11px] leading-none font-medium whitespace-nowrap select-none";

/** Warm amber tint, from the P2 token: noticeable, never loud. */
export const NEEDS_INFO_STYLE = {
  color: "color-mix(in srgb, var(--p2-high) 82%, var(--text-primary))",
  backgroundColor: "color-mix(in srgb, var(--p2-high) 12%, transparent)",
} as const;

export function NeedsInfoPill({ className, title }: { className?: string; title?: string }) {
  return (
    <span
      className={cn(base, "shrink-0 px-1.5", className)}
      style={NEEDS_INFO_STYLE}
      title={title ?? "Waiting on more information from the reporter"}
    >
      <HelpCircle className="w-3 h-3 shrink-0" strokeWidth={1.75} />
      Needs info
    </span>
  );
}

export function TargetChip({ target, className }: { target: string; className?: string }) {
  return (
    <span
      className={cn(base, "min-w-0 max-w-full sm:max-w-[200px] px-1.5 border border-[var(--border-hairline)] text-[var(--text-secondary)]", className)}
      title={`Target: ${target}`}
    >
      <CalendarDays className="w-3 h-3 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} />
      <span className="truncate">{target}</span>
    </span>
  );
}

/** Whole days since the last change. */
function idleDays(updatedAt: string, nowMs = Date.now()): number {
  return Math.max(REPORT_STALE_DAYS, Math.floor((nowMs - Date.parse(updatedAt)) / 86_400_000));
}

export function StaleCue({ updatedAt, className }: { updatedAt: string; className?: string }) {
  const days = idleDays(updatedAt);
  return (
    <span
      className={cn(base, "shrink-0 px-0.5", className)}
      style={{ color: "color-mix(in srgb, var(--p2-high) 45%, var(--text-tertiary))" }}
      title={`Untouched in New for ${days} days`}
      aria-label={`Stale: untouched in New for ${days} days`}
    >
      <Hourglass className="w-3 h-3 shrink-0" strokeWidth={1.75} />
      <span className="tabular-nums">{days}d</span>
    </span>
  );
}

/**
 * The row of signals for a card. Renders nothing when there is nothing to say,
 * so cards without signals keep their height.
 */
export function ReportSignals({
  report,
  showStale = true,
  className,
}: {
  report: { status: ReportStatus; needsInfo?: boolean; target?: string | null; updatedAt: string };
  /** The public board leaves the internal stale cue out. */
  showStale?: boolean;
  className?: string;
}) {
  const stale = showStale && isReportStale(report);
  const target = report.target?.trim();
  if (!report.needsInfo && !target && !stale) return null;
  return (
    // Wraps onto a second neat line on a narrow card instead of clipping mid-word.
    <div className={cn("flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0", className)}>
      {report.needsInfo && <NeedsInfoPill />}
      {target && <TargetChip target={target} />}
      {stale && <StaleCue updatedAt={report.updatedAt} />}
    </div>
  );
}
