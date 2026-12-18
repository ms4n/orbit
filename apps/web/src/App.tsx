import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  REPORT_TYPE_LABELS,
  getLocalToday,
  reportProjectIds,
  type Category,
  type Label,
  type Project,
  type Reminder,
  type Report,
  type ReportType,
  type ReportsPayload,
  type SavedView,
  type Section,
  type Task,
  type TaskPriority,
} from "@orbit/shared";
import { useOrbitData } from "./hooks/useOrbitData";
import { REPORTS_KEY, REPORT_COMMENTS_KEY, useReports } from "./hooks/useReports";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { useTheme } from "./hooks/useTheme";
import { useAccounts } from "./hooks/useAccounts";
import { SidebarContext, useSidebarState } from "./hooks/useSidebar";
import { useInspectorWidth } from "./hooks/useInspectorWidth";
import { SidebarToggle } from "./components/SidebarToggle";
import { useMediaQuery } from "./hooks/useMediaQuery";
import { useEdgeSwipeOpen } from "./hooks/useEdgeSwipeOpen";
import { PANEL_TRANSITION } from "./lib/motion";
import { BottomSheet } from "./components/ui";
import { UnauthorizedError, api } from "./lib/api";
import { Sidebar, isReportRoute, type ActiveRoute, type ReportProjectsNav, type TeamNavItem } from "./components/Sidebar";
import { TeamSwitcher, type SwitcherTeam } from "./components/TeamSwitcher";
import { TYPE_META } from "./components/reportTypeMeta";
import { initialTeamParam, useActiveTeam } from "./hooks/useActiveTeam";
import {
  ALL_TEAMS,
  boardTypes,
  canEditReport,
  effectiveTeamIds,
  findTeam,
  isInTeam,
  orderTeams,
  publicBoardUrl,
  teamKey,
  teamProjects,
  viewerTeamSummary,
} from "./lib/teams";
import { useReportProjectRanking } from "./hooks/useReportProjectRanking";
import { useStoredFlag } from "./hooks/useStoredFlag";
import { MobileNav } from "./components/MobileNav";
import { MobileDrawer } from "./components/MobileDrawer";
import { StatusBanners, UndoToast } from "./components/UndoToast";
import { SignInScreen } from "./components/SignInScreen";
import type { SettingsTab } from "./components/SettingsModal";

// Internal only: kept out of the main bundle and reachable only in dev builds.
const DesignSystemView = lazy(() => import("./views/DesignSystemView").then((m) => ({ default: m.DesignSystemView })));
// In the Works as visitors see it; shares its chunk with the public /board page.
const RoadmapView = lazy(() => import("./views/RoadmapView").then((m) => ({ default: m.RoadmapView })));
// Lazy-loaded heavy editors, inspectors, and infrequent dialogs to keep initial bundle lean.
const TaskInspector = lazy(() => import("./components/TaskInspector").then((m) => ({ default: m.TaskInspector })));
const ReportPanel = lazy(() => import("./components/ReportPanel").then((m) => ({ default: m.ReportPanel })));
const ReportSheet = lazy(() => import("./components/ReportSheet").then((m) => ({ default: m.ReportSheet })));
const NewReportDialog = lazy(() => import("./components/NewReportDialog").then((m) => ({ default: m.NewReportDialog })));
const QuickCaptureModal = lazy(() => import("./components/QuickCaptureModal").then((m) => ({ default: m.QuickCaptureModal })));
const CommandPalette = lazy(() => import("./components/CommandPalette").then((m) => ({ default: m.CommandPalette })));
const KeyboardHelpModal = lazy(() => import("./components/KeyboardHelpModal").then((m) => ({ default: m.KeyboardHelpModal })));
const ReschedulePopover = lazy(() => import("./components/ReschedulePopover").then((m) => ({ default: m.ReschedulePopover })));
const SmartViewBuilderModal = lazy(() =>
  import("./components/SmartViewBuilderModal").then((m) => ({ default: m.SmartViewBuilderModal }))
);
const SettingsModal = lazy(() => import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal })));
const BulkActionBar = lazy(() => import("./components/BulkActionBar").then((m) => ({ default: m.BulkActionBar })));
const TrashView = lazy(() => import("./views/TrashView").then((m) => ({ default: m.TrashView })));
const PasskeyOffer = lazy(() => import("./components/PasskeySettings").then((m) => ({ default: m.PasskeyOffer })));

import { TaskListView, buildSections } from "./views/TaskListView";
import { nextProjectColor } from "./lib/colors";
import {
  VoiceDock,
  assistantUndo,
  isReportAction,
  isWorkspaceAction,
  type AssistantResult,
  type VoiceDockHandle,
} from "./features/assistant";
import { ReportBoardView } from "./views/ReportBoardView";
import { ReportProjectWorkspaceView } from "./views/ReportProjectWorkspaceView";
import { ReportProjectsDirectoryView } from "./views/ReportProjectsDirectoryView";
import { MyWorkView } from "./views/MyWorkView";
import { haptic } from "./lib/haptics";
import { announceTasksChanged } from "./lib/sync";

const EMPTY_TASKS: Task[] = [];
const EMPTY_PROJECTS: Project[] = [];
const EMPTY_SECTIONS: Section[] = [];
const EMPTY_LABELS: Label[] = [];
const EMPTY_CATEGORIES: Category[] = [];
const EMPTY_SAVED_VIEWS: SavedView[] = [];
const EMPTY_REMINDERS: Reminder[] = [];

