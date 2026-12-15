import { reportTimeline, type ReportStatus, type ReportStatusEvent, type ReportType } from "@orbit/shared";
import { cn } from "./ui";

const IST = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** "15 Dec 2026, 7:42 pm IST" */
export function formatIST(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${IST.format(d).replace(/\b(am|pm)\b/i, (m) => m.toUpperCase())} IST`;
}

const DOT: Record<ReportStatus, string> = {
  new: "var(--text-tertiary)",
  in_progress: "var(--accent-primary)",
  done: "var(--status-success)",
};

/** The first entry is when it was reported; later ones are moves, backwards included. */
function label(event: ReportStatusEvent, index: number, previous: ReportStatus | null, type: ReportType): string {
  if (index === 0) return type === "bug" ? "Reported" : "Requested";
  if (event.status === "new") return "Moved back to New";
  if (event.status === "in_progress") return previous === "done" ? "Reopened" : "Moved to In progress";
  return "Done";
}

/**
 * When a report was reported or requested, and when it moved between stages,
 * in IST. Shown in the report sheet and on In the Works.
 */
export function ReportTimeline({
  report,
  className,
}: {
  report: { type: ReportType; status: ReportStatus; createdAt: string; statusChangedAt?: string; timeline?: ReportStatusEvent[] };
  className?: string;
}) {
  const events = reportTimeline(report);
  return (
    <ol className={cn("relative space-y-2", className)} aria-label="Timeline">
      {events.map((event, i) => (
        <li key={`${event.status}-${event.at}`} className="relative flex items-start gap-2.5 pl-0.5">
          {/* The line down to the next stage. */}
          {i < events.length - 1 && (
            <span className="absolute left-[5.5px] top-[14px] -bottom-[10px] w-px bg-[var(--border-hairline)]" aria-hidden="true" />
          )}
          <span
            className="relative mt-[5px] w-[9px] h-[9px] shrink-0 rounded-full ring-2 ring-[var(--bg-surface)]"
            style={{ backgroundColor: DOT[event.status] }}
            aria-hidden="true"
          />
          <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[12.5px] leading-[1.45]">
            <span className="font-medium text-[var(--text-primary)]">{label(event, i, i > 0 ? events[i - 1]!.status : null, report.type)}</span>
            <time dateTime={event.at} className="tabular-nums text-[var(--text-tertiary)]">
              {formatIST(event.at)}
            </time>
          </div>
        </li>
      ))}
    </ol>
  );
}
