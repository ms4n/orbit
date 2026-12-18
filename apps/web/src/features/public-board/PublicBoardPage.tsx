import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { REPORT_STATUSES, REPORT_STATUS_LABELS, type PublicReport, type ReportType } from "@orbit/shared";
import {
  AdaptiveMenu,
  Badge,
  BottomSheet,
  Button,
  FloatingPanel,
  MenuHeading,
  ProgressiveBlurBackdrop,
  StickyBlurHeader,
  Switch,
  TaskSheet,
  cn,
} from "../../components/ui";
import { Check, ExternalLink, Filter, HelpCircle, Link, X } from "../../components/ui/Icon";
import { useTheme } from "../../hooks/useTheme";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useSnapHaptic } from "../../hooks/useSnapHaptic";
import { fetchPublicReports } from "../../lib/reportsApi";
import { cssColor, paletteVar } from "../../lib/colors";
import { openExternal } from "../../lib/desktop";
import { ALL_TEAMS, PUBLIC_BOARD_TEAM_STORAGE_KEY, boardTypes, publicBoardUrl } from "../../lib/teams";
import { ReportSheet } from "../../components/ReportSheet";
import { ReportSignals } from "../../components/ReportSignals";
import { TeamDot, TeamSwitcher } from "../../components/TeamSwitcher";
import { TYPE_META } from "../../components/reportTypeMeta";
import { CopyLinkButton, PublicReportContent, PublicReportLabel } from "./PublicReportView";
import { haptic } from "../../lib/haptics";

const PRIORITY_TONE = { urgent: "urgent", high: "high", medium: "neutral", low: "neutral" } as const;
const ICON_SM = { width: "var(--icon-sm)", height: "var(--icon-sm)" } as const;
const ICON_MD = { width: "var(--icon-md)", height: "var(--icon-md)" } as const;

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
              <X style={sheet ? { width: "var(--icon-lg)", height: "var(--icon-lg)" } : ICON_MD} strokeWidth={1.75} />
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
 * In the Works, the public board (/board): items from public projects and
 * public teams, read-only, for anyone with the link. ?team=<slug> shows one team.
 */
export function PublicBoardPage() {
  useTheme();
  return <PublicBoard />;
}

function readStoredTeam(): string | null {
  try {
    return localStorage.getItem(PUBLIC_BOARD_TEAM_STORAGE_KEY);
  } catch {
    return null;
  }
}

const projectsOf = (r: PublicReport) => r.projects ?? (r.project ? [r.project] : []);

/**
 * The board itself. `embedded` shows it inside the app (the Roadmap view):
 * the app's shell, theme and address stay the app's, and `leading` (the
 * app's menu button) takes the logo's place.
 */
