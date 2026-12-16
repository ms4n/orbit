import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { useQuery } from "@tanstack/react-query";
import {
  REPORT_STATUSES,
  REPORT_STATUS_LABELS,
  REPORT_TYPE_LABELS,
  type PublicReport,
  type ReportStatus,
  type ReportType,
} from "@orbit/shared";
import {
  Badge,
  BottomSheet,
  Button,
  FloatingPanel,
  ProgressiveBlurBackdrop,
  Segmented,
  StickyBlurHeader,
  TaskSheet,
  cn,
} from "../../components/ui";
import { X } from "../../components/ui/Icon";
import { useTheme } from "../../hooks/useTheme";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { fetchPublicReports } from "../../lib/reportsApi";
import { cssColor } from "../../lib/colors";
import { ReportSheet } from "../../components/ReportSheet";
import { ReportSignals } from "../../components/ReportSignals";
import { CopyLinkButton, PublicReportContent, PublicReportLabel } from "./PublicReportView";
import { haptic } from "../../lib/haptics";

const PRIORITY_TONE = { urgent: "urgent", high: "high", medium: "neutral", low: "neutral" } as const;
const chip =
  "shrink-0 inline-flex items-center gap-1.5 h-7 max-md:h-9 px-2.5 max-md:px-3.5 rounded-full text-[12.5px] max-md:text-[13.5px] font-medium leading-none whitespace-nowrap cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent] max-md:snap-start max-md:active:scale-[0.97] motion-reduce:active:scale-100 transition-[color,background-color,transform] duration-150 select-none";
const chipOff = "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]";

