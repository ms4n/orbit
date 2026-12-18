import { memo, useState, type CSSProperties } from "react";
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  Filter,
  Folder,
  Globe,
  Inbox,
  Layers,
  LogOut,
  Monitor,
  Moon,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  Sun,
  SunMedium,
  Trash2,
} from "./ui/Icon";
import type { Project, ReportProject, SavedView } from "@orbit/shared";
import type { ThemePreference } from "../hooks/useTheme";
import { Button, Input, Kbd, ProjectDot, cn } from "./ui";
import { cssColor, paletteVar } from "../lib/colors";
import { ALL_TEAMS, resolveSidebarTeams } from "../lib/teams";
import { ProjectMenu } from "./ProjectMenu";
import { ProfileMenu, type ProfileUser } from "./ProfileMenu";
import { TeamDot } from "./TeamSwitcher";

export type ActiveRoute =
  | { kind: "inbox" }
  | { kind: "today" }
  | { kind: "upcoming" }
  | { kind: "waiting" }
  | { kind: "all" }
  | { kind: "trash" }
  | { kind: "project"; projectId: string }
  | { kind: "saved-view"; viewId: string }
  /** The active team workspace's Kanban (Orbit 2.0); the team lives in useActiveTeam. */
  | { kind: "board" }
  /** Items assigned to me across teams, plus the way into personal tasks. */
  | { kind: "my-work" }
  | { kind: "roadmap" }
  /** One report project's items (the project workspace). */
  | { kind: "report-project"; projectId: string }
  /** Every report project, searchable. */
  | { kind: "report-projects" }
  | { kind: "design-system" };

/** Routes that show reports (a board, My Work or a project workspace), where a report opens over the page. */
export function isReportRoute(route: ActiveRoute): boolean {
  return route.kind === "board" || route.kind === "report-project" || route.kind === "my-work";
}

/** Personal task routes: they live under My Work in the phone dock. */
export const PERSONAL_TASK_KINDS = ["inbox", "today", "upcoming", "waiting", "all", "project", "saved-view"] as const;
export const isPersonalTaskRoute = (route: ActiveRoute): boolean =>
  (PERSONAL_TASK_KINDS as readonly string[]).includes(route.kind);

export interface TaskCounts {
  inbox: number;
  today: number;
  upcoming: number;
  waiting: number;
  all: number;
}

/** A report project row in the sidebar: the project and its open items. */
export interface ReportProjectNavItem {
  project: ReportProject;
  /** New and in-progress items, every type together. */
  open: number;
  /** Owning team label, shown quietly when viewing All teams. */
  teamName?: string;
}

/** The Projects rows: scoped to the active team (or all teams when ALL_TEAMS is open). */
export interface ReportProjectsNav {
  items: ReportProjectNavItem[];
  /** Total projects in the active scope. */
  total: number;
  /** Active team name for the section heading ("Projects · Marketing"), or undefined when unscoped / single-team. */
  scopeLabel?: string;
  /** Unassigned projects (teamId = null) shown to super admins for one-click triage. */
  unassignedCount?: number;
}

/** A team workspace row (sidebar, drawer, switcher). */
export interface TeamNavItem {
  /** Its workspace key (slug). */
  key: string;
  name: string;
  color: string;
  isPublic: boolean;
  /** The viewer is in it. */
  mine: boolean;
  /** Open items on its board. */
  open: number;
}

/** Amber "<N> today" pill: today's tasks, one click away while Today has no row of its own. */
export const TODAY_PILL_STYLE: CSSProperties = {
  color: "var(--palette-orange)",
  backgroundColor: "color-mix(in srgb, var(--palette-orange) 14%, transparent)",
};
export const TODAY_PILL_ACTIVE_STYLE: CSSProperties = {
  color: "var(--palette-orange)",
  backgroundColor: "color-mix(in srgb, var(--palette-orange) 24%, transparent)",
  boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--palette-orange) 45%, transparent)",
};

/** In the Works as visitors see it (Roadmap): reached from the team menu and Cmd+K. */
export const ROADMAP_ITEM = { label: "Roadmap", icon: Globe, tint: "teal" } as const;

