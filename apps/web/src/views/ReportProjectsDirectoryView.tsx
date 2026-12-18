import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { ReportProject, ReportTeam } from "@orbit/shared";
import { AccountMenuButton } from "../components/AccountMenuButton";
import { Badge, StickyBlurHeader, TaskSheet, cn } from "../components/ui";
import { Search, X } from "../components/ui/Icon";
import { TeamDot } from "../components/TeamSwitcher";
import { TYPE_META } from "../components/reportTypeMeta";
import { cssColor, paletteVar } from "../lib/colors";
import { fuzzyRank, prepareDoc } from "../lib/fuzzySearch";
import type { ProjectActivity } from "../lib/reportProjectRanking";
import { PinToggle, VisibilityBadge } from "./ReportProjectWorkspaceView";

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

/** "now", "5m ago", "3d ago": how long since a project last moved. */
function relativeTime(ms: number | null): string | null {
  if (ms === null) return null;
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.round(months / 12)}y ago`;
}

/** Every report project in one searchable list, with counts and a pin toggle. */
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
          list keeps an 860px reading width inside it. */}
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
            <ul className="space-y-1.5" aria-label="Report projects">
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
  const open = [
    { type: "bug" as const, n: activity?.openBugs ?? 0 },
    { type: "feature" as const, n: activity?.openFeatures ?? 0 },
    { type: "task" as const, n: activity?.openWork ?? 0 },
  ].filter((o) => o.n > 0);
  return (
    <li className="relative flex items-center gap-2 rounded-[var(--radius-row)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] transition-colors duration-150">
      <button
        type="button"
        data-haptic
        onClick={onOpen}
        className={cn(
          "flex-1 min-w-0 flex items-center gap-3 pl-3.5 pr-1 py-3 max-md:py-3.5 text-left cursor-pointer rounded-[var(--radius-row)]",
          "touch-manipulation [-webkit-tap-highlight-color:transparent] max-md:active:bg-[var(--bg-hover)] transition-colors duration-100"
        )}
      >
        <span
          aria-hidden
          className="w-2.5 h-2.5 rounded-full shrink-0"
          style={{ backgroundColor: cssColor(project.color) }}
        />
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2 min-w-0">
            <span className="orbit-task-title text-[var(--text-primary)] truncate">{project.name}</span>
            <VisibilityBadge project={project} />
            {team && (
              <Badge tone="neutral" className="shrink-0 max-w-[140px]" title={`${team.name} team`}>
                <TeamDot color={team.color} />
                <span className="truncate">{team.name}</span>
              </Badge>
            )}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 orbit-meta text-[var(--text-tertiary)] tabular-nums">
            {open.length === 0 && <span>Nothing open</span>}
            {open.map(({ type, n }) => {
              const meta = TYPE_META[type];
              const TypeIcon = meta.icon;
              return (
                <span key={type} className="inline-flex items-center gap-1" title={`Open ${meta.many.toLowerCase()}`}>
                  <TypeIcon style={{ ...ICON_SM, color: paletteVar(meta.tint) }} strokeWidth={1.75} aria-hidden />
                  {n} {meta.shortMany === meta.short ? meta.short.toLowerCase() : (n === 1 ? meta.short : meta.shortMany).toLowerCase()}
                </span>
              );
            })}
            <span>
              {total} {total === 1 ? "item" : "items"}
            </span>
            {last && <span>Active {last}</span>}
          </span>
        </span>
      </button>
      <span className="pr-2 shrink-0">
        <PinToggle pinned={pinned} onToggle={onTogglePin} name={project.name} />
      </span>
    </li>
  );
}
