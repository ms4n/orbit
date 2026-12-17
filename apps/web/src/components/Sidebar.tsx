import { useState, type CSSProperties } from "react";
import {
  Bug,
  ChevronDown,
  Filter,
  Folder,
  Globe,
  Inbox,
  Layers,
  Lightbulb,
  LogOut,
  Monitor,
  Moon,
  MoreHorizontal,
  Plus,
  Search,
  Sun,
  Trash2,
  type IconComponent,
} from "./ui/Icon";
import type { Project, ReportProject, ReportType, SavedView } from "@orbit/shared";
import type { ThemePreference } from "../hooks/useTheme";
import { Button, Input, Kbd, ProjectDot, cn } from "./ui";
import { cssColor, paletteVar, type PaletteKey } from "../lib/colors";
import { ProjectMenu } from "./ProjectMenu";
import { ProfileMenu, type ProfileUser } from "./ProfileMenu";

export type ActiveRoute =
  | { kind: "inbox" }
  | { kind: "today" }
  | { kind: "upcoming" }
  | { kind: "waiting" }
  | { kind: "all" }
  | { kind: "trash" }
  | { kind: "project"; projectId: string }
  | { kind: "saved-view"; viewId: string }
  | { kind: "reports"; type: ReportType }
  | { kind: "roadmap" }
  /** One report project's bugs and features (the project workspace). */
  | { kind: "report-project"; projectId: string }
  /** Every report project, searchable. */
  | { kind: "report-projects" }
  | { kind: "design-system" };

/** Routes that show reports (a board or a project workspace), where a report opens over the page. */
export function isReportRoute(route: ActiveRoute): boolean {
  return route.kind === "reports" || route.kind === "report-project";
}

export interface TaskCounts {
  inbox: number;
  today: number;
  upcoming: number;
  waiting: number;
  all: number;
}

/** A report project row in the sidebar: the project and its open bugs and features. */
export interface ReportProjectNavItem {
  project: ReportProject;
  /** New and in-progress reports, bugs and features together. */
  open: number;
}

/** The Projects rows under Feedback: the steady top few, plus the open one when it isn't among them. */
export interface ReportProjectsNav {
  items: ReportProjectNavItem[];
  /** Every report project. */
  total: number;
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

/** The team's bug report and feature request boards (shared by every Orbit user). */
export const FEEDBACK_ITEMS: Array<{ type: ReportType; label: string; icon: IconComponent; tint: PaletteKey }> = [
  { type: "bug", label: "Bug Reports", icon: Bug, tint: "red" },
  { type: "feature", label: "Feature Requests", icon: Lightbulb, tint: "yellow" },
];

/** In the Works as visitors see it, after the two boards. */
export const ROADMAP_ITEM: { label: string; icon: IconComponent; tint: PaletteKey } = {
  label: "Roadmap",
  icon: Globe,
  tint: "teal",
};

/** Outlined secondary button, as on the "+ N" quick-capture button. */
export const OUTLINED_BUTTON =
  "h-7 pl-1.5 pr-2 inline-flex items-center gap-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-[0_1px_1px_rgba(0,0,0,0.04)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors duration-150 cursor-pointer";

interface SidebarProps {
  route: ActiveRoute;
  projects: Project[];
  savedViews: SavedView[];
  /** Open top-level task count per project id. */
  projectCounts?: Map<string, number>;
  counts: TaskCounts;
  /** How many reports are still New on each feedback board. */
  feedbackCounts?: { bug: number; feature: number };
  reportProjects?: ReportProjectsNav;
  /** The Tasks section is folded shut (remembered between visits). */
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

export function Sidebar({
  route,
  projects,
  savedViews,
  projectCounts,
  counts,
  feedbackCounts,
  reportProjects,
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

  const navRow = (active: boolean) => ({
    backgroundColor: active ? "var(--bg-active)" : undefined,
    color: active ? "var(--accent-primary)" : "var(--text-primary)",
  });
  const NAV_ROW =
    "w-full flex items-center justify-between px-2.5 py-1.5 rounded-[8px] orbit-nav-item hover:bg-[var(--bg-hover)] cursor-pointer";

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
              <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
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
            <Search className="w-3.5 h-3.5" strokeWidth={1.5} /> Search…
          </span>
          <Kbd>⌘K</Kbd>
        </button>

        {/* ---- Tasks: Inbox and All; Today is the amber pill, the rest live in ⌘K ---- */}
        <div>
          <div className="flex items-center gap-1 pr-0.5 mb-1 min-h-7">
            <button
              type="button"
              onClick={onToggleTasks}
              aria-expanded={!tasksCollapsed}
              aria-controls={tasksId}
              className="flex-1 min-w-0 flex items-center gap-1.5 pl-2.5 pr-1 h-7 rounded-[8px] text-left hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <span className="orbit-section-header text-[var(--text-tertiary)]">Tasks</span>
              <ChevronDown
                aria-hidden
                className={cn(
                  "w-3 h-3 text-[var(--text-tertiary)] transition-transform duration-200 ease-[var(--ease-orbit)] motion-reduce:transition-none",
                  tasksCollapsed && "-rotate-90"
                )}
                strokeWidth={2}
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
                <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
              </Button>
            )}
          </div>

