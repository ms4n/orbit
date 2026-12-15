import { useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import {
  REPORT_STATUSES,
  REPORT_STATUS_LABELS,
  REPORT_TYPE_LABELS,
  type PublicReport,
  type ReportType,
} from "@orbit/shared";
import { Badge, BottomSheet, Button, FloatingPanel, ProgressiveBlurBackdrop, StickyBlurHeader, TaskSheet, cn } from "../../components/ui";
import { X } from "../../components/ui/Icon";
import { MarkdownView } from "../../components/editor/MarkdownView";
import { useTheme } from "../../hooks/useTheme";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { fetchPublicReports } from "../../lib/reportsApi";
import { cssColor } from "../../lib/colors";
import { ReportTimeline } from "../../components/ReportTimeline";
import { ReportSheet } from "../../components/ReportSheet";

const PRIORITY_TONE = { urgent: "urgent", high: "high", medium: "neutral", low: "neutral" } as const;
const chip =
  "shrink-0 inline-flex items-center gap-1.5 h-7 max-md:h-8 px-2.5 rounded-full text-[12.5px] max-md:text-[13px] font-medium leading-none cursor-pointer transition-colors duration-150 select-none";
const chipOff = "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]";

function ReportBody({ report, onClose, sheet }: { report: PublicReport; onClose: () => void; sheet: boolean }) {
  return (
    <>
      <div className={sheet ? "shrink-0 pl-5 pr-2.5 pb-1" : "progressive-blur-top pl-6 pr-3 py-3"}>
        {!sheet && <ProgressiveBlurBackdrop direction="top" />}
        <div className="relative z-20 flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-1.5 text-[12px] text-[var(--text-tertiary)]">
            <span className="tabular-nums">#{report.number}</span>
            <span>·</span>
            <span className="truncate">{REPORT_TYPE_LABELS[report.type].one}</span>
          </div>
          <Button variant="ghost" size={sheet ? "touch" : "icon"} onClick={onClose} aria-label="Close">
            <X className={sheet ? "w-5 h-5" : "w-4 h-4"} strokeWidth={1.5} />
          </Button>
        </div>
      </div>
      {/* Over the board on wide screens: a readable column centred in the sheet. */}
      <div
        className={cn(
          "flex-1 overflow-y-auto pb-10 space-y-3",
          sheet ? "px-5 overscroll-contain" : "px-6 md:px-12 [&>*]:max-w-[760px] [&>*]:mx-auto"
        )}
      >
        <h2 className="text-[17px] max-md:text-[19px] leading-[1.35] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
          {report.title}
        </h2>
        <div className="flex flex-wrap items-center gap-1.5 orbit-meta text-[var(--text-tertiary)]">
          <Badge tone={report.status === "done" ? "success" : report.status === "in_progress" ? "accent" : "neutral"}>
            {REPORT_STATUS_LABELS[report.status]}
          </Badge>
          {report.priority && (
            <Badge tone={PRIORITY_TONE[report.priority]} className="capitalize">
              {report.priority}
            </Badge>
          )}
          {report.project && (
            <span className="inline-flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: cssColor(report.project.color) }} />
              {report.project.name}
            </span>
          )}
        </div>
        <ReportTimeline report={report} />
        <div className="pt-1 border-t border-[var(--border-hairline)]">
          {report.body.trim() ? (
            <MarkdownView markdown={report.body} />
          ) : (
            <p className="pt-3 orbit-meta text-[var(--text-tertiary)]">No details.</p>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * In the Works, the public board (/board): bug reports and feature requests from the
 * projects marked public, read-only, for anyone with the link.
 */
export function PublicBoardPage() {
  useTheme();
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const query = useQuery({ queryKey: ["orbit", "public-board"], queryFn: fetchPublicReports, refetchInterval: 60_000 });
  const reports = useMemo(() => query.data?.reports ?? [], [query.data?.reports]);
  const projects = query.data?.projects ?? [];

  const params = new URLSearchParams(window.location.search);
  const [type, setType] = useState<ReportType>(params.get("type") === "feature" ? "feature" : "bug");
  const [project, setProject] = useState<string | null>(null);
  const [openNumber, setOpenNumber] = useState<number | null>(() => Number(params.get("n")) || null);

  // Keep the address shareable: /board?type=feature&n=12
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("type", type);
    if (openNumber) url.searchParams.set("n", String(openNumber));
    else url.searchParams.delete("n");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, [type, openNumber]);

  useEffect(() => {
    document.title = "In the Works · Orbit";
  }, []);

  const ofType = reports.filter((r) => r.type === type);
  const shown = ofType.filter((r) => !project || r.project?.name === project);
  const open = reports.find((r) => r.number === openNumber) ?? null;
  useEffect(() => {
    if (open && open.type !== type) setType(open.type);
  }, [open, type]);

  const panel = open ? <ReportBody report={open} onClose={() => setOpenNumber(null)} sheet={!isDesktop} /> : null;

  return (
      <div className="h-full flex md:gap-2 md:p-2 surface-z0 overflow-hidden">
        <TaskSheet>
          <StickyBlurHeader innerClassName="max-w-[1180px]">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex items-center gap-2.5">
                <img src="/icons/orbit-logo-64.png" alt="" width={22} height={22} className="w-[22px] h-[22px] shrink-0" draggable={false} />
                <h1 className="orbit-view-title truncate">In the Works</h1>
              </div>
            </div>
            <div className="mt-2.5 -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {(["bug", "feature"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={type === t}
                  onClick={() => {
                    setType(t);
                    setOpenNumber(null);
                  }}
                  className={cn(chip, type === t ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]" : chipOff)}
                >
                  {REPORT_TYPE_LABELS[t].many}
                  <span className="tabular-nums opacity-60">{reports.filter((r) => r.type === t).length}</span>
                </button>
              ))}
              {projects.length > 1 && <span aria-hidden className="shrink-0 w-px h-4 bg-[var(--border-hairline)] mx-0.5" />}
              {projects.length > 1 &&
                projects.map((p) => {
                  const on = project === p.name;
                  const color = cssColor(p.color);
                  return (
                    <button
                      key={p.name}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setProject(on ? null : p.name)}
                      className={cn(chip, !on && chipOff)}
                      style={on ? { color, backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)` } : undefined}
                    >
                      <span aria-hidden className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
                      {p.name}
                    </button>
                  );
                })}
            </div>
          </StickyBlurHeader>

          {query.isLoading ? (
            <p className="py-14 text-center orbit-meta text-[var(--text-tertiary)]">Loading…</p>
          ) : query.error ? (
            <p className="py-14 text-center text-[14px] text-[var(--text-secondary)]">Couldn&apos;t load the board. Try again in a moment.</p>
          ) : (
            <div className="max-w-[1180px] mx-auto px-3 sm:px-6 pb-16 grid md:grid-cols-[repeat(3,minmax(232px,1fr))] md:overflow-x-auto gap-3 max-md:flex max-md:items-start max-md:overflow-x-auto max-md:snap-x max-md:snap-mandatory max-md:scroll-px-3 sm:max-md:scroll-px-6 max-md:[scrollbar-width:none]">
              {REPORT_STATUSES.map((status) => {
                const items = shown.filter((r) => r.status === status);
                return (
                  <section
                    key={status}
                    aria-label={REPORT_STATUS_LABELS[status]}
                    className="flex flex-col min-h-[160px] rounded-[calc(var(--radius-row)+6px)] p-1.5 bg-[var(--bg-canvas)] max-md:snap-start max-md:snap-always max-md:shrink-0 max-md:w-[82vw]"
                  >
                    <header className="flex items-center justify-between px-2 pt-0.5 pb-2">
                      <span className="orbit-section-header text-[var(--text-secondary)]">{REPORT_STATUS_LABELS[status]}</span>
                      <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{items.length}</span>
                    </header>
                    <div className="flex-1 space-y-2">
                      {items.map((r) => (
                        <button
                          key={r.number}
                          type="button"
                          onClick={() => setOpenNumber(openNumber === r.number ? null : r.number)}
                          className={cn(
                            "w-full text-left rounded-[var(--radius-row)] p-3 bg-[var(--bg-surface)] border space-y-2 cursor-pointer",
                            openNumber === r.number
                              ? "border-[color-mix(in_srgb,var(--text-primary)_22%,transparent)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--text-primary)_5%,transparent)]"
                              : "border-[var(--border-hairline)] hover:border-[var(--border-strong)]"
                          )}
                        >
                          <div className="flex items-start gap-2">
                            <span className="orbit-task-title text-[var(--text-primary)] line-clamp-3 flex-1 min-w-0">{r.title}</span>
                            {(r.priority === "urgent" || r.priority === "high") && (
                              <Badge tone={PRIORITY_TONE[r.priority]} className="capitalize mt-0.5">
                                {r.priority}
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-2 min-w-0 orbit-meta text-[var(--text-tertiary)]">
                            <span className="tabular-nums shrink-0">#{r.number}</span>
                            {r.project && (
                              <span className="min-w-0 inline-flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: cssColor(r.project.color) }} />
                                <span className="truncate">{r.project.name}</span>
                              </span>
                            )}
                          </div>
                        </button>
                      ))}
                      {items.length === 0 && (
                        <p className="px-2 py-6 text-center orbit-meta text-[var(--text-tertiary)]">Nothing here.</p>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </TaskSheet>

        <AnimatePresence initial={false}>
          {panel && !isDesktop && (
            <BottomSheet key="report-sheet" label="Report" onClose={() => setOpenNumber(null)}>
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{panel}</div>
            </BottomSheet>
          )}
        </AnimatePresence>
        {isDesktop && (
          <ReportSheet
            open={!!panel}
            label={open ? `#${open.number} ${open.title}` : "Report"}
            pinned={false}
            onClose={() => setOpenNumber(null)}
          >
            <FloatingPanel aria-label="Report" className="flex-1 h-full rounded-[12px] flex flex-col overflow-hidden">
              {panel}
            </FloatingPanel>
          </ReportSheet>
        )}
      </div>
  );
}
