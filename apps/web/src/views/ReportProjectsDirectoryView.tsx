import { useMemo, useRef, useState } from "react";
import type { ReportProject } from "@orbit/shared";
import { AccountMenuButton } from "../components/AccountMenuButton";
import { StickyBlurHeader, TaskSheet, cn } from "../components/ui";
import { Bug, Lightbulb, Search, X } from "../components/ui/Icon";
import { cssColor, paletteVar } from "../lib/colors";
import { fuzzyRank, prepareDoc } from "../lib/fuzzySearch";
import type { ProjectActivity } from "../lib/reportProjectRanking";
import { PinToggle, VisibilityBadge } from "./ReportProjectWorkspaceView";

interface ReportProjectsDirectoryViewProps {
  /** Every report project, best first (pinned, then frecency and activity). */
  ranked: ReportProject[];
  activity: ReadonlyMap<string, ProjectActivity>;
  isPinned: (projectId: string) => boolean;
  onTogglePin: (projectId: string) => void;
  onOpenProject: (projectId: string) => void;
  onOpenMobileMenu: () => void;
  loading: boolean;
}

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
export function ReportProjectsDirectoryView({
  ranked,
  activity,
  isPinned,
  onTogglePin,
  onOpenProject,
  onOpenMobileMenu,
  loading,
}: ReportProjectsDirectoryViewProps) {
  const [query, setQuery] = useState("");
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
  const shown = useMemo(
    () => (query.trim() ? fuzzyRank(docs, query).map((h) => h.item) : ordered),
    [docs, query, ordered]
  );

  return (
    <TaskSheet>
      <StickyBlurHeader innerClassName="max-w-[860px]">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-1 md:gap-2.5">
            <AccountMenuButton onOpenMenu={onOpenMobileMenu} />
            <div className="min-w-0 flex items-baseline gap-2 md:gap-2.5">
              <h1 className="orbit-view-title max-md:truncate">All projects</h1>
              {ranked.length > 0 && (
                <span className="text-[15px] font-medium text-[var(--text-tertiary)] tabular-nums">{ranked.length}</span>
              )}
            </div>
          </div>
        </div>
        <label className="mt-3 relative flex items-center">
          <span className="sr-only">Search projects</span>
          <Search
            className="absolute left-3 w-4 h-4 text-[var(--text-tertiary)] pointer-events-none"
            strokeWidth={1.5}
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
            className="w-full h-9 max-md:h-11 pl-9 pr-9 rounded-[9px] max-md:rounded-[11px] text-[13.5px] max-md:text-[16px] bg-[var(--bg-surface)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] focus:outline-none focus:border-[var(--focus-ring)] focus:shadow-[inset_0_0_0_1px_var(--focus-ring)] [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-1.5 w-7 h-7 max-md:w-9 max-md:h-9 inline-flex items-center justify-center rounded-full text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          )}
        </label>
      </StickyBlurHeader>

      <div className="max-w-[860px] mx-auto px-3 sm:px-6 pb-16">
        {loading && ranked.length === 0 ? (
          <p className="py-14 text-center orbit-meta text-[var(--text-tertiary)]">Loading…</p>
        ) : ranked.length === 0 ? (
          <p className="py-14 text-center text-[14px] text-[var(--text-secondary)]">
            No projects yet. Add one from a report&apos;s project pill, or in Settings, Reports.
          </p>
        ) : shown.length === 0 ? (
          <p className="py-14 text-center text-[14px] text-[var(--text-secondary)]">No projects match “{query.trim()}”.</p>
        ) : (
          <ul className="space-y-1.5" aria-label="Report projects">
            {shown.map((p) => (
              <ProjectCard
                key={p.id}
                project={p}
                activity={activity.get(p.id)}
                pinned={isPinned(p.id)}
                onOpen={() => onOpenProject(p.id)}
                onTogglePin={() => onTogglePin(p.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </TaskSheet>
  );
}

function ProjectCard({
  project,
  activity,
  pinned,
  onOpen,
  onTogglePin,
}: {
  project: ReportProject;
  activity: ProjectActivity | undefined;
  pinned: boolean;
  onOpen: () => void;
  onTogglePin: () => void;
}) {
  const last = relativeTime(activity?.lastActivityAt ?? null);
  const total = activity?.total ?? 0;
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
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 orbit-meta text-[var(--text-tertiary)] tabular-nums">
            <span className="inline-flex items-center gap-1" title="Open bug reports">
              <Bug className="w-3 h-3" strokeWidth={1.75} style={{ color: paletteVar("red") }} aria-hidden />
              {activity?.openBugs ?? 0} open
            </span>
            <span className="inline-flex items-center gap-1" title="Open feature requests">
              <Lightbulb className="w-3 h-3" strokeWidth={1.75} style={{ color: paletteVar("yellow") }} aria-hidden />
              {activity?.openFeatures ?? 0} open
            </span>
            <span>
              {total} {total === 1 ? "report" : "reports"}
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