          {!tasksCollapsed && (
            <div id={tasksId} className="space-y-0.5">
              <button
                type="button"
                // A task row dragged here moves to this list (TaskListView).
                data-task-drop="inbox"
                onClick={() => onSelectRoute({ kind: "inbox" })}
                style={navRow(route.kind === "inbox")}
                className={NAV_ROW}
              >
                <span className="flex items-center gap-2.5">
                  <Inbox className="w-4 h-4" strokeWidth={1.5} style={{ color: paletteVar("blue") }} />
                  Inbox
                </span>
                {counts.inbox > 0 && <span className="orbit-meta text-[var(--text-tertiary)]">{counts.inbox}</span>}
              </button>

              {/* The All row: one stretched button under the row, so the Today pill (a sibling) never nests in it. */}
              <div
                style={navRow(route.kind === "all")}
                className="relative flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[8px] orbit-nav-item hover:bg-[var(--bg-hover)]"
              >
                <button
                  type="button"
                  onClick={() => onSelectRoute({ kind: "all" })}
                  aria-current={route.kind === "all" ? "page" : undefined}
                  aria-label={`All tasks${counts.all > 0 ? `, ${counts.all}` : ""}`}
                  className="absolute inset-0 rounded-[8px] cursor-pointer"
                />
                <span className="flex items-center gap-2.5 pointer-events-none">
                  <Layers className="w-4 h-4" strokeWidth={1.5} style={{ color: paletteVar("indigo") }} />
                  All
                </span>
                <span className="flex items-center gap-1.5">
                  {counts.today > 0 && (
                    <span className="relative z-[1] flex">
                      <TodayPill count={counts.today} active={route.kind === "today"} onClick={() => onSelectRoute({ kind: "today" })} />
                    </span>
                  )}
                  {counts.all > 0 && (
                    <span className="orbit-meta text-[var(--text-tertiary)] pointer-events-none">{counts.all}</span>
                  )}
                </span>
              </div>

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
            {/* The + buttons sit 7px further right (-mr-[7px]) so their icons line up with the counts below. */}
            <div className="flex items-center justify-between px-2.5 mb-1">
              <span className="orbit-section-header text-[var(--text-tertiary)]">Smart Views</span>
              <Button variant="ghost" size="icon" className="-mr-[7px]" onClick={onOpenViewBuilder} aria-label="New smart view">
                <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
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
                    <Filter className="w-3.5 h-3.5 shrink-0" style={{ color: cssColor(v.color) }} strokeWidth={1.5} />
                    <span className="truncate">{v.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="pt-3 border-t border-[var(--border-hairline)]">
          <div className="flex items-center px-2.5 mb-1 min-h-7">
            <span className="orbit-section-header text-[var(--text-tertiary)]">Feedback</span>
          </div>
          <div className="space-y-0.5">
            {FEEDBACK_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = route.kind === "reports" && route.type === item.type;
              const count = feedbackCounts?.[item.type] ?? 0;
              return (
                <button
                  key={item.type}
                  type="button"
                  onClick={() => onSelectRoute({ kind: "reports", type: item.type })}
                  style={navRow(active)}
                  className={NAV_ROW}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4" strokeWidth={1.5} style={{ color: paletteVar(item.tint) }} />
                    {item.label}
                  </span>
                  {count > 0 && (
                    <span className="orbit-meta text-[var(--text-tertiary)]" title={`${count} new`}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => onSelectRoute({ kind: "roadmap" })}
              style={navRow(route.kind === "roadmap")}
              className={NAV_ROW}
            >
              <span className="flex items-center gap-2.5">
                <ROADMAP_ITEM.icon className="w-4 h-4" strokeWidth={1.5} style={{ color: paletteVar(ROADMAP_ITEM.tint) }} />
                {ROADMAP_ITEM.label}
              </span>
            </button>
          </div>
        </div>

        {reportProjects && reportProjects.total > 0 && (
          <div>
            <div className="flex items-center px-2.5 mb-1 min-h-7">
              <span className="orbit-section-header text-[var(--text-tertiary)]">Projects</span>
            </div>
            <div className="space-y-0.5">
              {reportProjects.items.map(({ project, open }) => {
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
                    <ProjectDot color={project.color} className="w-2.5 h-2.5" />
                    <span className="truncate flex-1 text-left">{project.name}</span>
                    {open > 0 && (
                      <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums" title={`${open} open`}>
                        {open}
                      </span>
                    )}
                  </button>
                );
              })}
              <AllProjectsRow
                total={reportProjects.total}
                active={route.kind === "report-projects"}
                onClick={() => onSelectRoute({ kind: "report-projects" })}
              />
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
          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} /> Trash
        </button>

        <div className="flex items-center gap-1 pt-1">
          {user && (
            <ProfileMenu user={user} onOpenSettings={onOpenSettings} onOpenHelp={onOpenHelp} />
          )}
          <Button
            variant="ghost"
            size="icon"
            className={user ? "shrink-0" : undefined}
            onClick={onCycleTheme}
            title={`Theme: ${themePref} (click to cycle)`}
            aria-label="Cycle theme"
          >
            {themePref === "dark" ? (
              <Moon className="w-3.5 h-3.5" strokeWidth={1.5} />
            ) : themePref === "light" ? (
              <Sun className="w-3.5 h-3.5" strokeWidth={1.5} />
            ) : (
              <Monitor className="w-3.5 h-3.5" strokeWidth={1.5} />
            )}
          </Button>
          {!user && (
            <Button variant="ghost" size="icon" onClick={onLogout} title="Sign out" aria-label="Sign out">
              <LogOut className="w-3.5 h-3.5" strokeWidth={1.5} />
            </Button>
          )}
        </div>
      </div>
    </aside>
  );
}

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
        <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.5} />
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
            <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </ProjectMenu>
      </div>
    </div>
  );
}
