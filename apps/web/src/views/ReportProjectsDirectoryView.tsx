import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { ReportProject, ReportTeam } from "@orbit/shared";
import { AccountMenuButton } from "../components/AccountMenuButton";
import { StickyBlurHeader, TaskSheet, VisibilityIcon, cn, visibilityTint } from "../components/ui";
import { CheckCircle2, Search, X } from "../components/ui/Icon";
import { TeamDot } from "../components/TeamSwitcher";
import { TYPE_META } from "../components/reportTypeMeta";
import { cssColor, paletteVar } from "../lib/colors";
import { fuzzyRank, prepareDoc } from "../lib/fuzzySearch";
import type { ProjectActivity } from "../lib/reportProjectRanking";
import { PinToggle } from "./ReportProjectWorkspaceView";

interface ReportProjectsDirectoryViewProps {
  /** Every report project, best first (pinned, then frecency and activity). */
  ranked: ReportProject[];
  activity: ReadonlyMap<string, ProjectActivity>;
  /** Teams, for each project's badge and the team filter. */
  teams?: ReportTeam[];
  /** The team filter it opens on: a team id, SHARED, or ALL (the default). */
  initialTeam?: string;
  isPinned: (projectId: string) => boolean;
  onTogglePin: (projectId: string) => void;
  onOpenProject: (projectId: string) => void;
  onOpenMobileMenu: () => void;
  /** Opens the command palette (Cmd+K), as on the Board and My Work. */
  onOpenSearch?: () => void;
  loading: boolean;
}

const ALL = "all";
const SHARED = "shared";
const ICON_SM = { width: "var(--icon-sm)", height: "var(--icon-sm)" } as const;
const ICON_MD = { width: "var(--icon-md)", height: "var(--icon-md)" } as const;