export function App() {
  const {
    bootstrapQuery,
    isOffline,
    queuedCount,
    conflict,
    dismissConflict,
    forceResolveConflict,
    undoToast,
    dismissUndo,
    showUndo,
    triggerUndo,
    createTask,
    updateTask,
    bulkUpdateTasks,
    completeTask,
    reopenTask,
    deleteTask,
    createProject,
    updateProject,
    deleteProject,
    createSection,
    renameSection,
    deleteSection,
    createSavedView,
    createReminder,
    deleteReminder,
    createCategory,
    updateCategory,
    deleteCategory,
    sortWithAI,
    addTaskPage,
    updateTaskPage,
    deleteTaskPage,
  } = useOrbitData();

  const { preference: themePref, resolved: resolvedTheme, cycleTheme } = useTheme();
  const { signOut } = useAccounts();

  // The Design System page is never linked anywhere. In dev builds it opens at /#design-system for reference.
  const [route, setRoute] = useState<ActiveRoute>(() =>
    import.meta.env.DEV && window.location.hash === "#design-system"
      ? { kind: "design-system" }
      : // A shared board link (/?team=<slug>) opens on that team's board.
        initialTeamParam()
        ? { kind: "board" }
        : { kind: "today" }
  );
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [multiSelectedIds, setMultiSelectedIds] = useState<Set<string>>(new Set());
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [quickCaptureDate, setQuickCaptureDate] = useState<string | null>(null);
  const sidebar = useSidebarState();
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const inspector = useInspectorWidth(sidebar.collapsed ? 0 : 248);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [viewBuilderOpen, setViewBuilderOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(undefined);
  const [projectsDirectoryTeam, setProjectsDirectoryTeam] = useState<string | undefined>(undefined);
  const [helpOpen, setHelpOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [completedTodayCount, setCompletedTodayCount] = useState(0);
  const [tasksCollapsed, toggleTasksCollapsed] = useStoredFlag("orbit_sidebar_tasks_collapsed");

  const todayIso = getLocalToday();
  const closeInspector = useCallback(() => setSelectedTaskId(null), []);

  // ---- Feedback boards (bug reports and feature requests) -------------------
  const reportsData = useReports(!bootstrapQuery.isLoading && !(bootstrapQuery.error instanceof UnauthorizedError));
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [newReportType, setNewReportType] = useState<ReportType | null>(null);
  /** A project workspace's + New pre-tags the report with its project; undefined keeps the dialog's last pick. */
  const [newReportProjectId, setNewReportProjectId] = useState<string | null | undefined>(undefined);
  /** What the dialog offers: the types it toggles between, the team it tags, and whether a team can be picked. */
  const [newReportCtx, setNewReportCtx] = useState<{ types: ReportType[]; teamId: string | null; teamPicker: boolean }>({
    types: ["bug", "feature"],
    teamId: null,
    teamPicker: false,
  });

  // ---- Team workspaces (Orbit 2.0) ------------------------------------------
  const viewer = reportsData.viewer;
  const isSuperAdmin = !!viewer?.isSuperAdmin;
  const viewerTeamIds = useMemo(() => viewer?.teamIds ?? [], [viewer]);
  const reportTeams = reportsData.teams;
  const reportsReady = !!reportsData.query.data;
  const [activeTeam, setActiveTeam] = useActiveTeam(reportTeams, viewerTeamIds, reportsReady, route.kind === "board");
  const activeTeamObj = findTeam(reportTeams, activeTeam);
  const teamNameById = useMemo(() => new Map(reportTeams.map((t) => [t.id, t.name])), [reportTeams]);
  const teamSummary = useMemo(() => viewerTeamSummary(reportTeams, viewer), [reportTeams, viewer]);
  const isReadOnlyBoard = Boolean(
    activeTeamObj && !isSuperAdmin && !viewerTeamIds.includes(activeTeamObj.id) && activeTeamObj.isPublic
  );
  const boardTypesList = useMemo(() => boardTypes(activeTeamObj?.boardMode ?? "all"), [activeTeamObj?.boardMode]);
  const reportProjectsById = useMemo(() => new Map(reportsData.projects.map((p) => [p.id, p])), [reportsData.projects]);
  const me = bootstrapQuery.data?.user?.email?.toLowerCase();
  const boardReports = useMemo(() => {
    if (activeTeamObj) {
      return reportsData.reports.filter((r) => isInTeam(r, activeTeamObj.id, reportProjectsById));
    }
    // Under "All teams", regular members see only their own teams + owned/created items;
    // cross-team public boards stay neatly separated under Public teams.
    if (!isSuperAdmin && reportTeams.length > 0) {
      return reportsData.reports.filter((r) => {
        if (me && (r.owners.some((o) => o.toLowerCase() === me) || r.createdBy.toLowerCase() === me)) return true;
        return effectiveTeamIds(r, reportProjectsById).some((tid) => viewerTeamIds.includes(tid));
      });
    }
    return reportsData.reports;
  }, [activeTeamObj, reportsData.reports, reportProjectsById, isSuperAdmin, reportTeams.length, viewerTeamIds, me]);
  const boardProjects = useMemo(
    () => teamProjects(reportsData.projects, activeTeamObj?.id ?? null),
    [reportsData.projects, activeTeamObj]
  );
  /** Open items on each team's board, for the sidebar and switcher. */
  const teamOpenCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of reportsData.reports) {
      if (r.status === "done") continue;
      for (const id of effectiveTeamIds(r, reportProjectsById)) {
        const t = reportTeams.find((x) => x.id === id);
        if (t && boardTypes(t.boardMode).includes(r.type)) map.set(id, (map.get(id) ?? 0) + 1);
      }
    }
    return map;
  }, [reportsData.reports, reportProjectsById, reportTeams]);
  const teamsNav = useMemo((): TeamNavItem[] => {
    const { mine, others } = orderTeams(reportTeams, viewerTeamIds);
    return [...mine, ...others].map((t) => ({
      key: teamKey(t),
      name: t.name,
      color: t.color,
      isPublic: t.isPublic,
      mine: viewerTeamIds.includes(t.id),
      open: teamOpenCounts.get(t.id) ?? 0,
    }));
  }, [reportTeams, viewerTeamIds, teamOpenCounts]);
  const switcherTeams = useMemo(
    (): SwitcherTeam[] =>
      teamsNav.map((t) => ({ ...t, boardMode: findTeam(reportTeams, t.key)?.boardMode, count: t.open })),
    [teamsNav, reportTeams]
  );
  /** The public board for what's on screen: the team's own when it's public; All teams: /board when anything is public. */
  const boardPublicLink = activeTeamObj
    ? activeTeamObj.isPublic
      ? publicBoardUrl(teamKey(activeTeamObj))
      : null
    : reportTeams.some((t) => t.isPublic) || reportsData.projects.some((p) => p.isPublic)
      ? publicBoardUrl()
      : null;
  const myWorkCount = useMemo(
    () => (me ? reportsData.reports.filter((r) => r.status !== "done" && r.owners.some((o) => o.toLowerCase() === me)).length : 0),
    [reportsData.reports, me]
  );
  const canEdit = useCallback(
    (r: Report) => canEditReport(viewer, r, reportProjectsById, reportTeams.length),
    [viewer, reportProjectsById, reportTeams.length]
  );

  /**
   * Opens the new item dialog for where you are: a general team makes work
   * items, an engineering team bugs or features, All teams any type with a
   * team picker. A project workspace follows its project's team.
   */
  const openNewReport = (type?: ReportType, projectId?: string | null) => {
    const project = projectId ? reportProjectsById.get(projectId) : undefined;
    const team = projectId ? (project?.teamId ? reportTeams.find((t) => t.id === project.teamId) : undefined) : activeTeamObj;
    const ownFirst = reportTeams.find((t) => viewerTeamIds.includes(t.id))?.id ?? null;
    let ctx = team
      ? { types: boardTypes(team.boardMode), teamId: team.id, teamPicker: false }
      : { types: boardTypes("all"), teamId: projectId ? null : ownFirst, teamPicker: !projectId && reportTeams.length > 0 };
    // A type this workspace doesn't make (Cmd+K "New bug" on a general team): any team can be picked.
    if (type && !ctx.types.includes(type)) ctx = { types: boardTypes("all"), teamId: ctx.teamId, teamPicker: reportTeams.length > 0 };
    setNewReportCtx(ctx);
    setNewReportProjectId(projectId);
    setNewReportType(type ?? ctx.types[0]!);
  };
  /** Picks a team workspace and shows its board. */
  const selectTeam = (key: string) => {
    setActiveTeam(key);
    navigate({ kind: "board" });
  };
  const onReportRoute = isReportRoute(route);

  // ---- Report projects: Option A active-team-scoped sidebar -----------------
  const ranking = useReportProjectRanking(reportsData.projects, reportsData.reports);
  const reportProjectsNav = useMemo((): ReportProjectsNav => {
    const open = (id: string) => ranking.activity.get(id)?.open ?? 0;
    const unassignedCount = reportsData.projects.filter((p) => !p.teamId).length;
    const scopedRanked = activeTeamObj
      ? ranking.ranked.filter((p) => p.teamId === activeTeamObj.id)
      : !isSuperAdmin && reportTeams.length > 0
        ? ranking.ranked.filter((p) => p.teamId != null && viewerTeamIds.includes(p.teamId))
        : ranking.ranked;
    const showTeamTag = !activeTeamObj && reportTeams.length > 1;
    const items = scopedRanked.slice(0, 5).map((project) => ({
      project,
      open: open(project.id),
      teamName: showTeamTag && project.teamId ? teamNameById.get(project.teamId) : undefined,
    }));
    const activeId = route.kind === "report-project" ? route.projectId : null;
    if (activeId && !items.some((i) => i.project.id === activeId)) {
      const active = scopedRanked.find((p) => p.id === activeId);
      if (active) {
        items.push({
          project: active,
          open: open(active.id),
          teamName: showTeamTag && active.teamId ? teamNameById.get(active.teamId) : undefined,
        });
      }
    }
    return {
      items,
      total: scopedRanked.length,
      scopeLabel: activeTeamObj && reportTeams.length > 1 ? activeTeamObj.name : undefined,
      unassignedCount,
    };
  }, [ranking.ranked, ranking.activity, route, reportsData.projects, activeTeamObj, isSuperAdmin, reportTeams.length, viewerTeamIds, teamNameById]);
  const [reportPinned, setReportPinned] = useState(() => {
    try {
      return localStorage.getItem("orbit_report_pinned") === "1";
    } catch {
      return false;
    }
  });
  const toggleReportPin = () =>
    setReportPinned((on) => {
      try {
        localStorage.setItem("orbit_report_pinned", on ? "0" : "1");
      } catch {
        /* storage unavailable */
      }
      return !on;
    });
  const selectedReport = useMemo(
    () => reportsData.reports.find((r) => r.id === selectedReportId) ?? null,
    [reportsData.reports, selectedReportId]
  );

  // ---- The assistant and reports --------------------------------------------
  const queryClient = useQueryClient();
  const dockRef = useRef<VoiceDockHandle>(null);
  /** The desktop report sheet's layer the dock renders into, so it works over the sheet. */
  const [dockHost, setDockHost] = useState<HTMLDivElement | null>(null);
  /**
   * Phones: "Ask AI" closes the sheet (it covers the dock) and keeps the report
   * attached for the next command only: cleared once a command finishes, when
   * you leave the reports board, or when you open another report.
   */
  const [askReportId, setAskReportId] = useState<string | null>(null);
  useEffect(() => {
    if (!onReportRoute) setAskReportId(null);
  }, [onReportRoute]);
  useEffect(() => {
    if (selectedReportId) setAskReportId((cur) => (cur && cur !== selectedReportId ? null : cur));
  }, [selectedReportId]);
  /** A tab the assistant just added or edited, for the open report to switch to. */
  const [focusPage, setFocusPage] = useState<{ reportId: string; pageId: string; seq: number } | null>(null);
  // It only applies to the report it was for, while that one stays open.
  useEffect(() => {
    if (focusPage && focusPage.reportId !== selectedReportId) setFocusPage(null);
  }, [focusPage, selectedReportId]);
  // A link from the webhook (/?report=<id>) opens that report on its board.
  const [linkedReport, setLinkedReport] = useState(() => new URLSearchParams(window.location.search).get("report"));
  useEffect(() => {
    if (!linkedReport || reportsData.reports.length === 0) return;
    const r = reportsData.reports.find((x) => x.id === linkedReport || String(x.number) === linkedReport);
    if (r) {
      showOnBoard(r);
      setSelectedReportId(r.id);
    }
    setLinkedReport(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("report");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [linkedReport, reportsData.reports]);

  const tasks = bootstrapQuery.data?.tasks ?? EMPTY_TASKS;
  const projects = bootstrapQuery.data?.projects ?? EMPTY_PROJECTS;
  const sections = bootstrapQuery.data?.sections ?? EMPTY_SECTIONS;
  const labels = bootstrapQuery.data?.labels ?? EMPTY_LABELS;
  const categories = bootstrapQuery.data?.categories ?? EMPTY_CATEGORIES;
  const savedViews = bootstrapQuery.data?.savedViews ?? EMPTY_SAVED_VIEWS;
  const reminders = bootstrapQuery.data?.reminders ?? EMPTY_REMINDERS;

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const subtasksMap = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of tasks) {
      if (!t.parentTaskId) continue;
      const list = map.get(t.parentTaskId);
      if (list) list.push(t);
      else map.set(t.parentTaskId, [t]);
    }
    for (const list of map.values()) list.sort((a, b) => (a.sortOrder < b.sortOrder ? -1 : 1));
    return map;
  }, [tasks]);

  const counts = useMemo(
    () => ({
      inbox: buildSections("inbox", tasks, todayIso).flatTasks.length,
      today: buildSections("today", tasks, todayIso).flatTasks.length,
      upcoming: buildSections("upcoming", tasks, todayIso).flatTasks.length,
      waiting: buildSections("waiting", tasks, todayIso).flatTasks.length,
      all: buildSections("all", tasks, todayIso, { projects }).flatTasks.length,
    }),
    [tasks, projects, todayIso]
  );

  const projectCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of tasks) {
      if (t.parentTaskId || !t.projectId || t.completedAt || t.deletedAt) continue;
      map.set(t.projectId, (map.get(t.projectId) ?? 0) + 1);
    }
    return map;
  }, [tasks]);

  const { sections: viewSections, flatTasks } = useMemo(() => {
    if (
      route.kind === "design-system" ||
      route.kind === "trash" ||
      route.kind === "board" ||
      route.kind === "my-work" ||
      route.kind === "roadmap" ||
      route.kind === "report-project" ||
      route.kind === "report-projects"
    ) {
      return { sections: [], flatTasks: [] };
    }
    if (route.kind === "project") {
      return buildSections("project", tasks, todayIso, {
        projectId: route.projectId,
        projectSections: sections.filter((s) => s.projectId === route.projectId),
      });
    }
    if (route.kind === "saved-view") {
      const sv = savedViews.find((v) => v.id === route.viewId);
      return buildSections("saved-view", tasks, todayIso, { savedView: sv });
    }
    if (route.kind === "all") {
      return buildSections("all", tasks, todayIso, { projects });
    }
    return buildSections(route.kind, tasks, todayIso, { categories });
  }, [route, tasks, projects, sections, savedViews, todayIso, categories]);

  // Calendar shows every dated task (not just the current list), so newly scheduled
  // future tasks appear on their day. Project and smart-view routes stay scoped.
  const calendarTasks = useMemo(() => {
    if (route.kind === "project" || route.kind === "saved-view") return flatTasks;
    return tasks.filter((t) => !t.parentTaskId && !t.completedAt && !t.deletedAt);
  }, [route.kind, flatTasks, tasks]);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) ?? null,
    [tasks, selectedTaskId]
  );

  const focusedTask = useMemo(
    () => flatTasks.find((t) => t.id === focusedTaskId) ?? flatTasks[0] ?? null,
    [flatTasks, focusedTaskId]
  );

  const handleComplete = (id: string) => {
    completeTask.mutate(id);
    if (route.kind === "today") setCompletedTodayCount((n) => n + 1);
  };

  const toggleMultiSelect = (id: string) => {
    setMultiSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  useKeyboardShortcuts({
    disabled:
      quickCaptureOpen ||
      commandPaletteOpen ||
      rescheduleOpen ||
      viewBuilderOpen ||
      settingsOpen ||
      helpOpen,
    onQuickCapture: () => setQuickCaptureOpen(true),
    onCommandPalette: () => setCommandPaletteOpen(true),
    onToggleSidebar: sidebar.toggle,
    onHelp: () => setHelpOpen(true),
    onUndo: () => {
      triggerUndo();
    },
    onMoveFocus: (delta) => {
      if (flatTasks.length === 0) return;
      const idx = flatTasks.findIndex((t) => t.id === focusedTaskId);
      const nextIdx = idx === -1 ? 0 : Math.max(0, Math.min(flatTasks.length - 1, idx + delta));
      setFocusedTaskId(flatTasks[nextIdx]!.id);
    },
    onOpenInspector: () => {
      if (focusedTask) setSelectedTaskId(focusedTask.id);
    },
    onCompleteFocused: () => {
      if (focusedTask) handleComplete(focusedTask.id);
    },
    onRescheduleFocused: () => {
      if (focusedTask) {
        setFocusedTaskId(focusedTask.id);
        setRescheduleOpen(true);
      }
    },
    onCyclePriority: () => {
      if (!focusedTask) return;
      const next = ((focusedTask.priority % 4) + 1) as TaskPriority;
      updateTask.mutate({ id: focusedTask.id, data: { priority: next, version: focusedTask.version } });
    },
    onSetPriority: (priority) => {
      if (!focusedTask) return;
      updateTask.mutate({ id: focusedTask.id, data: { priority, version: focusedTask.version } });
    },
    onToggleWaiting: () => {
      if (!focusedTask) return;
      updateTask.mutate({
        id: focusedTask.id,
        data: { status: focusedTask.status === "waiting" ? "open" : "waiting", version: focusedTask.version },
      });
    },
    onToggleMultiSelect: () => {
      if (focusedTask) toggleMultiSelect(focusedTask.id);
    },
    onNavigate: (view) => {
      setRoute({ kind: view });
      setFocusedTaskId(null);
      setMultiSelectedIds(new Set());
    },
    onEscape: () => {
      if (quickCaptureOpen) setQuickCaptureOpen(false);
      else if (commandPaletteOpen) setCommandPaletteOpen(false);
      else if (rescheduleOpen) setRescheduleOpen(false);
      else if (viewBuilderOpen) setViewBuilderOpen(false);
      else if (settingsOpen) setSettingsOpen(false);
      else if (helpOpen) setHelpOpen(false);
      else if (multiSelectedIds.size > 0) setMultiSelectedIds(new Set());
      else if (onReportRoute && selectedReportId) {
        if (!(isDesktop && reportPinned)) setSelectedReportId(null);
      }
      else if (selectedTaskId) setSelectedTaskId(null);
    },
  });

  // Phones: swipe right from the left edge to open the menu, unless a sheet or dialog is up.
  const edgeSwipeRef = useEdgeSwipeOpen<HTMLDivElement>(
    !isDesktop &&
      !mobileMenuOpen &&
      !(quickCaptureOpen || commandPaletteOpen || rescheduleOpen || viewBuilderOpen || settingsOpen || helpOpen) &&
      !selectedTaskId &&
      !selectedReportId &&
      !newReportType,
    () => setMobileMenuOpen(true)
  );

  const openMobileMenu = () => {
    haptic("light");
    setMobileMenuOpen(true);
  };
  /** Closing the drawer is the safe moment to re-rank its project rows (nothing is under a thumb). */
  const closeMobileMenu = () => {
    setMobileMenuOpen(false);
    ranking.refresh();
  };

  /** Every route change: report project visits count toward the sidebar's ranking. */
  const navigate = useCallback(
    (next: ActiveRoute) => {
      setProjectsDirectoryTeam(undefined);
      setRoute(next);
      setFocusedTaskId(null);
      setMultiSelectedIds(new Set());
      if (next.kind === "report-project") ranking.recordClick(next.projectId);
    },
    [ranking.recordClick]
  );

  /** Shows the board an item is on: the active team's when it's there, else its own team's, else All teams. */
  function showOnBoard(r: Report) {
    const shown = !activeTeamObj || (isInTeam(r, activeTeamObj.id, reportProjectsById) && boardTypesList.includes(r.type));
    if (!shown) {
      const own = effectiveTeamIds(r, reportProjectsById)
        .map((id) => reportTeams.find((t) => t.id === id))
        .find((t) => t && boardTypes(t.boardMode).includes(r.type));
      setActiveTeam(own ? teamKey(own) : ALL_TEAMS);
    }
    navigate({ kind: "board" });
  }

  /** Opens an item: in place on My Work or its open project workspace, else on its board. */
  const openReport = (r: Report) => {
    const inPlace =
      route.kind === "my-work" || (route.kind === "report-project" && reportProjectIds(r).includes(route.projectId));
    if (!inPlace) showOnBoard(r);
    setSelectedReportId(r.id);
  };

  const openQuickCapture = useCallback(() => setQuickCaptureOpen(true), []);
  const openCommandPalette = useCallback(() => setCommandPaletteOpen(true), []);
  const openViewBuilder = useCallback(() => setViewBuilderOpen(true), []);
  const openSettings = useCallback(() => {
    setSettingsInitialTab(undefined);
    setSettingsOpen(true);
  }, []);
  const openTeamSetup = useCallback(() => {
    setSettingsInitialTab("reports");
    setSettingsOpen(true);
  }, []);
  const openUnassignedProjects = useCallback(() => {
    setProjectsDirectoryTeam("shared");
    setRoute({ kind: "report-projects" });
    setSelectedTaskId(null);
    setSelectedReportId(null);
    setMultiSelectedIds(new Set());
  }, []);
  const openHelp = useCallback(() => setHelpOpen(true), []);
  const toggleSelectedReport = useCallback(
    (id: string) => setSelectedReportId((cur) => (cur === id ? null : id)),
    []
  );
  const moveReport = useCallback(
    (id: string, patch: { status?: Report["status"]; sortOrder: string }) =>
      reportsData.updateReport.mutate({ id, data: patch }),
    [reportsData.updateReport]
  );
  // Signs out of the account on screen; the next signed-in account (if any) takes over.
  const logout = useCallback(() => void signOut(), [signOut]);

  if (bootstrapQuery.error instanceof UnauthorizedError) return <SignInScreen />;
  if (bootstrapQuery.isLoading) {
    return (
      <div className="h-full flex items-center justify-center text-[13px] text-[var(--text-tertiary)]">
        Loading Orbit...
      </div>
    );
  }

  const viewTitle =
    route.kind === "project"
      ? projectMap.get(route.projectId)?.name ?? "Project"
      : route.kind === "saved-view"
        ? savedViews.find((v) => v.id === route.viewId)?.name ?? "Smart View"
        : route.kind === "design-system"
          ? "Design System"
          : route.kind.charAt(0).toUpperCase() + route.kind.slice(1);

  const selectedIdsArr = Array.from(multiSelectedIds);

  const makeTaskFromReport = (r: Report) => {
    const link = `${window.location.origin}/?report=${r.id}`;
    const head = `${REPORT_TYPE_LABELS[r.type].one} #${r.number}: ${link}\n\n`;
    createTask.mutate({
      title: `#${r.number} ${r.title}`.slice(0, 500),
      description: (head + r.body).slice(0, 10000),
      externalUrl: link,
      status: "open",
      priority: r.priority === "urgent" ? 1 : r.priority === "high" ? 2 : 3,
    });
  };

  // Reports open over the board (ReportSheet below), not as a side panel.
  const reportEl = selectedReport ? (
    <ReportPanel
      variant={isDesktop ? "overlay" : "sheet"}
          report={selectedReport}
          readOnly={!canEdit(selectedReport)}
          projects={reportsData.projects}
          teams={reportsData.teams}
          users={reportsData.users}
          onUpdate={(id, data) => reportsData.updateReport.mutate({ id, data })}
          onDelete={(id) => reportsData.deleteReport.mutate(id)}
          onMakeTask={makeTaskFromReport}
          pinned={isDesktop ? reportPinned : undefined}
          onTogglePin={isDesktop ? toggleReportPin : undefined}
          onAddPage={async (reportId, title, body) =>
            (await reportsData.addPage.mutateAsync({ reportId, title, body })).page.id
          }
          onUpdatePage={(reportId, pageId, data) => reportsData.updatePage.mutate({ reportId, pageId, data })}
          onDeletePage={(reportId, pageId) => reportsData.deletePage.mutate({ reportId, pageId })}
          onPinPage={async (id, pageId) => {
            await reportsData.updateReport.mutateAsync({ id, data: { pinnedPageId: pageId } });
          }}
          onSetPagePublic={async (reportId, pageId, isPublic) => {
            await reportsData.updatePage.mutateAsync({ reportId, pageId, data: { isPublic } });
          }}
          onCreateProject={async (name) => {
            // New projects belong to the team on screen when the viewer works in it.
            const teamId =
              activeTeamObj && (viewer?.isSuperAdmin || viewerTeamIds.includes(activeTeamObj.id)) ? activeTeamObj.id : null;
            const { project } = await reportsData.createProject.mutateAsync({
              name,
              color: nextProjectColor(reportsData.projects.map((p) => p.color)),
              teamId,
            });
            return project.id;
          }}
          onAskAI={(r) => {
            if (!isDesktop) {
              setAskReportId(r.id);
              setSelectedReportId(null);
            }
            requestAnimationFrame(() => dockRef.current?.openTyping());
          }}
          focusPage={focusPage}
          onClose={() => setSelectedReportId(null)}
        />
  ) : null;

  // Desktop: the open report goes with each command. Phones: the one "Ask AI" picked.
  const attachedReportId = (isDesktop && onReportRoute && selectedReportId) || askReportId;
  const attachedReport = attachedReportId ? reportsData.reports.find((r) => r.id === attachedReportId) : undefined;

  const onAssistantApplied = (result: AssistantResult) => {
    const reportActions = result.actions.filter(isReportAction);
    const workspaceActions = result.actions.filter(isWorkspaceAction);
    if (workspaceActions.length < result.actions.length) {
      void bootstrapQuery.refetch();
      announceTasksChanged();
      const undo = assistantUndo(result.actions);
      if (undo) {
        showUndo({
          label: undo.label,
          undo: async () => {
            await undo.undo();
            announceTasksChanged();
          },
        });
      }
    }
    if (workspaceActions.length === 0) return;
    // Any item, team or project change shows on the boards right away.
    const refreshed = queryClient.invalidateQueries({ queryKey: REPORTS_KEY });
    if (reportActions.length === 0) return;
    // Comment changes show in that report's thread (and its tab's count) right away.
    const commentActionTypes = new Set(["report_comment_added", "report_comment_updated", "report_comment_deleted"]);
    for (const reportId of new Set(reportActions.filter((a) => commentActionTypes.has(a.type) && a.reportId).map((a) => a.reportId))) {
      void queryClient.invalidateQueries({ queryKey: [...REPORT_COMMENTS_KEY, reportId] });
    }
    // If the report currently open was deleted by voice, close its panel.
    const deletedIds = new Set(reportActions.filter((a) => a.type === "report_deleted").map((a) => a.reportId));
    if (selectedReportId && deletedIds.has(selectedReportId)) setSelectedReportId(null);
    // Desktop, on a board with nothing open: a report filed by voice opens once it's
    // loaded, ready for screenshots or a target. The dock moves into its sheet, so the reply stays in view.
    const created = [...reportActions].reverse().find((a) => a.type === "report_created");
    if (created && isDesktop && onReportRoute && !selectedReportId) {
      void refreshed.then(() => {
        const r = queryClient.getQueryData<ReportsPayload>(REPORTS_KEY)?.reports.find((x) => x.id === created.reportId);
        if (!r) return;
        setSelectedReportId((cur) => cur ?? r.id);
      });
    }
    const target = attachedReportId ?? selectedReportId;
    const mine = reportActions.filter((a) => a.reportId === target);
    const pageAction = [...mine].reverse().find((a) => a.pageId);
    if (pageAction?.pageId) {
      setFocusPage((cur) => ({ reportId: pageAction.reportId, pageId: pageAction.pageId!, seq: (cur?.seq ?? 0) + 1 }));
    }
    // Phones: bring the report back up to show what changed.
    if (!isDesktop && askReportId && mine.length > 0) {
      setSelectedReportId(askReportId);
      setAskReportId(null);
    }
  };

  const inspectorEl =
    onReportRoute && !isDesktop ? (
      reportEl
    ) : route.kind !== "design-system" &&
      !onReportRoute &&
      route.kind !== "trash" &&
      route.kind !== "roadmap" &&
      route.kind !== "report-projects" &&
      selectedTask ? (
        <TaskInspector
          variant={isDesktop ? "panel" : "sheet"}
          task={selectedTask}
          parentTask={
            selectedTask.parentTaskId
              ? tasks.find((t) => t.id === selectedTask.parentTaskId) ?? null
              : null
          }
          subtasks={subtasksMap.get(selectedTask.id) ?? []}
          reminders={reminders.filter((r) => r.taskId === selectedTask.id)}
          projects={projects}
          sections={sections}
          allLabels={labels}
          categories={categories}
          onClose={closeInspector}
          onUpdate={(id, data) => updateTask.mutate({ id, data })}
          onCreateLabel={async (name) => {
            const res = await api.createLabel(name);
            bootstrapQuery.refetch();
            return res.label;
          }}
          onCreateSubtask={(input) => createTask.mutate(input)}
          onCompleteSubtask={(id) => completeTask.mutate(id)}
          onOpenTask={(id) => setSelectedTaskId(id)}
          onAddReminder={(taskId, remindAt) => createReminder.mutate({ taskId, remindAt })}
          onDeleteReminder={(id) => deleteReminder.mutate(id)}
          onDelete={(id) => deleteTask.mutate(id)}
          onAddPage={async (taskId, title) => (await addTaskPage.mutateAsync({ taskId, input: { title } })).page.id}
          onUpdatePage={(taskId, pageId, input) => updateTaskPage.mutate({ taskId, pageId, input })}
          onDeletePage={(taskId, pageId) => deleteTaskPage.mutate({ taskId, pageId })}
        />
    ) : null;

  return (
    <SidebarContext.Provider value={sidebar}>
    <MotionConfig reducedMotion="user">
    <div
      ref={edgeSwipeRef}
      className="h-full flex md:gap-2 md:p-2 md:pt-[calc(var(--titlebar-h)+8px)] surface-z0 overflow-hidden"
    >
      <div className="titlebar-drag" aria-hidden="true" data-tauri-drag-region />
      <StatusBanners
        isOffline={isOffline}
        queuedCount={queuedCount}
        conflict={conflict}
        onReloadLatest={dismissConflict}
        onForceOverwrite={forceResolveConflict}
      />

      <SidebarToggle />

      <motion.div
        className="hidden md:flex shrink-0 justify-end overflow-hidden"
        initial={false}
        animate={{
          width: sidebar.collapsed ? 0 : 240,
          marginRight: sidebar.collapsed ? -8 : 0,
          opacity: sidebar.collapsed ? 0 : 1,
        }}
        transition={PANEL_TRANSITION}
        aria-hidden={sidebar.collapsed}
        inert={sidebar.collapsed}
      >
      <Sidebar
        route={route}
        projects={projects}
        savedViews={savedViews}
        projectCounts={projectCounts}
        counts={counts}
        teams={teamsNav}
        activeTeam={activeTeam}
        onSelectTeam={selectTeam}
        myWorkCount={myWorkCount}
        reportProjects={reportProjectsNav}
        isSuperAdmin={isSuperAdmin}
        teamSummary={teamSummary}
        onOpenTeamSetup={openTeamSetup}
        onOpenUnassignedProjects={openUnassignedProjects}
        tasksCollapsed={tasksCollapsed}
        onToggleTasks={toggleTasksCollapsed}
        themePref={themePref}
        onCycleTheme={cycleTheme}
        onSelectRoute={navigate}
        onQuickCapture={openQuickCapture}
        onOpenCommandPalette={openCommandPalette}
        onOpenViewBuilder={openViewBuilder}
        onOpenSettings={openSettings}
        onOpenHelp={openHelp}
        onCreateProject={(name) =>
          createProject.mutate({ name, color: nextProjectColor(projects.map((p) => p.color)) })
        }
        onUpdateProject={(id, data) => updateProject.mutate({ id, data })}
        onDeleteProject={(id) => {
          if (route.kind === "project" && route.projectId === id) setRoute({ kind: "all" });
          deleteProject.mutate(id);
        }}
        onLogout={logout}
        user={bootstrapQuery.data?.user}
      />
      </motion.div>

      <MobileDrawer
        open={mobileMenuOpen}
        route={route}
        projects={projects}
        savedViews={savedViews}
        counts={counts}
        projectCounts={projectCounts}
        teams={teamsNav}
        activeTeam={activeTeam}
        onSelectTeam={selectTeam}
        myWorkCount={myWorkCount}
        reportProjects={reportProjectsNav}
        isSuperAdmin={isSuperAdmin}
        teamSummary={teamSummary}
        onOpenTeamSetup={openTeamSetup}
        onOpenUnassignedProjects={openUnassignedProjects}
        tasksCollapsed={tasksCollapsed}
        onToggleTasks={toggleTasksCollapsed}
        themePref={themePref}
        onClose={closeMobileMenu}
        onSelectRoute={navigate}
        onCycleTheme={cycleTheme}
        onOpenSearch={openCommandPalette}
        onOpenSettings={openSettings}
        onOpenViewBuilder={openViewBuilder}
        onLogout={logout}
        user={bootstrapQuery.data?.user}
      />

      {route.kind === "design-system" ? (
        <Suspense fallback={null}>
          <DesignSystemView />
        </Suspense>
      ) : route.kind === "board" ? (
        <ReportBoardView
          scope={`team:${activeTeam}`}
          types={boardTypesList}
          reports={boardReports}
          projects={boardProjects}
          allProjects={reportsData.projects}
          teams={reportTeams}
          showTeam={!activeTeamObj && reportTeams.length > 0}
          readOnly={isReadOnlyBoard}
          users={reportsData.users}
          me={me}
          loading={reportsData.query.isLoading}
          error={reportsData.query.error ? "Couldn't load the board. Check your connection and try again." : null}
          selectedId={selectedReportId}
          onOpen={toggleSelectedReport}
          onCreate={() => openNewReport()}
          createLabel={
            boardTypesList.length === 1 ? `New ${TYPE_META[boardTypesList[0]!].one.toLowerCase()}` : "New item"
          }
          onMove={moveReport}
          canMove={canEdit}
          onOpenMobileMenu={openMobileMenu}
          onOpenSearch={openCommandPalette}
          title={
            <TeamSwitcher
              teams={switcherTeams}
              active={activeTeam}
              onSelect={setActiveTeam}
              allLabel={reportTeams.length > 0 ? "All teams" : "All Work"}
              showAll={reportTeams.length === 0 || isSuperAdmin || viewerTeamIds.length >= 2}
              publicLink={boardPublicLink}
              heading={{ mine: "Your teams", others: "Public teams" }}
            />
          }
        />
      ) : route.kind === "my-work" ? (
        <MyWorkView
          reports={reportsData.reports}
          projects={reportsData.projects}
          teams={reportTeams}
          me={me}
          counts={counts}
          loading={reportsData.query.isLoading}
          error={reportsData.query.error ? "Couldn't load your work. Check your connection and try again." : null}
          selectedId={selectedReportId}
          onOpenReport={toggleSelectedReport}
          onSelectRoute={navigate}
          onOpenMobileMenu={openMobileMenu}
          onOpenSearch={openCommandPalette}
        />
      ) : route.kind === "report-project" ? (
        <ReportProjectWorkspaceView
          projectId={route.projectId}
          types={(() => {
            const teamId = reportProjectsById.get(route.projectId)?.teamId;
            return boardTypes(reportTeams.find((t) => t.id === teamId)?.boardMode ?? "all");
          })()}
          readOnly={(() => {
            const proj = reportProjectsById.get(route.projectId);
            if (!proj || isSuperAdmin || !proj.teamId) return false;
            return !viewerTeamIds.includes(proj.teamId);
          })()}
          pinned={ranking.isPinned(route.projectId)}
          onTogglePin={() => ranking.togglePin(route.projectId)}
          onCreate={() => openNewReport(undefined, route.projectId)}
          onOpenAllProjects={() => {
            setProjectsDirectoryTeam(activeTeamObj?.id ?? "all");
            navigate({ kind: "report-projects" });
          }}
          reports={reportsData.reports}
          projects={reportsData.projects}
          teams={reportTeams}
          users={reportsData.users}
          me={me}
          loading={reportsData.query.isLoading}
          error={reportsData.query.error ? "Couldn't load reports. Check your connection and try again." : null}
          selectedId={selectedReportId}
          onOpen={toggleSelectedReport}
          onMove={moveReport}
          canMove={canEdit}
          onOpenMobileMenu={openMobileMenu}
          onOpenSearch={openCommandPalette}
        />
      ) : route.kind === "report-projects" ? (
        <ReportProjectsDirectoryView
          ranked={ranking.ranked}
          activity={ranking.activity}
          teams={reportTeams}
          initialTeam={projectsDirectoryTeam ?? activeTeamObj?.id ?? "all"}
          isPinned={ranking.isPinned}
          onTogglePin={ranking.togglePin}
          onOpenProject={(projectId) => {
            setProjectsDirectoryTeam(undefined);
            navigate({ kind: "report-project", projectId });
          }}
          onOpenMobileMenu={openMobileMenu}
          onOpenSearch={openCommandPalette}
          loading={reportsData.query.isLoading}
        />
      ) : route.kind === "roadmap" ? (
        <Suspense fallback={null}>
          <RoadmapView
            onOpenMobileMenu={openMobileMenu}
          />
        </Suspense>
      ) : route.kind === "trash" ? (
        <Suspense fallback={null}>
          <TrashView
            onRestored={() => bootstrapQuery.refetch()}
            onOpenMobileMenu={openMobileMenu}
          />
        </Suspense>
      ) : (
        <TaskListView
          routeKind={route.kind}
          title={viewTitle}
          titleColor={route.kind === "project" ? projectMap.get(route.projectId)?.color : undefined}
          sections={viewSections}
          flatTasks={flatTasks}
          subtasksMap={subtasksMap}
          projectMap={projectMap}
          todayIso={todayIso}
          calendarTasks={calendarTasks}
          onCreateOnDate={(iso) => {
            setQuickCaptureDate(iso);
            setQuickCaptureOpen(true);
          }}
          focusedTaskId={focusedTaskId}
          selectedTaskId={selectedTaskId}
          multiSelectedIds={multiSelectedIds}
          activeProjectId={route.kind === "project" ? route.projectId : undefined}
          onOpenMobileMenu={() => {
            haptic("light");
            setMobileMenuOpen(true);
          }}
          onQuickCapture={() => setQuickCaptureOpen(true)}
          projects={projects}
          onUpdateTask={(id, data) => updateTask.mutate({ id, data })}
          onDeleteTask={(id) => {
            deleteTask.mutate(id);
            if (selectedTaskId === id) setSelectedTaskId(null);
          }}
          onInlineCreate={(title, sectionId) =>
            createTask.mutate({
              title,
              status: route.kind === "waiting" ? "waiting" : "open",
              priority: 3,
              projectId: route.kind === "project" ? route.projectId : null,
              sectionId: route.kind === "project" ? sectionId ?? null : null,
              scheduledDate: route.kind === "today" ? todayIso : null,
            })
          }
          onCreateSection={(projectId, name) => createSection.mutate({ projectId, name })}
          onRenameSection={(id, name) => renameSection.mutate({ id, name })}
          onDeleteSection={(id) => deleteSection.mutate(id)}
          onMoveTask={(id, patch, version) => updateTask.mutate({ id, data: { ...patch, version } })}
          progress={
            route.kind === "today"
              ? { completed: completedTodayCount, total: counts.today + completedTodayCount }
              : undefined
          }
          onFocusTask={setFocusedTaskId}
          onSelectTask={(id, shift) => {
            if (shift) toggleMultiSelect(id);
            else setSelectedTaskId(id);
          }}
          onCompleteTask={handleComplete}
          onReopenTask={(id) => reopenTask.mutate(id)}
          onReorderTask={(id, sortOrder, version) =>
            updateTask.mutate({ id, data: { sortOrder, version } })
          }
          onMoveStatus={(id, status, version) =>
            updateTask.mutate({ id, data: { status, version } })
          }
          categories={categories}
          onSortWithAI={() => sortWithAI.mutate(categories.length > 0)}
          sortingCategories={sortWithAI.isPending}
          sortCategoriesError={sortWithAI.error instanceof Error ? sortWithAI.error.message : null}
          onCreateCategory={(name) => createCategory.mutate(name)}
          onRenameCategory={(id, name) => updateCategory.mutate({ id, patch: { name } })}
          onDeleteCategory={(id) => deleteCategory.mutate(id)}
        />
      )}

      <AnimatePresence initial={false}>
      {inspectorEl && !isDesktop && (
        <BottomSheet
          key="inspector-sheet"
          label={onReportRoute ? "Report" : "Task details"}
          onClose={onReportRoute ? () => setSelectedReportId(null) : closeInspector}
        >
          <Suspense fallback={null}>{inspectorEl}</Suspense>
        </BottomSheet>
      )}
      {inspectorEl && isDesktop && (
        <motion.div
          key="inspector"
          className="md:flex md:justify-start md:shrink-0 md:overflow-hidden"
          initial={{ width: 0, marginLeft: -8, opacity: 0 }}
          // The wrapper swallows the shell's 8px gap (marginLeft -8) and redraws
          // it as its own left padding, so the resize handle can live in the gap.
          animate={{ width: inspector.width + 8, marginLeft: -8, opacity: 1 }}
          exit={{ width: 0, marginLeft: -8, opacity: 0 }}
          transition={inspector.resizing ? { duration: 0 } : PANEL_TRANSITION}
        >
        <div
          className="relative md:h-full md:shrink-0 md:pl-2"
          style={{ width: inspector.width + 8 }}
        >
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize inspector (drag, or double-click to reset)"
            aria-valuenow={inspector.width}
            aria-valuemin={inspector.minWidth}
            aria-valuemax={inspector.maxWidth}
            tabIndex={0}
            {...inspector.handleProps}
            className="group/resize absolute inset-y-0 left-0 z-40 w-2 cursor-col-resize outline-none"
          >
            <span
              data-active={inspector.resizing || undefined}
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-10 w-[3px] rounded-full bg-[var(--border-strong)] opacity-0 transition-opacity duration-150 group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100 data-[active]:opacity-100"
            />
          </div>
          <Suspense fallback={null}>{inspectorEl}</Suspense>
        </div>
        </motion.div>
      )}
      </AnimatePresence>

      <MobileNav route={route} onSelectRoute={navigate} />

      {selectedIdsArr.length > 0 && (
        <Suspense fallback={null}>
          <BulkActionBar
            selectedIds={selectedIdsArr}
            projects={projects}
            onClear={() => setMultiSelectedIds(new Set())}
            onBulkReschedule={(scheduledDate) => {
              bulkUpdateTasks.mutate({ taskIds: selectedIdsArr, patch: { scheduledDate } });
              setMultiSelectedIds(new Set());
            }}
            onBulkMoveProject={(projectId) => {
              bulkUpdateTasks.mutate({ taskIds: selectedIdsArr, patch: { projectId } });
              setMultiSelectedIds(new Set());
            }}
            onBulkPriority={(priority) => {
              bulkUpdateTasks.mutate({ taskIds: selectedIdsArr, patch: { priority } });
              setMultiSelectedIds(new Set());
            }}
            onBulkDelete={() => {
              bulkUpdateTasks.mutate({ taskIds: selectedIdsArr, patch: { delete: true } });
              setMultiSelectedIds(new Set());
            }}
          />
        </Suspense>
      )}

      <VoiceDock
        ref={dockRef}
        onApplied={onAssistantApplied}
        // A failed command keeps its #n attached, so the retry still goes to the same report.
        onSettled={(ok) => {
          if (ok) setAskReportId(null);
        }}
        attachedReport={attachedReport ? { id: attachedReport.id, number: attachedReport.number, title: attachedReport.title } : null}
        activeTeam={activeTeamObj ? teamKey(activeTeamObj) : undefined}
        reportProjectId={route.kind === "report-project" ? route.projectId : null}
        placeholder={
          !onReportRoute
            ? undefined
            : attachedReport
              ? `update #${attachedReport.number}, flag needs info, set a target`
              : route.kind === "my-work"
                ? "what's assigned to me, or update an item"
                : route.kind === "board" && boardTypesList.length === 1 && boardTypesList[0] === "task"
                  ? "add a work item, or ask what's in progress"
                  : "file a bug, manage teams, or ask what needs info"
        }
        onDetach={() => setAskReportId(null)}
        container={isDesktop && onReportRoute && reportEl ? dockHost : null}
        hidden={multiSelectedIds.size > 0 || (!isDesktop && !!selectedTask)}
        shortcutsEnabled={
          !(quickCaptureOpen || commandPaletteOpen || rescheduleOpen || viewBuilderOpen || settingsOpen || helpOpen)
        }
      />

      <UndoToast action={undoToast} onUndo={triggerUndo} onDismiss={dismissUndo} />

      {isDesktop && onReportRoute && !!reportEl && (
        <Suspense fallback={null}>
          <ReportSheet
            open={onReportRoute && !!reportEl}
            label={selectedReport ? `#${selectedReport.number} ${selectedReport.title}` : "Report"}
            pinned={reportPinned}
            onClose={() => setSelectedReportId(null)}
            dockHostRef={setDockHost}
          >
            {reportEl}
          </ReportSheet>
        </Suspense>
      )}

      <Suspense fallback={null}>
        <PasskeyOffer email={bootstrapQuery.data?.user?.email} />
      </Suspense>

      {newReportType !== null && (
        <Suspense fallback={null}>
          <NewReportDialog
            type={newReportType}
            typeOptions={newReportCtx.types}
            projects={newReportCtx.teamPicker ? reportsData.projects : teamProjects(reportsData.projects, newReportCtx.teamId)}
            teams={reportTeams}
            defaultTeamId={newReportCtx.teamId}
            teamPicker={newReportCtx.teamPicker}
            defaultProjectId={newReportProjectId}
            onCreate={async (input) => {
              const { report } = await reportsData.createReport.mutateAsync(input);
              setSelectedReportId(report.id);
              return report.id;
            }}
            onClose={() => setNewReportType(null)}
          />
        </Suspense>
      )}

      {quickCaptureOpen && (
        <Suspense fallback={null}>
          <QuickCaptureModal
            open={quickCaptureOpen}
            projects={projects}
            labels={labels}
            defaultProjectId={route.kind === "project" ? route.projectId : null}
            defaultScheduledDate={quickCaptureDate ?? (route.kind === "today" ? todayIso : null)}
            onClose={() => {
              setQuickCaptureOpen(false);
              setQuickCaptureDate(null);
            }}
            onCreate={(input) => createTask.mutate(input)}
          />
        </Suspense>
      )}

      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={commandPaletteOpen}
            tasks={tasks}
            projects={projects}
            savedViews={savedViews}
            reports={reportsData.reports}
            reportProjects={ranking.ranked}
            reportActivity={ranking.activity}
            teams={teamsNav}
            activeTeam={activeTeam}
            onSwitchTeam={selectTeam}
            theme={resolvedTheme}
            onClose={() => setCommandPaletteOpen(false)}
            onSelectRoute={navigate}
            onSelectTask={(id) => setSelectedTaskId(id)}
            onOpenReport={openReport}
            onNewReport={(type) =>
              openNewReport(type, route.kind === "report-project" ? route.projectId : undefined)
            }
            onQuickCapture={openQuickCapture}
            onToggleTheme={cycleTheme}
            onOpenSettings={openSettings}
            onOpenViewBuilder={openViewBuilder}
          />
        </Suspense>
      )}

      {helpOpen && (
        <Suspense fallback={null}>
          <KeyboardHelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />
        </Suspense>
      )}

      {rescheduleOpen && (
        <Suspense fallback={null}>
          <ReschedulePopover
            open={rescheduleOpen}
            onClose={() => setRescheduleOpen(false)}
            onPickDate={(date) => {
              if (focusedTask) {
                updateTask.mutate({
                  id: focusedTask.id,
                  data: { scheduledDate: date, version: focusedTask.version },
                });
              }
            }}
          />
        </Suspense>
      )}

      {viewBuilderOpen && (
        <Suspense fallback={null}>
          <SmartViewBuilderModal
            open={viewBuilderOpen}
            tasks={tasks}
            projects={projects}
            onClose={() => setViewBuilderOpen(false)}
            onSave={(input) => createSavedView.mutate(input)}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            initialTab={settingsInitialTab}
            onClose={() => setSettingsOpen(false)}
            onRefreshData={() => bootstrapQuery.refetch()}
          />
        </Suspense>
      )}
    </div>
    </MotionConfig>
    </SidebarContext.Provider>
  );
}
