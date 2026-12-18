import { memo, useMemo, useState } from "react";
import { REPORT_STATUS_LABELS, reportProjectIds, type Report, type ReportProject, type ReportStatus, type ReportTeam } from "@orbit/shared";
import { AccountMenuButton } from "../components/AccountMenuButton";
import { PERSONAL_LISTS, type ActiveRoute, type TaskCounts } from "../components/Sidebar";
import { TYPE_META } from "../components/reportTypeMeta";
import { TeamDot } from "../components/TeamSwitcher";
import { ProjectDot, StickyBlurHeader, TaskSheet, cn } from "../components/ui";
import { ChevronDown, ListChecks, Search } from "../components/ui/Icon";
import { paletteVar } from "../lib/colors";
import { effectiveTeamIds } from "../lib/teams";

interface MyWorkViewProps {
  /** Every item the viewer can see; this view keeps the ones assigned to them. */
  reports: Report[];
  projects: ReportProject[];
  teams: ReportTeam[];
  /** The signed-in user's email. */
  me: string | undefined;
  /** Personal task list counts, for the tiles. */
  counts: TaskCounts;
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  onOpenReport: (id: string) => void;
  onSelectRoute: (route: ActiveRoute) => void;
  onOpenMobileMenu: () => void;
  onOpenSearch: () => void;
}

const ICON_SM = { width: "var(--icon-sm)", height: "var(--icon-sm)" } as const;
const ICON_MD = { width: "var(--icon-md)", height: "var(--icon-md)" } as const;
const ICON_LG = { width: "var(--icon-lg)", height: "var(--icon-lg)" } as const;

/** Open stages first; Done stays folded. */
const GROUPS: ReportStatus[] = ["in_progress", "new", "done"];

/**
 * My Work: every item assigned to me across teams, by stage, plus the way
 * into my personal task lists (Today, Inbox, Upcoming, Waiting).
 */