/** "now", "5m", "3d": how long since a project last moved, compact for a card footer. */
function relativeTime(ms: number | null): string | null {
  if (ms === null) return null;
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.round(months / 12)}y`;
}

/** Every report project as a searchable grid of cards, with counts and a pin toggle. */
export const ReportProjectsDirectoryView = memo(function ReportProjectsDirectoryView({
  ranked,
  activity,
  teams = [],
  initialTeam,
  isPinned,
  onTogglePin,
  onOpenProject,
  onOpenMobileMenu,
  onOpenSearch,
  loading,
}: ReportProjectsDirectoryViewProps) {
  const [query, setQuery] = useState("");
  const teamsById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  /** Only teams that own a project, plus Unassigned when some project has no team. */
  const filterTeams = useMemo(() => teams.filter((t) => ranked.some((p) => p.teamId === t.id)), [teams, ranked]);
  const hasShared = ranked.some((p) => !p.teamId || !teamsById.has(p.teamId));
  const [teamFilter, setTeamFilter] = useState<string>(initialTeam ?? ALL);
  useEffect(() => {
    setTeamFilter(initialTeam ?? ALL);
  }, [initialTeam]);
  const showTeamFilter = filterTeams.length > 0 && (filterTeams.length > 1 || hasShared);
  const effectiveFilter =
    teamFilter === ALL || teamFilter === SHARED || filterTeams.some((t) => t.id === teamFilter) ? teamFilter : ALL;
  // The order as the page opened: pinning a row here never moves it out from under the cursor.
  const firstOrder = useRef<Map<string, number> | null>(null);
  if (!firstOrder.current && ranked.length > 0) firstOrder.current = new Map(ranked.map((p, i) => [p.id, i]));
  const ordered = useMemo(() => {
    const order = firstOrder.current;
    if (!order) return ranked;
    const pos = (p: ReportProject) => order.get(p.id) ?? order.size + ranked.indexOf(p);
    return [...ranked].sort((a, b) => pos(a) - pos(b));
  }, [ranked]);
  const docs = useMemo(
    () => ordered.map((p) => ({ item: p, doc: prepareDoc({ fields: [{ text: p.name }] }) })),
    [ordered]
  );
  const shown = useMemo(() => {
    const matched = query.trim() ? fuzzyRank(docs, query).map((h) => h.item) : ordered;
    if (effectiveFilter === ALL) return matched;
    if (effectiveFilter === SHARED) return matched.filter((p) => !p.teamId || !teamsById.has(p.teamId));
    return matched.filter((p) => p.teamId === effectiveFilter);
  }, [docs, query, ordered, effectiveFilter, teamsById]);

  return (
    <TaskSheet>
      <StickyBlurHeader innerClassName="max-w-[1180px]" className="pb-1.5 md:pb-3 md:pt-4">
        <div className="o2-header-row">
          <AccountMenuButton onOpenMenu={onOpenMobileMenu} />
          <div className="min-w-0 flex-1 flex items-baseline gap-2 pl-2">
            <h1 className="o2-header-title truncate">Projects</h1>
            {ranked.length > 0 && <span className="o2-header-count">{ranked.length}</span>}
          </div>
          {onOpenSearch && (
            <button type="button" data-haptic className="o2-icon-btn" aria-label="Search" title="Search (Cmd+K)" onClick={onOpenSearch}>
              <Search style={ICON_MD} strokeWidth={1.75} />
            </button>
          )}
        </div>
        <div className="max-w-[860px]">
          <label className="mt-2 relative flex items-center">
            <span className="sr-only">Search projects</span>
            <Search
              className="absolute left-3 text-[var(--text-tertiary)] pointer-events-none"
              style={{ width: "var(--icon-md)", height: "var(--icon-md)" }}
              strokeWidth={1.75}
              aria-hidden
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && shown[0]) onOpenProject(shown[0].id);
                if (e.key === "Escape" && query) {
                  e.stopPropagation();
                  setQuery("");
                }
              }}
              placeholder="Search projects"
              autoComplete="off"
              spellCheck={false}
              className="w-full h-9 max-md:h-11 pl-9 pr-9 rounded-[9px] max-md:rounded-[11px] text-[13.5px] max-md:text-[14px] bg-[var(--bg-surface)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] focus:outline-none focus:border-[var(--focus-ring)] focus:shadow-[inset_0_0_0_1px_var(--focus-ring)] [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-1.5 w-7 h-7 max-md:w-9 max-md:h-9 inline-flex items-center justify-center rounded-full text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X style={ICON_SM} strokeWidth={1.75} />
              </button>
            )}
          </label>
          {showTeamFilter && (
            <div
              role="radiogroup"
              aria-label="Filter by team"
              className="mt-2 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] -mx-1 px-1"
            >
              {[
                { key: ALL, name: "All", color: null as string | null },
                ...filterTeams.map((t) => ({ key: t.id, name: t.name, color: t.color as string | null })),
                ...(hasShared ? [{ key: SHARED, name: teams.length > 0 ? "Unassigned" : "Shared", color: null as string | null }] : []),
              ].map((o) => (
                <button
                  key={o.key}
                  type="button"
                  role="radio"
                  aria-checked={effectiveFilter === o.key}
                  onClick={() => setTeamFilter(o.key)}
                  className="o2-chip shrink-0"
                >
                  {o.color && <TeamDot color={o.color} />}
                  {o.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </StickyBlurHeader>

      {/* The Board's 1180px frame keeps the left edge still across tabs; the
          grid keeps the 860px reading width of the search above it. */}
      <div className="max-w-[1180px] mx-auto px-3 sm:px-6 pt-2 pb-16">
      <div className="max-w-[860px]">
          {loading && ranked.length === 0 ? (
            <p className="py-14 text-center orbit-meta text-[var(--text-tertiary)]">Loading…</p>
          ) : ranked.length === 0 ? (
            <p className="py-14 text-center text-[14px] text-[var(--text-secondary)]">
              No projects yet. Add one from a report&apos;s project pill, or in Settings, Reports.
            </p>
          ) : shown.length === 0 ? (
            <p className="py-14 text-center text-[14px] text-[var(--text-secondary)]">
              {query.trim() ? `No projects match "${query.trim()}".` : "No projects in this team yet."}
            </p>
          ) : (
            <ul className="grid grid-cols-2 gap-2.5 md:grid-cols-3 md:gap-3" aria-label="Report projects">
              {shown.map((p) => (
                <ProjectCard
                  key={p.id}
                  project={p}
                  team={p.teamId ? teamsById.get(p.teamId) : undefined}
                  activity={activity.get(p.id)}
                  pinned={isPinned(p.id)}
                  onOpen={() => onOpenProject(p.id)}
                  onTogglePin={() => onTogglePin(p.id)}
                />
              ))}
            </ul>
          )}
        </div>
      </div>
    </TaskSheet>
  );
});

/** Bug, idea and work counts, in the order a triager reads them. */
const OPEN_TYPES = [
  { type: "bug" as const, key: "openBugs" as const },
  { type: "feature" as const, key: "openFeatures" as const },
  { type: "task" as const, key: "openWork" as const },
];

/**
 * One project as a satin bento card: colour dot, visibility and pin on the
 * top row, a two-line name, its team, then open counts and the last activity
 * pinned to the bottom. The whole card opens the project; the pin is its own
 * button laid over it, so pinning never opens anything.
 */
function ProjectCard({
  project,
  team,
  activity,
  pinned,
  onOpen,
  onTogglePin,
}: {
  project: ReportProject;
  team: ReportTeam | undefined;
  activity: ProjectActivity | undefined;
  pinned: boolean;
  onOpen: () => void;
  onTogglePin: () => void;
}) {
  const last = relativeTime(activity?.lastActivityAt ?? null);
  const total = activity?.total ?? 0;
  const open = OPEN_TYPES.map(({ type, key }) => ({ type, n: activity?.[key] ?? 0 })).filter((o) => o.n > 0);
  const quiet = open.length === 0;
  const color = cssColor(project.color);
  return (
    <li
      className={cn(
        "relative min-w-0 flex flex-col min-h-[148px] md:min-h-[156px] rounded-[16px] border",
        "transition-[scale,border-color,box-shadow,background-color] duration-200 ease-[var(--ease-orbit)]",
        "has-[[data-card-open]:active]:scale-[0.985] motion-reduce:has-[[data-card-open]:active]:scale-100",
        // Quiet projects drop the satin fill and read a step calmer.
        quiet && !pinned
          ? "bg-[color-mix(in_srgb,var(--bg-surface)_55%,transparent)]"
          : "bg-[linear-gradient(180deg,color-mix(in_srgb,var(--text-primary)_3.5%,var(--bg-surface))_0%,var(--bg-surface)_55%)]",
        // Pinned projects lift a touch, with an accent edge.
        pinned
          ? "border-[color-mix(in_srgb,var(--accent-primary)_34%,var(--border-hairline))] hover:border-[color-mix(in_srgb,var(--accent-primary)_52%,var(--border-strong))] shadow-[inset_0_1px_0_var(--border-highlight),0_8px_20px_-12px_color-mix(in_srgb,var(--accent-primary)_55%,transparent)]"
          : cn(
              "border-[var(--border-hairline)] hover:border-[var(--border-strong)]",
              !quiet && "shadow-[inset_0_1px_0_var(--border-highlight)]"
            )
      )}
    >
      {/* The card's one open target, under everything; the pin sits above it. */}
      <button
        type="button"
        data-haptic
        data-card-open
        onClick={onOpen}
        aria-label={`Open ${project.name}`}
        className="absolute inset-0 rounded-[16px] cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] max-md:active:bg-[var(--bg-hover)] transition-colors duration-100"
      />
      <div className="relative pointer-events-none flex flex-col flex-1 min-w-0 p-3 pb-[11px]">
        <div className="flex items-center justify-between gap-1.5 h-[30px] -mt-0.5 -mr-1">
          <span
            aria-hidden
            className="ml-0.5 w-[11px] h-[11px] rounded-full shrink-0"
            style={{
              background: `radial-gradient(circle at 35% 30%, color-mix(in srgb, ${color} 55%, white) 0%, ${color} 58%)`,
              boxShadow: `0 0 0 3px color-mix(in srgb, ${color} ${quiet ? 10 : 16}%, transparent), 0 0 10px color-mix(in srgb, ${color} ${quiet ? 0 : 35}%, transparent)`,
            }}
          />
          <span className="flex items-center gap-1">
            <span
              className="w-[30px] h-[30px] rounded-[9px] inline-flex items-center justify-center shrink-0"
              style={{ backgroundColor: visibilityTint(project.isPublic, 12) }}
            >
              <VisibilityIcon
                isPublic={project.isPublic}
                size="md"
                label={project.isPublic ? "Public: shows on In the Works" : "Private: only people in Orbit"}
              />
            </span>
            <span className="pointer-events-auto inline-flex">
              <PinToggle pinned={pinned} onToggle={onTogglePin} name={project.name} compact />
            </span>
          </span>
        </div>
        <span
          className={cn(
            "mt-2.5 line-clamp-2 [overflow-wrap:anywhere] text-[15px] leading-[19px] tracking-[-0.015em]",
            quiet ? "font-medium text-[color-mix(in_srgb,var(--text-primary)_82%,transparent)]" : "font-semibold text-[var(--text-primary)]"
          )}
        >
          {project.name}
        </span>
        {team && (
          <span className="mt-1 min-w-0 flex items-center gap-1.5 text-[12px] leading-4 text-[var(--text-tertiary)]" title={`${team.name} team`}>
            <TeamDot color={team.color} className="w-1.5 h-1.5" />
            <span className="truncate">{team.name}</span>
          </span>
        )}
        <div className="mt-auto pt-3 flex flex-wrap items-center gap-1 min-w-0">
          {quiet ? (
            <span className="min-w-0 inline-flex items-center gap-1 h-[22px] text-[12px] text-[var(--text-tertiary)]">
              {total > 0 && <CheckCircle2 className="shrink-0" style={{ width: 13, height: 13 }} strokeWidth={1.75} aria-hidden />}
              <span className="truncate">{total > 0 ? "All clear" : "No items yet"}</span>
            </span>
          ) : (
            open.map(({ type, n }) => {
              const meta = TYPE_META[type];
              const TypeIcon = meta.icon;
              const tint = paletteVar(meta.tint);
              return (
                <span
                  key={type}
                  className="shrink-0 inline-flex items-center gap-[3px] h-[22px] pl-1.5 pr-[7px] rounded-full text-[12px] font-semibold tabular-nums text-[var(--text-primary)]"
                  style={{ backgroundColor: `color-mix(in srgb, ${tint} 14%, transparent)` }}
                  title={`${n} open ${(n === 1 ? meta.one : meta.many).toLowerCase()}`}
                >
                  <TypeIcon style={{ width: 12, height: 12, color: tint }} strokeWidth={1.75} aria-hidden />
                  {n}
                </span>
              );
            })
          )}
          {last && (
            <span className="ml-auto shrink-0 pl-1 text-[11.5px] tabular-nums text-[var(--text-tertiary)]" title="Last activity">
              {last}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}