export function PublicBoard({ embedded = false, leading }: { embedded?: boolean; leading?: ReactNode }) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const snapHaptic = useSnapHaptic<HTMLDivElement>();
  const params = new URLSearchParams(embedded ? "" : window.location.search);

  // ---- Team: ?team=, else the last one picked here, else All teams ----
  const [team, setTeamState] = useState<string>(() => params.get("team") || readStoredTeam() || ALL_TEAMS);
  const setTeam = (key: string) => {
    setTeamState(key);
    try {
      localStorage.setItem(PUBLIC_BOARD_TEAM_STORAGE_KEY, key);
    } catch {
      /* storage unavailable */
    }
  };
  const query = useQuery({
    queryKey: ["orbit", "public-board", team],
    queryFn: () => fetchPublicReports(team === ALL_TEAMS ? null : team),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
  const reports = useMemo(() => query.data?.reports ?? [], [query.data?.reports]);
  const projects = query.data?.projects ?? [];
  const teams = useMemo(() => query.data?.teams ?? [], [query.data?.teams]);
  const activeTeam = team === ALL_TEAMS ? undefined : teams.find((t) => t.slug === team || t.id === team);
  // A team that's no longer public (or never was) falls back to All teams.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && team !== ALL_TEAMS && !activeTeam) setTeam(ALL_TEAMS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data, query.isPlaceholderData, team, activeTeam]);
  const types = boardTypes(activeTeam?.boardMode ?? "all");

  // ---- Filter: type (when the team has several), project, needs info ----
  const [typeFilter, setTypeFilter] = useState<ReportType | null>(() => {
    const t = params.get("type");
    return t === "bug" || t === "feature" || t === "task" ? t : null;
  });
  const [project, setProject] = useState<string | null>(null);
  const [needsInfo, setNeedsInfo] = useState(false);
  const type = typeFilter && types.includes(typeFilter) && types.length > 1 ? typeFilter : null;
  const inTypes = reports.filter((r) => types.includes(r.type));
  const needsInfoCount = inTypes.filter((r) => r.needsInfo).length;
  const projectOn = project && projects.some((p) => p.name === project) ? project : null;
  const filterCount = (type ? 1 : 0) + (projectOn ? 1 : 0) + (needsInfo ? 1 : 0);
  const resetFilter = () => {
    setTypeFilter(null);
    setProject(null);
    setNeedsInfo(false);
  };

  const [openNumber, setOpenNumber] = useState<number | null>(() => Number(params.get("n")) || null);
  /** The open report's tab, or null for its pinned one. */
  const [openTab, setOpenTab] = useState<string | null>(() => (params.get("n") && params.get("tab")) || null);
  const openReport = (n: number | null) => {
    setOpenNumber(n);
    setOpenTab(null);
  };

  // Keep the address shareable: /board?team=<slug>&type=bug&n=12 (&tab=<page id> on another tab)
  useEffect(() => {
    if (embedded) return;
    const url = new URL(window.location.href);
    if (team !== ALL_TEAMS) url.searchParams.set("team", team);
    else url.searchParams.delete("team");
    if (type) url.searchParams.set("type", type);
    else url.searchParams.delete("type");
    if (openNumber) url.searchParams.set("n", String(openNumber));
    else url.searchParams.delete("n");
    if (openNumber && openTab) url.searchParams.set("tab", openTab);
    else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, [embedded, team, type, openNumber, openTab]);

  useEffect(() => {
    if (!embedded) document.title = activeTeam ? `${activeTeam.name} · In the Works · Orbit` : "In the Works · Orbit";
  }, [embedded, activeTeam]);

  // A report with several public projects shows under each of them.
  const shown = inTypes.filter(
    (r) =>
      (!type || r.type === type) &&
      (!needsInfo || r.needsInfo) &&
      (!projectOn || projectsOf(r).some((p) => p.name === projectOn))
  );
  const open = reports.find((r) => r.number === openNumber) ?? null;
  const multiType = types.length > 1;
  const shareUrl = publicBoardUrl(activeTeam ? activeTeam.slug : null);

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
          <StickyBlurHeader innerClassName="max-w-[1180px]" className="pb-1.5 md:pb-3 md:pt-4">
            <div className="o2-header-row">
              {leading ?? (
                <img
                  src="/icons/orbit-logo-64.png"
                  alt="Orbit"
                  width={22}
                  height={22}
                  className="w-[22px] h-[22px] shrink-0 mr-1"
                  draggable={false}
                />
              )}
              <div className="min-w-0 flex-1 flex items-center">
                {teams.length > 0 ? (
                  <TeamSwitcher
                    teams={teams.map((t) => ({ key: t.slug, name: t.name, color: t.color, boardMode: t.boardMode, isPublic: true, mine: true }))}
                    active={activeTeam ? activeTeam.slug : ALL_TEAMS}
                    onSelect={(key) => {
                      setTeam(key);
                      openReport(null);
                    }}
                    allLabel="All teams"
                  />
                ) : (
                  <h1 className="o2-header-title truncate pl-2">In the Works</h1>
                )}
              </div>
              <PublicFilterButton
                types={types}
                type={type}
                onType={setTypeFilter}
                projects={projects}
                project={projectOn}
                onProject={setProject}
                needsInfo={needsInfo}
                needsInfoCount={needsInfoCount}
                onNeedsInfo={setNeedsInfo}
                count={filterCount}
                onReset={resetFilter}
              />
              <CopyBoardLink url={shareUrl} />
              {embedded && (
                <button
                  type="button"
                  data-haptic
                  className="o2-icon-btn"
                  aria-label="Open the public board"
                  title="Open the public board"
                  onClick={() => openExternal(shareUrl)}
                >
                  <ExternalLink style={ICON_MD} strokeWidth={1.75} />
                </button>
              )}
            </div>
            {filterCount > 0 && (
              <div
                role="group"
                aria-label="Active filters"
                className="mt-1 -mx-4 md:-mx-1 h-9 flex items-center gap-1.5 overflow-x-auto overscroll-x-contain px-4 md:px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {type && <FilterChip label={TYPE_META[type].shortMany} onClear={() => setTypeFilter(null)} />}
                {projectOn && <FilterChip label={projectOn} onClear={() => setProject(null)} />}
                {needsInfo && <FilterChip label="Needs info" onClear={() => setNeedsInfo(false)} />}
                <button
                  type="button"
                  data-haptic
                  className="o2-chip border-transparent bg-transparent text-[var(--text-tertiary)]"
                  onClick={() => {
                    haptic("light");
                    resetFilter();
                  }}
                >
                  Clear
                </button>
              </div>
            )}
          </StickyBlurHeader>

          {query.isLoading ? (
            <p className="py-14 text-center orbit-meta text-[var(--text-tertiary)]">Loading…</p>
          ) : query.error ? (
            <p className="py-14 text-center text-[14px] text-[var(--text-secondary)]">Couldn&apos;t load the board. Try again in a moment.</p>
          ) : (
            <div className="max-w-[1180px] mx-auto px-3 sm:px-6 pb-16">
              {/* Phones: the columns slide one at a time, the next one peeking in. */}
              <div ref={snapHaptic} className="o2-kanban md:overflow-x-auto sm:max-md:-mx-6 sm:max-md:px-6">
                {REPORT_STATUSES.map((status) => {
                  const items = shown.filter((r) => r.status === status);
                  return (
                    <section
                      key={status}
                      data-column={status}
                      aria-label={REPORT_STATUS_LABELS[status]}
                      className="flex flex-col min-h-[160px] rounded-[calc(var(--radius-row)+6px)] p-1.5 bg-[var(--bg-canvas)]"
                    >
                      <header className="flex items-center justify-between px-2 pt-0.5 pb-2">
                        <span className="orbit-section-header text-[var(--text-secondary)]">{REPORT_STATUS_LABELS[status]}</span>
                        <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{items.length}</span>
                      </header>
                      <div className="flex-1 space-y-2">
                        {items.map((r) => (
                          <PublicCard
                            key={r.number}
                            report={r}
                            showType={multiType}
                            showTeam={!activeTeam && teams.length > 0}
                            selected={openNumber === r.number}
                            onOpen={() => openReport(openNumber === r.number ? null : r.number)}
                          />
                        ))}
                        {items.length === 0 && (
                          <p className="px-2 py-6 text-center orbit-meta text-[var(--text-tertiary)]">Nothing here.</p>
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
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

function PublicCard({
  report: r,
  showType,
  showTeam,
  selected,
  onOpen,
}: {
  report: PublicReport;
  showType: boolean;
  showTeam: boolean;
  selected: boolean;
  onOpen: () => void;
}) {
  const meta = TYPE_META[r.type];
  const TypeIcon = meta.icon;
  const team = showTeam ? r.teams?.[0] : undefined;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "w-full text-left rounded-[var(--radius-row)] p-3 max-md:p-3.5 bg-[var(--bg-surface)] border space-y-2 cursor-pointer",
        // A crisp press on a phone, like a native list cell.
        "touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[transform,border-color] duration-150 ease-[var(--ease-orbit)] max-md:active:scale-[0.985] motion-reduce:active:scale-100",
        selected
          ? "border-[color-mix(in_srgb,var(--text-primary)_22%,transparent)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--text-primary)_5%,transparent)]"
          : "border-[var(--border-hairline)] hover:border-[var(--border-strong)]"
      )}
    >
      <div className="flex items-start gap-2">
        {showType && (
          <TypeIcon className="mt-0.5 shrink-0" style={{ ...ICON_SM, color: paletteVar(meta.tint) }} strokeWidth={1.75} aria-label={meta.one} />
        )}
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
        {team && (
          <span className="min-w-0 inline-flex items-center gap-1">
            <TeamDot color={team.color} />
            <span className="truncate">{team.name}</span>
          </span>
        )}
        {r.project && (
          <span className="min-w-0 inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: cssColor(r.project.color) }} />
            <span className="truncate">{r.project.name}</span>
          </span>
        )}
      </div>
    </button>
  );
}

function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <button
      type="button"
      data-haptic
      aria-pressed
      aria-label={`Remove filter: ${label}`}
      className="o2-chip"
      onClick={() => {
        haptic("light");
        onClear();
      }}
    >
      <span className="max-w-[160px] truncate">{label}</span>
      <X style={ICON_SM} strokeWidth={1.75} />
    </button>
  );
}

/** Copies this board's public address (with ?team= when one team is on show). */
function CopyBoardLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      data-haptic
      className="o2-icon-btn"
      aria-label={copied ? "Link copied" : "Copy link to this board"}
      title={copied ? "Copied" : "Copy link"}
      onClick={() => {
        haptic("light");
        void navigator.clipboard?.writeText(url).then(
          () => setCopied(true),
          () => undefined
        );
      }}
    >
      {copied ? <Check style={ICON_MD} strokeWidth={1.75} /> : <Link style={ICON_MD} strokeWidth={1.75} />}
    </button>
  );
}

function PublicFilterButton({
  types,
  type,
  onType,
  projects,
  project,
  onProject,
  needsInfo,
  needsInfoCount,
  onNeedsInfo,
  count,
  onReset,
}: {
  types: ReportType[];
  type: ReportType | null;
  onType: (t: ReportType | null) => void;
  projects: { name: string; color: string }[];
  project: string | null;
  onProject: (name: string | null) => void;
  needsInfo: boolean;
  needsInfoCount: number;
  onNeedsInfo: (on: boolean) => void;
  count: number;
  onReset: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <AdaptiveMenu
      open={open}
      onOpenChange={setOpen}
      label="Filter"
      align="end"
      className="w-[300px] p-2"
      footer={
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            data-haptic
            className="o2-btn o2-btn-ghost disabled:opacity-40 disabled:cursor-default"
            disabled={count === 0}
            onClick={() => {
              haptic("light");
              onReset();
            }}
          >
            Reset
          </button>
          <button
            type="button"
            data-haptic
            className="o2-btn o2-btn-primary md:hidden"
            onClick={() => {
              haptic("light");
              setOpen(false);
            }}
          >
            Done
          </button>
        </div>
      }
      trigger={(toggle) => (
        <button
          type="button"
          data-haptic
          className="o2-icon-btn"
          aria-label={count > 0 ? `Filter, ${count} active` : "Filter"}
          aria-expanded={open}
          data-active={count > 0 || undefined}
          title="Filter"
          onClick={() => {
            haptic("light");
            toggle();
          }}
        >
          <Filter style={ICON_MD} strokeWidth={1.75} />
          {count > 0 && <span className="o2-badge">{count}</span>}
        </button>
      )}
    >
      <div className="space-y-1">
        {types.length > 1 && (
          <section>
            <MenuHeading>Type</MenuHeading>
            <div role="radiogroup" aria-label="Type" className="flex flex-wrap gap-1.5 px-2 md:px-1.5 pb-1">
              {([null, ...types] as const).map((t) => {
                const Icon = t ? TYPE_META[t].icon : null;
                return (
                  <button
                    key={t ?? "all"}
                    type="button"
                    role="radio"
                    aria-checked={type === t}
                    data-haptic
                    className="o2-chip"
                    onClick={() => {
                      haptic("light");
                      onType(t);
                    }}
                  >
                    {t && Icon && <Icon style={{ ...ICON_SM, color: paletteVar(TYPE_META[t].tint) }} strokeWidth={1.75} />}
                    {t ? TYPE_META[t].shortMany : "All"}
                  </button>
                );
              })}
            </div>
          </section>
        )}
        {projects.length > 1 && (
          <section>
            <MenuHeading>Project</MenuHeading>
            <div className="max-h-[220px] overflow-y-auto overscroll-contain">
              {projects.map((p) => {
                const on = project === p.name;
                return (
                  <button
                    key={p.name}
                    type="button"
                    role="menuitemradio"
                    aria-checked={on}
                    data-haptic
                    className="o2-row"
                    onClick={() => {
                      haptic("light");
                      onProject(on ? null : p.name);
                    }}
                  >
                    <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cssColor(p.color) }} />
                    <span className="flex-1 min-w-0 truncate">{p.name}</span>
                    <span className="w-4 shrink-0 inline-flex justify-center">
                      {on && <Check className="text-[var(--focus-ring)]" style={ICON_MD} strokeWidth={1.75} />}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
        <div className="my-1 h-px bg-[var(--border-hairline)]" />
        <button
          type="button"
          role="switch"
          aria-checked={needsInfo}
          data-haptic
          disabled={needsInfoCount === 0 && !needsInfo}
          className="o2-row disabled:opacity-50 disabled:cursor-default"
          onClick={() => {
            haptic("light");
            onNeedsInfo(!needsInfo);
          }}
        >
          <HelpCircle className="text-[var(--text-secondary)]" style={ICON_MD} strokeWidth={1.75} />
          <span className="flex-1">Needs info</span>
          <span className="orbit-meta tabular-nums text-[var(--text-tertiary)]">{needsInfoCount}</span>
          <Switch on={needsInfo} />
        </button>
      </div>
    </AdaptiveMenu>
  );
}