export const MyWorkView = memo(function MyWorkView({
  reports,
  projects,
  teams,
  me,
  counts,
  loading,
  error,
  selectedId,
  onOpenReport,
  onSelectRoute,
  onOpenMobileMenu,
  onOpenSearch,
}: MyWorkViewProps) {
  const [doneOpen, setDoneOpen] = useState(false);
  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const teamsById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const mine = useMemo(() => {
    if (!me) return [];
    const email = me.toLowerCase();
    return reports
      .filter((r) => r.owners.some((o) => o.toLowerCase() === email))
      .sort((a, b) => (b.updatedAt > a.updatedAt ? 1 : b.updatedAt < a.updatedAt ? -1 : 0));
  }, [reports, me]);
  const byStatus = useMemo(() => {
    const map = new Map<ReportStatus, Report[]>(GROUPS.map((s) => [s, []]));
    for (const r of mine) map.get(r.status)?.push(r);
    return map;
  }, [mine]);
  const openCount = mine.filter((r) => r.status !== "done").length;

  return (
    <TaskSheet>
      <StickyBlurHeader innerClassName="max-w-[1180px]" className="pb-1.5 md:pb-3 md:pt-4">
        <div className="o2-header-row">
          <AccountMenuButton onOpenMenu={onOpenMobileMenu} />
          <div className="min-w-0 flex-1 flex items-baseline gap-2 pl-2">
            <h1 className="o2-header-title truncate">My Work</h1>
            {openCount > 0 && <span className="o2-header-count">{openCount}</span>}
          </div>
          <button type="button" data-haptic className="o2-icon-btn" aria-label="Search" title="Search (Cmd+K)" onClick={onOpenSearch}>
            <Search style={ICON_MD} strokeWidth={1.75} />
          </button>
        </div>
      </StickyBlurHeader>

      {/* The Board's 1180px frame keeps the left edge still across tabs; the
          content keeps an 860px reading width inside it. */}
      <div className="max-w-[1180px] mx-auto px-3 sm:px-6 pb-28 md:pb-16">
        <div className="max-w-[860px] space-y-6">
          <section aria-labelledby="my-work-personal">
            <h2 id="my-work-personal" className="orbit-meta font-medium text-[var(--text-tertiary)] px-1 mb-2">
              Personal Tasks
            </h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {PERSONAL_LISTS.map((list) => {
                const Icon = list.icon;
                return (
                  <button
                    key={list.kind}
                    type="button"
                    data-haptic
                    onClick={() => onSelectRoute({ kind: list.kind })}
                    className="min-h-[var(--ctrl-touch-h)] flex items-center gap-2.5 px-3 py-2.5 rounded-[var(--radius-row)] bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-left cursor-pointer touch-manipulation transition-colors duration-150"
                  >
                    <Icon style={{ ...ICON_LG, color: paletteVar(list.tint) }} strokeWidth={1.75} aria-hidden />
                    <span className="flex-1 min-w-0 text-[14px] font-medium text-[var(--text-primary)] truncate">{list.label}</span>
                    <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{counts[list.kind] || ""}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => onSelectRoute({ kind: "all" })}
              className="mt-2 o2-row inline-flex items-center gap-1.5 px-2 rounded-[8px] orbit-meta text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <ListChecks style={ICON_SM} strokeWidth={1.75} aria-hidden />
              All tasks{counts.all ? ` · ${counts.all}` : ""}
            </button>
          </section>

          <section aria-labelledby="my-work-assigned">
            <h2 id="my-work-assigned" className="orbit-meta font-medium text-[var(--text-tertiary)] px-1 mb-2">
              Assigned to me
            </h2>
            {error ? (
              <p className="py-10 text-center text-[14px] text-[var(--text-secondary)]">{error}</p>
            ) : loading && mine.length === 0 ? (
              <p className="py-10 text-center orbit-meta text-[var(--text-tertiary)]">Loading…</p>
            ) : mine.length === 0 ? (
              <p className="py-10 text-center text-[14px] text-[var(--text-secondary)]">
                Nothing is assigned to you. Items you own on any team show here.
              </p>
            ) : (
              <div className="space-y-4">
                {GROUPS.map((status) => {
                  const items = byStatus.get(status) ?? [];
                  if (items.length === 0) return null;
                  const folded = status === "done" && !doneOpen;
                  return (
                    <div key={status}>
                      {status === "done" ? (
                        <button
                          type="button"
                          aria-expanded={doneOpen}
                          onClick={() => setDoneOpen((o) => !o)}
                          className="o2-row w-full flex items-center gap-1.5 px-1 orbit-meta font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <ChevronDown
                            style={ICON_SM}
                            strokeWidth={1.75}
                            className={cn("transition-transform duration-150", !doneOpen && "-rotate-90")}
                            aria-hidden
                          />
                          {REPORT_STATUS_LABELS[status]}
                          <span className="text-[var(--text-tertiary)] tabular-nums">{items.length}</span>
                        </button>
                      ) : (
                        <p className="px-1 pb-1 orbit-meta font-medium text-[var(--text-secondary)]">
                          {REPORT_STATUS_LABELS[status]} <span className="text-[var(--text-tertiary)] tabular-nums">{items.length}</span>
                        </p>
                      )}
                      {!folded && (
                        <ul className="space-y-1" aria-label={REPORT_STATUS_LABELS[status]}>
                          {items.map((r) => (
                            <WorkRow
                              key={r.id}
                              report={r}
                              selected={r.id === selectedId}
                              team={effectiveTeamIds(r, projectsById)
                                .map((id) => teamsById.get(id))
                                .find(Boolean)}
                              project={reportProjectIds(r)
                                .map((id) => projectsById.get(id))
                                .find(Boolean)}
                              onOpen={() => onOpenReport(r.id)}
                            />
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </TaskSheet>
  );
});

function WorkRow({
  report,
  team,
  project,
  selected,
  onOpen,
}: {
  report: Report;
  team: ReportTeam | undefined;
  project: ReportProject | undefined;
  selected: boolean;
  onOpen: () => void;
}) {
  const meta = TYPE_META[report.type];
  const TypeIcon = meta.icon;
  return (
    <li>
      <button
        type="button"
        data-haptic
        onClick={onOpen}
        aria-current={selected || undefined}
        className={cn(
          "w-full min-h-[var(--ctrl-touch-h)] flex items-center gap-2.5 px-3 py-2 rounded-[var(--radius-row)] text-left cursor-pointer touch-manipulation",
          "bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] transition-colors duration-150",
          selected && "border-[var(--focus-ring)]"
        )}
      >
        <TypeIcon style={{ ...ICON_MD, color: paletteVar(meta.tint) }} strokeWidth={1.75} aria-label={meta.one} />
        <span className="flex-1 min-w-0">
          <span className="block orbit-task-title text-[var(--text-primary)] truncate">{report.title}</span>
          <span className="mt-0.5 flex items-center gap-2.5 orbit-meta text-[var(--text-tertiary)] min-w-0">
            <span className="tabular-nums shrink-0">#{report.number}</span>
            {team && (
              <span className="inline-flex items-center gap-1 min-w-0">
                <TeamDot color={team.color} />
                <span className="truncate">{team.name}</span>
              </span>
            )}
            {project && (
              <span className="inline-flex items-center gap-1 min-w-0 max-md:hidden">
                <ProjectDot color={project.color} />
                <span className="truncate">{project.name}</span>
              </span>
            )}
            {report.needsInfo && <span className="shrink-0 text-[var(--p1-urgent)]">Needs info</span>}
          </span>
        </span>
      </button>
    </li>
  );
}