/** The personal task lists under My Work, in order. */
export const PERSONAL_LISTS = [
  { kind: "inbox", label: "Inbox", icon: Inbox, tint: "blue" },
  { kind: "today", label: "Today", icon: SunMedium, tint: "orange" },
  { kind: "upcoming", label: "Upcoming", icon: Calendar, tint: "red" },
  { kind: "waiting", label: "Waiting", icon: Clock, tint: "purple" },
] as const;

/** Outlined secondary button, as on the "+ N" quick-capture button. */
export const OUTLINED_BUTTON =
  "h-7 pl-1.5 pr-2 inline-flex items-center gap-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-[0_1px_1px_rgba(0,0,0,0.04)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors duration-150 cursor-pointer";

const ICON_SM = { width: "var(--icon-sm)", height: "var(--icon-sm)" };
const ICON_MD = { width: "var(--icon-md)", height: "var(--icon-md)" };
const STROKE = 1.75;

interface SidebarProps {
  route: ActiveRoute;
  projects: Project[];
  savedViews: SavedView[];
  /** Open top-level task count per project id. */
  projectCounts?: Map<string, number>;
  counts: TaskCounts;
  /** Visible team workspaces, own teams first. */
  teams: TeamNavItem[];
  /** The workspace on the board: a team key or ALL_TEAMS. */
  activeTeam: string;
  onSelectTeam: (key: string) => void;
  /** Open items assigned to me. */
  myWorkCount: number;
  reportProjects?: ReportProjectsNav;
  isSuperAdmin?: boolean;
  /** Short team/role summary shown under the user's name in the account row. */
  teamSummary?: string;
  /** Opens Settings directly on Teams & Projects. */
  onOpenTeamSetup?: () => void;
  /** Opens the Projects directory pre-filtered to Unassigned projects. */
  onOpenUnassignedProjects?: () => void;
  /** The Personal Tasks section is folded shut (remembered between visits). */
  tasksCollapsed: boolean;
  onToggleTasks: () => void;
  themePref: ThemePreference;
  onCycleTheme: () => void;
  onSelectRoute: (route: ActiveRoute) => void;
  onQuickCapture: () => void;
  onOpenCommandPalette: () => void;
  onOpenViewBuilder: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  onCreateProject: (name: string) => void;
  onUpdateProject: (id: string, data: { name?: string; color?: string }) => void;
  onDeleteProject: (id: string) => void;
  onLogout: () => void;
  user?: ProfileUser;
}

const NAV_ROW =
  "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[8px] orbit-nav-item hover:bg-[var(--bg-hover)] cursor-pointer";
const navRow = (active: boolean) => ({
  backgroundColor: active ? "var(--bg-active)" : undefined,
  color: active ? "var(--accent-primary)" : "var(--text-primary)",
});

/** A section heading, optionally a fold toggle. */
function SectionTitle({ children }: { children: string }) {
  return (
    <div className="flex items-center px-2.5 mb-1 min-h-7">
      <span className="orbit-section-header text-[var(--text-tertiary)]">{children}</span>
    </div>
  );
}