function ReportBody({
  report,
  tab,
  onTab,
  onClose,
  sheet,
}: {
  report: PublicReport;
  /** The tab in the address (?tab=), or null for the pinned one. */
  tab: string | null;
  onTab: (id: string | null) => void;
  onClose: () => void;
  sheet: boolean;
}) {
  return (
    <>
      <div className={sheet ? "shrink-0 pl-5 pr-2.5 pb-1" : "progressive-blur-top pl-6 pr-3 py-3"}>
        {!sheet && <ProgressiveBlurBackdrop direction="top" />}
        <div className="relative z-20 flex items-center justify-between gap-2">
          <PublicReportLabel report={report} />
          <div className="shrink-0 flex items-center gap-1">
            <CopyLinkButton number={report.number} touch={sheet} />
            <Button variant="ghost" size={sheet ? "touch" : "icon"} onClick={onClose} aria-label="Close">
              <X className={sheet ? "w-5 h-5" : "w-4 h-4"} strokeWidth={1.5} />
            </Button>
          </div>
        </div>
      </div>
      {/* Over the board on wide screens: a readable column centred in the sheet. */}
      <div
        className={cn(
          "flex-1 overflow-y-auto space-y-3",
          // Phones: the last lines scroll clear of the home indicator.
          sheet
            ? "px-5 pb-[calc(2.5rem+env(safe-area-inset-bottom))] overscroll-contain [-webkit-overflow-scrolling:touch]"
            : "pb-10 px-6 md:px-12 [&>*]:max-w-[760px] [&>*]:mx-auto"
        )}
      >
        <PublicReportContent report={report} tab={tab} onTab={onTab} dropdown={sheet} />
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
  return <PublicBoard />;
}

/**
 * The board itself. `embedded` shows it inside the app (the Roadmap view): the
 * app's shell, theme and address stay the app's, and `header` replaces the logo and title.
 */
export function PublicBoard({ embedded = false, header }: { embedded?: boolean; header?: ReactNode }) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  /** Phones: the one stage on screen. */
  const [stage, setStage] = useState<ReportStatus>("new");
  const query = useQuery({ queryKey: ["orbit", "public-board"], queryFn: fetchPublicReports, refetchInterval: 60_000 });
  const reports = useMemo(() => query.data?.reports ?? [], [query.data?.reports]);
  const projects = query.data?.projects ?? [];

  const params = new URLSearchParams(embedded ? "" : window.location.search);
  const [type, setType] = useState<ReportType>(params.get("type") === "feature" ? "feature" : "bug");
  const [project, setProject] = useState<string | null>(null);
  const [openNumber, setOpenNumber] = useState<number | null>(() => Number(params.get("n")) || null);
  /** The open report's tab, or null for its pinned one. */
  const [openTab, setOpenTab] = useState<string | null>(() => (params.get("n") && params.get("tab")) || null);
  const openReport = (n: number | null) => {
    setOpenNumber(n);
    setOpenTab(null);
  };

  // Keep the address shareable: /board?type=feature&n=12 (&tab=<page id> on another tab)
  useEffect(() => {
    if (embedded) return;
    const url = new URL(window.location.href);
    url.searchParams.set("type", type);
    if (openNumber) url.searchParams.set("n", String(openNumber));
    else url.searchParams.delete("n");
    if (openNumber && openTab) url.searchParams.set("tab", openTab);
    else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, [embedded, type, openNumber, openTab]);

  useEffect(() => {
    if (!embedded) document.title = "In the Works · Orbit";
  }, [embedded]);

  const ofType = reports.filter((r) => r.type === type);
  const shown = ofType.filter((r) => !project || r.project?.name === project);
  const open = reports.find((r) => r.number === openNumber) ?? null;
  useEffect(() => {
    if (open && open.type !== type) setType(open.type);
  }, [open, type]);

  const panel = open ? (
    <ReportBody
      key={open.number}
      report={open}
      tab={openTab}
      onTab={setOpenTab}
      onClose={() => openReport(null)}
      sheet={!isDesktop}
    />
  ) : null;

  const board = (
      <>
        {/* Embedded in the app (Roadmap) the phone dock floats over it; /board has none. */}
        <TaskSheet bottomMist={embedded ? "dock" : "subtle"}>
          <StickyBlurHeader innerClassName="max-w-[1180px]">
            {header ?? (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-center gap-2.5">
                  <img src="/icons/orbit-logo-64.png" alt="" width={22} height={22} className="w-[22px] h-[22px] shrink-0" draggable={false} />
                  <h1 className="orbit-view-title truncate">In the Works</h1>
                </div>
              </div>
            )}
            {/* Phones: the strip runs edge to edge with a soft fade at the right, so it reads as scrollable. */}
            <div className="mt-2.5 max-md:mt-3 -mx-1 max-md:-mx-4 flex items-center gap-1.5 max-md:gap-2 overflow-x-auto overscroll-x-contain px-1 max-md:pl-4 max-md:pr-8 py-0.5 max-md:snap-x max-md:snap-proximity max-md:scroll-px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden max-md:[mask-image:linear-gradient(to_right,#000_calc(100%_-_28px),transparent)]">
              {(["bug", "feature"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={type === t}
                  data-haptic
                  onClick={() => {
                    haptic("light");
                    setType(t);
                    openReport(null);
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
                      data-haptic
                      onClick={() => {
                        haptic("light");
                        setProject(on ? null : p.name);
                      }}
                      className={cn(chip, !on && chipOff)}
                      style={on ? { color, backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)` } : undefined}
                    >
                      <span aria-hidden className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
                      {p.name}
                    </button>
                  );
                })}
            </div>
            {/* Phones: one stage at a time, instead of columns side by side. */}
            <div className="md:hidden mt-2.5">
              <Segmented
                label="Stage"
                value={stage}
                onChange={setStage}
                options={REPORT_STATUSES.map((st) => ({
                  value: st,
                  label: REPORT_STATUS_LABELS[st],
                  count: shown.filter((r) => r.status === st).length,
                }))}
              />
            </div>
          </StickyBlurHeader>

          {query.isLoading ? (
            <p className="py-14 text-center orbit-meta text-[var(--text-tertiary)]">Loading…</p>
          ) : query.error ? (
            <p className="py-14 text-center text-[14px] text-[var(--text-secondary)]">Couldn&apos;t load the board. Try again in a moment.</p>
          ) : (
            <div className="max-w-[1180px] mx-auto px-3 sm:px-6 pb-16 grid md:grid-cols-[repeat(3,minmax(232px,1fr))] md:overflow-x-auto gap-3">
              {REPORT_STATUSES.map((status) => {
                const items = shown.filter((r) => r.status === status);
                return (
                  <section
                    key={status}
                    aria-label={REPORT_STATUS_LABELS[status]}
                    className={cn(
                      "flex flex-col min-h-[160px] rounded-[calc(var(--radius-row)+6px)] p-1.5 bg-[var(--bg-canvas)]",
                      status !== stage && "max-md:hidden"
                    )}
                  >
                    {/* Phones: the stage segment above already names it and counts it. */}
                    <header className="max-md:hidden flex items-center justify-between px-2 pt-0.5 pb-2">
                      <span className="orbit-section-header text-[var(--text-secondary)]">{REPORT_STATUS_LABELS[status]}</span>
                      <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{items.length}</span>
                    </header>
                    <div className="flex-1 space-y-2">
                      {items.map((r) => (
                        <button
                          key={r.number}
                          type="button"
                          onClick={() => openReport(openNumber === r.number ? null : r.number)}
                          className={cn(
                            "w-full text-left rounded-[var(--radius-row)] p-3 max-md:p-3.5 bg-[var(--bg-surface)] border space-y-2 cursor-pointer",
                            // A crisp press on a phone, like a native list cell.
                            "touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[transform,border-color] duration-150 ease-[var(--ease-orbit)] max-md:active:scale-[0.985] motion-reduce:active:scale-100",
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
                          <ReportSignals report={r} showStale={false} />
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
            <BottomSheet key="report-sheet" label="Report" onClose={() => openReport(null)}>
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{panel}</div>
            </BottomSheet>
          )}
        </AnimatePresence>
        {isDesktop && (
          <ReportSheet
            open={!!panel}
            label={open ? `#${open.number} ${open.title}` : "Report"}
            pinned={false}
            onClose={() => openReport(null)}
          >
            <FloatingPanel aria-label="Report" className="flex-1 h-full rounded-[12px] flex flex-col overflow-hidden">
              {panel}
            </FloatingPanel>
          </ReportSheet>
        )}
      </>
  );
  // In the app the shell around it is the app's own.
  return embedded ? board : <div className="h-full flex md:gap-2 md:p-2 surface-z0 overflow-hidden">{board}</div>;
}