export const Sidebar = memo(function Sidebar({
  route,
  projects,
  savedViews,
  projectCounts,
  counts,
  teams,
  activeTeam,
  onSelectTeam,
  myWorkCount,
  reportProjects,
  isSuperAdmin = false,
  teamSummary,
  onOpenTeamSetup,
  onOpenUnassignedProjects,
  tasksCollapsed,
  onToggleTasks,
  themePref,
  onCycleTheme,
  onSelectRoute,
  onQuickCapture,
  onOpenCommandPalette,
  onOpenViewBuilder,
  onOpenSettings,
  onOpenHelp,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onLogout,
  user,
}: SidebarProps) {
  const [addingProject, setAddingProject] = useState(false);
  const [projectName, setProjectName] = useState("");
  const pinnedViews = savedViews.filter((v) => v.pinned);
  const tasksId = "sidebar-tasks";
  const onBoard = route.kind === "board";
  const teamLayout = resolveSidebarTeams(teams, isSuperAdmin);
  const unassignedCount = reportProjects?.unassignedCount ?? 0;

  return (
    <aside className="hidden md:flex w-[240px] surface-z1 rounded-[12px] shrink-0 flex-col justify-between py-3 px-2.5 select-none">
      <div className="space-y-4 overflow-y-auto">
        {/* Right padding leaves room for the sidebar toggle, which rests there (SidebarToggle) */}
        <div className="flex items-center justify-between pl-2 pr-[36px] min-h-8">
          <div className="flex items-center gap-2">
            <img
              src="/icons/orbit-logo-64.png"
              alt=""
              width={20}
              height={20}
              className="w-5 h-5 shrink-0 select-none"
              draggable={false}
            />
            <span className="text-[14px] font-semibold tracking-[-0.02em]">Orbit</span>
          </div>
          <div className="flex items-center">
            <button
              type="button"
              onClick={onQuickCapture}
              title="Quick Capture (N)"
              aria-label="Quick Capture"
              aria-keyshortcuts="N"
              className={OUTLINED_BUTTON}
            >
              <Plus style={ICON_SM} strokeWidth={STROKE} />
              <span className="text-[11px] font-medium leading-none text-[var(--text-tertiary)]">N</span>
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[12.5px] text-[var(--text-tertiary)] hover:border-[var(--border-strong)] cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Search style={ICON_SM} strokeWidth={STROKE} /> Search…
          </span>
          <Kbd>⌘K</Kbd>
        </button>

        {/* ---- My Work: assigned to me across teams ---- */}
        <button
          type="button"
          onClick={() => onSelectRoute({ kind: "my-work" })}
          aria-current={route.kind === "my-work" ? "page" : undefined}
          style={navRow(route.kind === "my-work")}
          className={NAV_ROW}
        >
          <span className="flex items-center gap-2.5">
            <CheckCircle2 style={{ ...ICON_MD, color: paletteVar("orange") }} strokeWidth={STROKE} />
            My Work
          </span>
          {myWorkCount > 0 && (
            <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums" title={`${myWorkCount} open, assigned to you`}>
              {myWorkCount}
            </span>
          )}
        </button>

        {/* ---- Workspaces / Teams (Option A: adaptive to 0, 1, or N teams) ---- */}
        <div className="space-y-3">
          <div>
            {teamLayout.showTeamsHeading && <SectionTitle>{teamLayout.teamsHeading}</SectionTitle>}
            <div className="space-y-0.5">
              {teamLayout.showAllWorkRow && (
                <button
                  type="button"
                  onClick={() => onSelectTeam(ALL_TEAMS)}
                  aria-current={onBoard && activeTeam === ALL_TEAMS ? "page" : undefined}
                  style={navRow(onBoard && activeTeam === ALL_TEAMS)}
                  className={NAV_ROW}
                >
                  <span className="flex items-center gap-2.5">
                    <Layers style={{ ...ICON_MD, color: paletteVar("indigo") }} strokeWidth={STROKE} />
                    All Work
                  </span>
                </button>
              )}
              {teamLayout.primary.map((t) => {
                const active = onBoard && activeTeam === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => onSelectTeam(t.key)}
                    aria-current={active ? "page" : undefined}
                    style={navRow(active)}
                    className={NAV_ROW}
                  >
                    <span className="min-w-0 flex items-center gap-2.5">
                      <span className="w-4 shrink-0 inline-flex justify-center">
                        <TeamDot color={t.color} className="w-2.5 h-2.5" />
                      </span>
                      <span className="truncate">{t.name}</span>
                      {t.isPublic && (
                        <Globe
                          className="shrink-0 text-[var(--text-tertiary)]"
                          style={ICON_SM}
                          strokeWidth={STROKE}
                          aria-label="Public team"
                        />
                      )}
                    </span>
                    {t.open > 0 && <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{t.open}</span>}
                  </button>
                );
              })}
              {teamLayout.showAllTeamsRow && (
                <button
                  type="button"
                  onClick={() => onSelectTeam(ALL_TEAMS)}
                  aria-current={onBoard && activeTeam === ALL_TEAMS ? "page" : undefined}
                  style={navRow(onBoard && activeTeam === ALL_TEAMS)}
                  className={NAV_ROW}
                >
                  <span className="flex items-center gap-2.5">
                    <Layers style={{ ...ICON_MD, color: paletteVar("indigo") }} strokeWidth={STROKE} />
                    All teams
                  </span>
                </button>
              )}
            </div>
          </div>

          {teamLayout.publicOthers.length > 0 && (
            <div>
              <SectionTitle>Public teams</SectionTitle>
              <div className="space-y-0.5">
                {teamLayout.publicOthers.map((t) => {
                  const active = onBoard && activeTeam === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => onSelectTeam(t.key)}
                      aria-current={active ? "page" : undefined}
                      style={navRow(active)}
                      className={NAV_ROW}
                    >
                      <span className="min-w-0 flex items-center gap-2.5">
                        <span className="w-4 shrink-0 inline-flex justify-center">
                          <TeamDot color={t.color} className="w-2.5 h-2.5" />
                        </span>
                        <span className="truncate">{t.name}</span>
                        <Globe
                          className="shrink-0 text-[var(--text-tertiary)]"
                          style={ICON_SM}
                          strokeWidth={STROKE}
                          aria-label="View only public team"
                        />
                      </span>
                      {t.open > 0 && <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{t.open}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {teamLayout.showAllWorkRow && isSuperAdmin && unassignedCount > 0 && onOpenTeamSetup && (
            <button
              type="button"
              onClick={onOpenTeamSetup}
              className="w-full px-2.5 py-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-left text-[11.5px] leading-[15px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <span className="font-medium text-[var(--text-primary)]">{unassignedCount} projects</span> have no team yet ·{" "}
              <span className="text-[var(--accent-primary)] font-medium">Set up teams</span>
            </button>
          )}
        </div>

        {reportProjects && (reportProjects.total > 0 || (isSuperAdmin && teams.length > 0 && unassignedCount > 0)) && (
          <div>
            <SectionTitle>
              {reportProjects.scopeLabel ? `Projects · ${reportProjects.scopeLabel}` : "Projects"}
            </SectionTitle>
            <div className="space-y-0.5">
              {reportProjects.items.map(({ project, open, teamName }) => {
                const active = route.kind === "report-project" && route.projectId === project.id;
                return (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => onSelectRoute({ kind: "report-project", projectId: project.id })}
                    aria-current={active ? "page" : undefined}
                    style={{ backgroundColor: active ? "var(--bg-active)" : undefined }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[8px] orbit-nav-item text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <span className="w-4 shrink-0 inline-flex justify-center">
                      <ProjectDot color={project.color} className="w-2.5 h-2.5" />
                    </span>
                    <span className="truncate flex-1 text-left">{project.name}</span>
                    {teamName && (
                      <span className="shrink-0 text-[10.5px] text-[var(--text-tertiary)] truncate max-w-[68px]">
                        {teamName}
                      </span>
                    )}
                    {open > 0 && (
                      <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums" title={`${open} open`}>
                        {open}
                      </span>
                    )}
                  </button>
                );
              })}
              {isSuperAdmin && teams.length > 0 && unassignedCount > 0 && onOpenUnassignedProjects && (
                <button
                  type="button"
                  onClick={onOpenUnassignedProjects}
                  className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[8px] orbit-nav-item text-[var(--palette-orange)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Folder className="shrink-0" style={ICON_SM} strokeWidth={STROKE} />
                  <span className="flex-1 text-left truncate">Unassigned</span>
                  <span className="orbit-meta tabular-nums">{unassignedCount}</span>
                </button>
              )}
              {reportProjects.total > 0 && (
                <AllProjectsRow
                  total={reportProjects.total}
                  active={route.kind === "report-projects"}
                  onClick={() => onSelectRoute({ kind: "report-projects" })}
                />
              )}
            </div>
          </div>
        )}

        {/* ---- Personal Tasks: folds shut; Today stays one click away as the amber pill ---- */}
        <div className="pt-3 border-t border-[var(--border-hairline)]">
          <div className="flex items-center gap-1 pr-0.5 mb-1 min-h-7">
            <button
              type="button"
              onClick={onToggleTasks}
              aria-expanded={!tasksCollapsed}
              aria-controls={tasksId}
              className="flex-1 min-w-0 flex items-center gap-1.5 pl-2.5 pr-1 h-7 rounded-[8px] text-left hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <span className="orbit-section-header text-[var(--text-tertiary)]">Personal Tasks</span>
              <ChevronDown
                aria-hidden
                className={cn(
                  "text-[var(--text-tertiary)] transition-transform duration-200 ease-[var(--ease-orbit)] motion-reduce:transition-none",
                  tasksCollapsed && "-rotate-90"
                )}
                style={ICON_SM}
                strokeWidth={STROKE}
              />
              {tasksCollapsed && counts.all > 0 && (
                <span className="ml-auto orbit-meta text-[var(--text-tertiary)] tabular-nums" title={`${counts.all} open tasks`}>
                  {counts.all}
                </span>
              )}
            </button>
            {tasksCollapsed && counts.today > 0 && (
              <TodayPill count={counts.today} active={route.kind === "today"} onClick={() => onSelectRoute({ kind: "today" })} />
            )}
            {!tasksCollapsed && (
              <Button
                variant="ghost"
                size="icon"
                className="-mr-[5px]"
                onClick={() => setAddingProject((v) => !v)}
                aria-label="New task project"
                title="New task project"
              >
                <Plus style={ICON_SM} strokeWidth={STROKE} />
              </Button>
            )}
          </div>

          {!tasksCollapsed && (
            <div id={tasksId} className="space-y-0.5">
              {PERSONAL_LISTS.map((item) => {
                const Icon = item.icon;
                const active = route.kind === item.kind;
                const count = counts[item.kind];
                return (
                  <button
                    key={item.kind}
                    type="button"
                    // A task row dragged here moves to this list (TaskListView).
                    data-task-drop={item.kind === "inbox" || item.kind === "today" ? item.kind : undefined}
                    onClick={() => onSelectRoute({ kind: item.kind })}
                    aria-current={active ? "page" : undefined}
                    style={navRow(active)}
                    className={NAV_ROW}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon style={{ ...ICON_MD, color: paletteVar(item.tint) }} strokeWidth={STROKE} />
                      {item.label}
                    </span>
                    {count > 0 && <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{count}</span>}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => onSelectRoute({ kind: "all" })}
                aria-current={route.kind === "all" ? "page" : undefined}
                style={navRow(route.kind === "all")}
                className={NAV_ROW}
              >
                <span className="flex items-center gap-2.5">
                  <Layers style={{ ...ICON_MD, color: paletteVar("indigo") }} strokeWidth={STROKE} />
                  All tasks
                </span>
                {counts.all > 0 && <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{counts.all}</span>}
              </button>

              {addingProject && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (projectName.trim()) {
                      onCreateProject(projectName.trim());
                      setProjectName("");
                      setAddingProject(false);
                    }
                  }}
                  className="px-2 pt-1 pb-0.5"
                >
                  <Input
                    autoFocus
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    onBlur={() => setAddingProject(false)}
                    placeholder="Task project name..."
                  />
                </form>
              )}

              {projects.map((p) => (
                <ProjectRow
                  key={p.id}
                  project={p}
                  active={route.kind === "project" && route.projectId === p.id}
                  count={projectCounts?.get(p.id) ?? 0}
                  onSelect={() => onSelectRoute({ kind: "project", projectId: p.id })}
                  onUpdate={(data) => onUpdateProject(p.id, data)}
                  onDelete={() => onDeleteProject(p.id)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Shown only when there is something in it; ⌘K reaches every view and makes new ones. */}
        {pinnedViews.length > 0 && (
          <div>
            <div className="flex items-center justify-between px-2.5 mb-1">
              <span className="orbit-section-header text-[var(--text-tertiary)]">Smart Views</span>
              <Button variant="ghost" size="icon" className="-mr-[7px]" onClick={onOpenViewBuilder} aria-label="New smart view">
                <Plus style={ICON_SM} strokeWidth={STROKE} />
              </Button>
            </div>
            <div className="space-y-0.5">
              {pinnedViews.map((v) => {
                const active = route.kind === "saved-view" && route.viewId === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onSelectRoute({ kind: "saved-view", viewId: v.id })}
                    style={{ backgroundColor: active ? "var(--bg-active)" : undefined }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[8px] orbit-nav-item text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <Filter className="shrink-0" style={{ ...ICON_SM, color: cssColor(v.color) }} strokeWidth={STROKE} />
                    <span className="truncate">{v.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="space-y-0.5 pt-2 border-t border-[var(--border-hairline)]">
        <button
          type="button"
          onClick={() => onSelectRoute({ kind: "trash" })}
          style={{ backgroundColor: route.kind === "trash" ? "var(--bg-active)" : undefined }}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[8px] text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <Trash2 style={ICON_SM} strokeWidth={STROKE} /> Trash
        </button>
        <button
          type="button"
          onClick={onOpenSettings}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[8px] text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <Settings style={ICON_SM} strokeWidth={STROKE} /> Settings
        </button>

        <div className="flex items-center gap-1 pt-1">
          {user && <ProfileMenu user={user} teamSummary={teamSummary} onOpenSettings={onOpenSettings} onOpenHelp={onOpenHelp} />}
          <Button
            variant="ghost"
            size="icon"
            className={user ? "shrink-0" : undefined}
            onClick={onCycleTheme}
            title={`Theme: ${themePref} (click to cycle)`}
            aria-label="Cycle theme"
          >
            {themePref === "dark" ? (
              <Moon style={ICON_SM} strokeWidth={STROKE} />
            ) : themePref === "light" ? (
              <Sun style={ICON_SM} strokeWidth={STROKE} />
            ) : (
              <Monitor style={ICON_SM} strokeWidth={STROKE} />
            )}
          </Button>
          {!user && (
            <Button variant="ghost" size="icon" onClick={onLogout} title="Sign out" aria-label="Sign out">
              <LogOut style={ICON_SM} strokeWidth={STROKE} />
            </Button>
          )}
        </div>
      </div>
    </aside>
  );
});

/** The amber "<N> today" pill; a task row dropped on it is scheduled for today (TaskListView). */
function TodayPill({ count, active, onClick }: { count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      data-task-drop="today"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      title="Open Today"
      aria-label={`${count} today: open Today`}
      style={active ? TODAY_PILL_ACTIVE_STYLE : TODAY_PILL_STYLE}
      className="shrink-0 inline-flex items-center h-[18px] px-1.5 rounded-full text-[11px] leading-none font-medium tabular-nums whitespace-nowrap cursor-pointer hover:brightness-110 transition-[filter,background-color] duration-150"
    >
      {count} today
    </button>
  );
}

/** "All projects": a full row with the total when there are more than the top five, else a quiet link. */
function AllProjectsRow({ total, active, onClick }: { total: number; active: boolean; onClick: () => void }) {
  if (total > 5) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? "page" : undefined}
        style={{
          backgroundColor: active ? "var(--bg-active)" : undefined,
          color: active ? "var(--accent-primary)" : "var(--text-secondary)",
        }}
        className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-[8px] orbit-nav-item hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
      >
        <Folder className="shrink-0 text-[var(--text-tertiary)]" style={ICON_SM} strokeWidth={STROKE} />
        <span className="flex-1 text-left">All projects</span>
        <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{total}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      style={{ backgroundColor: active ? "var(--bg-active)" : undefined }}
      className="w-full flex items-center gap-2 px-2.5 py-1 rounded-[8px] text-[12px] font-medium text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
    >
      All projects
    </button>
  );
}

function ProjectRow({
  project,
  active,
  count,
  onSelect,
  onUpdate,
  onDelete,
}: {
  project: Project;
  active: boolean;
  count: number;
  onSelect: () => void;
  onUpdate: (data: { name?: string; color?: string }) => void;
  onDelete: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div
      className="group relative"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
    >
      <button
        type="button"
        data-task-drop={`project:${project.id}`}
        onClick={onSelect}
        style={{ backgroundColor: active || menuOpen ? "var(--bg-active)" : undefined }}
        className="w-full flex items-center gap-2.5 pl-2.5 pr-8 py-1.5 rounded-[8px] orbit-nav-item text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
      >
        <ProjectDot color={project.color} className="w-2.5 h-2.5" />
        <span className="truncate flex-1 text-left">{project.name}</span>
      </button>
      <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center">
        {count > 0 && (
          <span
            className="orbit-meta text-[var(--text-tertiary)] pr-1 pointer-events-none group-hover:hidden data-[open]:hidden"
            data-open={menuOpen || undefined}
          >
            {count}
          </span>
        )}
        <ProjectMenu
          project={project}
          open={menuOpen}
          onOpenChange={setMenuOpen}
          onUpdate={onUpdate}
          onDelete={onDelete}
        >
          <button
            type="button"
            aria-label={`${project.name} options`}
            data-open={menuOpen || undefined}
            className="hidden group-hover:inline-flex data-[open]:inline-flex focus-visible:inline-flex items-center justify-center w-5 h-5 rounded-[5px] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <MoreHorizontal style={ICON_SM} strokeWidth={STROKE} />
          </button>
        </ProjectMenu>
      </div>
    </div>
  );
}
