import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { DndContext, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronDown, ChevronRight, Plus } from "../components/ui/Icon";
import { INDICATOR_SPRING, PANEL_TRANSITION } from "../lib/motion";
import { BoardGlyph, CalendarGlyph, ListGlyph } from "../components/ui/ViewIcons";
import { AccountMenuButton } from "../components/AccountMenuButton";
import { useCollapsedSections } from "../hooks/useCollapsedSections";
import { UNCATEGORIZED, useCategoryFilter } from "../hooks/useCategoryFilter";
import { CategoryBar } from "../components/CategoryBar";
import { useMediaQuery } from "../hooks/useMediaQuery";
import {
  InlineAddTask,
  ProjectSectionHeader,
  SECTION_END_PREFIX,
  SECTION_HEAD_PREFIX,
} from "./ProjectSectionParts";
import {
  addDays,
  classifyUpcomingBucket,
  evaluateFilterAst,
  isOverdue,
  isWithinNext48Hours,
  midpointOrder,
  parseLocalDate,
  type Category,
  type Project,
  type SavedView,
  type Section,
  type Task,
  type TaskStatus,
  type UpdateTaskInput,
} from "@orbit/shared";
import { useCompletedTasks } from "../hooks/useOrbitData";
import { TaskRow } from "../components/TaskRow";
import { TaskContextMenu } from "../components/TaskContextMenu";
import {
  Button,
  Checkbox,
  Kbd,
  ProgressRing,
  ProjectDot,
  SectionHeader,
  StickyBlurHeader,
  TaskSheet,
  cn,
} from "../components/ui";
import { KanbanView } from "./KanbanView";
import { CalendarView } from "./CalendarView";
import { haptic } from "../lib/haptics";
import { cssColor } from "../lib/colors";

export interface TaskSection {
  id: string;
  label: string;
  tasks: Task[];
  /**
   * Set only for a project that has sections: the sectionId its tasks carry
   * (null for "General"). Such sections can be collapsed, renamed, deleted
   * and dragged between.
   */
  sectionId?: string | null;
  /** Project color dot shown in the section header (All view). */
  color?: string;
  /**
   * A category group (Inbox): it folds, and dropping a task on it moves the
   * task there. `categoryId` is null for "Uncategorized".
   */
  categoryGroup?: boolean;
  categoryId?: string | null;
}

function SortableTaskRow(props: Parameters<typeof TaskRow>[0]) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
    id: props.task.id,
  });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}>
      <TaskRow {...props} dragHandleProps={{ ...attributes, ...listeners }} />
    </div>
  );
}

export function buildSections(
  kind: "inbox" | "today" | "upcoming" | "waiting" | "all" | "project" | "saved-view",
  tasks: Task[],
  todayIso: string,
  options?: {
    projectId?: string;
    projectSections?: Section[];
    savedView?: SavedView;
    /** Projects in sidebar order; used by the "all" view to group tasks. */
    projects?: Project[];
    /** The Inbox is grouped by these, when there are any. */
    categories?: Category[];
  }
): { sections: TaskSection[]; flatTasks: Task[] } {
  const topTasks = tasks.filter((t) => !t.parentTaskId);
  let sections: TaskSection[] = [];

  if (kind === "all") {
    const open = topTasks.filter((t) => !t.completedAt && !t.deletedAt);
    const projects = options?.projects ?? [];
    const known = new Set(projects.map((p) => p.id));
    const unassigned = open.filter((t) => !t.projectId || !known.has(t.projectId));
    for (const p of projects) {
      const projectTasks = open.filter((t) => t.projectId === p.id);
      if (projectTasks.length > 0) {
        sections.push({ id: `all:${p.id}`, label: p.name, tasks: projectTasks, color: p.color });
      }
    }
    if (unassigned.length > 0) {
      sections.push({ id: "all:none", label: "No Project", tasks: unassigned });
    }
  } else if (kind === "inbox") {
    const inbox = topTasks.filter((t) => !t.projectId && !t.scheduledDate);
    const cats = options?.categories ?? [];
    if (cats.length === 0) {
      sections = [{ id: "inbox", label: "", tasks: inbox }];
    } else {
      const known = new Set(cats.map((c) => c.id));
      for (const c of cats) {
        const catTasks = inbox.filter((t) => t.categoryId === c.id);
        if (catTasks.length > 0) {
          sections.push({ id: `cat:${c.id}`, label: c.name, tasks: catTasks, color: c.color, categoryGroup: true, categoryId: c.id });
        }
      }
      const rest = inbox.filter((t) => !t.categoryId || !known.has(t.categoryId));
      if (rest.length > 0) {
        sections.push({ id: "cat:none", label: "Uncategorized", tasks: rest, categoryGroup: true, categoryId: null });
      }
    }
  } else if (kind === "waiting") {
    sections = [{ id: "waiting", label: "", tasks: topTasks.filter((t) => t.status === "waiting") }];
  } else if (kind === "saved-view" && options?.savedView) {
    const matched = topTasks.filter((t) => evaluateFilterAst(t, options.savedView!.filterAst, todayIso));
    sections = [{ id: options.savedView.id, label: "", tasks: matched }];
  } else if (kind === "project" && options?.projectId) {
    const projectTasks = topTasks.filter((t) => t.projectId === options.projectId);
    const secs = options.projectSections ?? [];
    if (secs.length === 0) {
      sections = [{ id: options.projectId, label: "", tasks: projectTasks }];
    } else {
      // Tasks whose section no longer exists fall back to General.
      const known = new Set(secs.map((s) => s.id));
      const unsectioned = projectTasks.filter((t) => !t.sectionId || !known.has(t.sectionId));
      sections.push({ id: "unsectioned", label: "General", tasks: unsectioned, sectionId: null });
      for (const s of secs) {
        sections.push({
          id: s.id,
          label: s.name,
          tasks: projectTasks.filter((t) => t.sectionId === s.id),
          sectionId: s.id,
        });
      }
    }
  } else if (kind === "today") {
    const overdue = topTasks.filter((t) => isOverdue(t.scheduledDate, todayIso) || isOverdue(t.deadline, todayIso));
    const overdueIds = new Set(overdue.map((t) => t.id));
    const dueToday = topTasks.filter((t) => !overdueIds.has(t.id) && t.scheduledDate === todayIso);
    const todayIds = new Set([...overdueIds, ...dueToday.map((t) => t.id)]);
    const soonDeadlines = topTasks.filter((t) => !todayIds.has(t.id) && isWithinNext48Hours(t.deadline, todayIso));

    if (overdue.length > 0) sections.push({ id: "overdue", label: "Overdue", tasks: overdue });
    sections.push({ id: "today", label: overdue.length > 0 ? "Today" : "", tasks: dueToday });
    if (soonDeadlines.length > 0) {
      sections.push({ id: "deadlines", label: "Upcoming Deadlines (48h)", tasks: soonDeadlines });
    }
  } else if (kind === "upcoming") {
    const buckets: Record<"tomorrow" | "this_week" | "next_week" | "later", Task[]> = {
      tomorrow: [],
      this_week: [],
      next_week: [],
      later: [],
    };
    for (const t of topTasks) {
      if (!t.scheduledDate) continue;
      const b = classifyUpcomingBucket(t.scheduledDate, todayIso);
      if (b) buckets[b].push(t);
    }
    const labels: Array<[keyof typeof buckets, string]> = [
      ["tomorrow", "Tomorrow"],
      ["this_week", "This Week"],
      ["next_week", "Next Week"],
      ["later", "Later"],
    ];
    for (const [key, label] of labels) {
      if (buckets[key].length > 0) sections.push({ id: key, label, tasks: buckets[key] });
    }
  }

  return { sections, flatTasks: sections.flatMap((s) => s.tasks) };
}

interface TaskListViewProps {
  routeKind: "inbox" | "today" | "upcoming" | "waiting" | "all" | "project" | "saved-view";
  /** Project color dot shown next to the title (project view). */
  titleColor?: string;
  title: string;
  sections: TaskSection[];
  flatTasks: Task[];
  subtasksMap: Map<string, Task[]>;
  projectMap: Map<string, Project>;
  todayIso: string;
  calendarTasks: Task[];
  onCreateOnDate: (iso: string) => void;
  focusedTaskId: string | null;
  selectedTaskId: string | null;
  multiSelectedIds: Set<string>;
  progress?: { completed: number; total: number };
  activeProjectId?: string;
  onOpenMobileMenu: () => void;
  /** Opens quick capture from the phone header. */
  onQuickCapture: () => void;
  /** For the row right-click menu. */
  projects?: Project[];
  onUpdateTask?: (id: string, data: UpdateTaskInput) => void;
  onDeleteTask?: (id: string) => void;
  onInlineCreate: (title: string, sectionId?: string | null) => void;
  onCreateSection?: (projectId: string, name: string) => void;
  onRenameSection?: (id: string, name: string) => void;
  onDeleteSection?: (id: string) => void;
  /** Moves a task within or between project sections. */
  onMoveTask?: (
    id: string,
    patch: { sortOrder: string; sectionId?: string | null },
    version: number
  ) => void;
  onFocusTask: (id: string) => void;
  onSelectTask: (id: string, shiftKey: boolean) => void;
  onCompleteTask: (id: string) => void;
  onReopenTask: (id: string) => void;
  onReorderTask: (id: string, newSortOrder: string, version: number) => void;
  onMoveStatus: (id: string, status: TaskStatus, version: number) => void;
  categories?: Category[];
  /** AI: suggest categories (none yet) or sort the uncategorized tasks. */
  onSortWithAI?: () => void;
  sortingCategories?: boolean;
  sortCategoriesError?: string | null;
  onCreateCategory?: (name: string) => void;
  onRenameCategory?: (id: string, name: string) => void;
  onDeleteCategory?: (id: string) => void;
}

const EMPTY_COPY: Record<string, string> = {
  inbox: "Inbox zero.",
  today: "All clear for today.",
  upcoming: "Nothing scheduled ahead.",
  waiting: "Nothing waiting on others.",
  all: "No open tasks anywhere.",
  project: "No open tasks in this project.",
  "saved-view": "No tasks match this filter.",
};

const shownIn = (sections: TaskSection[], keep: (t: Task) => boolean): TaskSection[] =>
  sections
    .map((s) => ({ ...s, tasks: s.tasks.filter(keep) }))
    // Category groups emptied by the filter go; other sections keep their place.
    .filter((s) => !s.categoryGroup || s.tasks.length > 0);

export function TaskListView({
  routeKind,
  title,
  titleColor,
  sections: allSections,
  flatTasks: allFlatTasks,
  subtasksMap,
  projectMap,
  todayIso,
  calendarTasks: allCalendarTasks,
  onCreateOnDate,
  focusedTaskId,
  selectedTaskId,
  multiSelectedIds,
  progress,
  activeProjectId,
  onOpenMobileMenu,
  onQuickCapture,
  projects,
  onUpdateTask,
  onDeleteTask,
  onInlineCreate,
  onCreateSection,
  onRenameSection,
  onDeleteSection,
  onMoveTask,
  onFocusTask,
  onSelectTask,
  onCompleteTask,
  onReopenTask,
  onReorderTask,
  onMoveStatus,
  categories = [],
  onSortWithAI,
  sortingCategories = false,
  sortCategoriesError,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
}: TaskListViewProps) {
  // Category filter, remembered per view. Ids of deleted categories are ignored.
  const filterKey = `${routeKind}:${activeProjectId ?? (routeKind === "saved-view" ? title : "")}`;
  const categoryFilter = useCategoryFilter(filterKey);
  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const categoryOf = (t: Task) => (t.categoryId && categoryById.has(t.categoryId) ? t.categoryId : null);
  const activeFilter = useMemo(
    () => new Set([...categoryFilter.selected].filter((id) => id === UNCATEGORIZED || categoryById.has(id))),
    [categoryFilter.selected, categoryById]
  );
  const keep = (t: Task) => activeFilter.size === 0 || activeFilter.has(categoryOf(t) ?? UNCATEGORIZED);
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of allFlatTasks) {
      const key = t.categoryId && categoryById.has(t.categoryId) ? t.categoryId : UNCATEGORIZED;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [allFlatTasks, categoryById]);
  const filtering = activeFilter.size > 0;
  const sections = filtering ? shownIn(allSections, keep) : allSections;
  const flatTasks = filtering ? allFlatTasks.filter(keep) : allFlatTasks;
  const calendarTasks = filtering ? allCalendarTasks.filter(keep) : allCalendarTasks;
  const groupedByCategory = allSections.some((s) => s.categoryGroup);
  const showCategoryBar =
    !!onSortWithAI && (categories.length > 0 || (routeKind === "inbox" && allFlatTasks.length > 0));

  const [displayMode, setDisplayMode] = useState<"list" | "kanban" | "calendar">("list");
  const [addingSection, setAddingSection] = useState(false);
  const [sectionName, setSectionName] = useState("");
  const [showCompleted, setShowCompleted] = useState(false);
  const completedQuery = useCompletedTasks(activeProjectId);
  const completedTasks = completedQuery.data ?? [];
  const totalCount = flatTasks.length;
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const collapsedSections = useCollapsedSections();
  /** The scheduled date a section already states, so rows needn't repeat it. */
  const impliedDate = (section: TaskSection): string | undefined => {
    if (routeKind === "today" && section.id === "today") return todayIso;
    if (routeKind === "upcoming" && section.id === "tomorrow") return addDays(todayIso, 1);
    return undefined;
  };
  const hasProjectSections = sections.some((sec) => sec.sectionId !== undefined);
  const isFolded = (sec: TaskSection) =>
    (sec.sectionId !== undefined || !!sec.categoryGroup) && collapsedSections.isCollapsed(sec.id);
  // Folded sections' rows aren't mounted, so keep them out of the sortable list.
  const sortableIds = useMemo(
    () => sections.filter((sec) => !isFolded(sec)).flatMap((sec) => sec.tasks.map((t) => t.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sections, collapsedSections.isCollapsed]
  );

  useEffect(() => {
    setShowCompleted(false);
  }, [routeKind, activeProjectId]);

  const handleDragEnd = (event: DragEndEvent) => {
    if (hasProjectSections) {
      handleSectionDragEnd(event);
      return;
    }
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    if (groupedByCategory && moveToCategory(String(active.id), String(over.id))) return;
    // In a grouped Inbox the neighbours come from the task's own group only.
    const list = groupedByCategory
      ? sections.find((s) => s.tasks.some((t) => t.id === active.id))?.tasks ?? []
      : flatTasks;
    const oldIdx = list.findIndex((t) => t.id === active.id);
    const newIdx = list.findIndex((t) => t.id === over.id);
    if (oldIdx === -1 || newIdx === -1) return;
    const moved = list[oldIdx]!;
    const prev =
      newIdx > 0 ? list[newIdx - (newIdx > oldIdx ? 0 : 1)]?.sortOrder ?? null : null;
    const next =
      newIdx < list.length - 1
        ? list[newIdx + (newIdx > oldIdx ? 1 : 0)]?.sortOrder ?? null
        : null;
    onReorderTask(moved.id, midpointOrder(prev, next), moved.version);
  };

  /**
   * Inbox grouped by category: dropping a task on another group (its header
   * or one of its rows) moves the task to that category. True if it did.
   */
  const moveToCategory = (taskId: string, overId: string): boolean => {
    const groupOf = (id: string) => sections.find((s) => s.categoryGroup && s.tasks.some((t) => t.id === id));
    const target = overId.startsWith(SECTION_HEAD_PREFIX)
      ? sections.find((s) => s.id === overId.slice(SECTION_HEAD_PREFIX.length))
      : groupOf(overId);
    if (!target?.categoryGroup) return false;
    if (groupOf(taskId) === target) return false;
    haptic("light");
    onUpdateTask?.(taskId, { categoryId: target.categoryId ?? null });
    return true;
  };

  /** Reorders within a section, or moves a task to another section. */
  const handleSectionDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || !onMoveTask) return;
    const moved = flatTasks.find((t) => t.id === active.id);
    if (!moved) return;
    const sectionOf = (taskId: string) => sections.find((sec) => sec.tasks.some((t) => t.id === taskId));
    const overId = String(over.id);

    let target: TaskSection | undefined;
    let index: number;
    let list: Task[];
    if (overId.startsWith(SECTION_HEAD_PREFIX) || overId.startsWith(SECTION_END_PREFIX)) {
      const toHead = overId.startsWith(SECTION_HEAD_PREFIX);
      const id = overId.slice((toHead ? SECTION_HEAD_PREFIX : SECTION_END_PREFIX).length);
      target = sections.find((sec) => sec.id === id);
      if (!target) return;
      list = target.tasks.filter((t) => t.id !== moved.id);
      index = toHead ? 0 : list.length;
    } else {
      if (overId === active.id) return;
      target = sectionOf(overId);
      if (!target) return;
      list = target.tasks.filter((t) => t.id !== moved.id);
      if (sectionOf(moved.id) === target) {
        // Same section: the dragged row takes the hovered row's place.
        index = target.tasks.findIndex((t) => t.id === overId);
      } else {
        index = list.findIndex((t) => t.id === overId);
      }
    }
    if (target.sectionId === undefined) return;

    const prev = list[index - 1]?.sortOrder ?? null;
    const next = list[index]?.sortOrder ?? null;
    const sectionChanged = sectionOf(moved.id) !== target;
    onMoveTask(
      moved.id,
      {
        sortOrder: midpointOrder(prev, next),
        ...(sectionChanged ? { sectionId: target.sectionId } : {}),
      },
      moved.version
    );
  };

  const todaySubtitle =
    routeKind === "today"
      ? parseLocalDate(todayIso).toLocaleDateString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
        })
      : null;

  return (
    <TaskSheet>
      <StickyBlurHeader
        innerClassName={displayMode === "list" ? undefined : "max-w-[912px]"}
      >
        <div className="flex items-center justify-between gap-2 md:gap-3">
          <div className="min-w-0 flex items-center gap-1 md:gap-2.5">
            <AccountMenuButton onOpenMenu={onOpenMobileMenu} />
            <div className="min-w-0 flex items-baseline gap-2 md:gap-2.5">
              {titleColor && (
                <ProjectDot color={titleColor} className="w-3 h-3 self-center" />
              )}
              <h1 className="orbit-view-title max-md:truncate">{title}</h1>
              {todaySubtitle && (
                <span className="hidden sm:inline orbit-meta text-[var(--text-tertiary)]">
                  {todaySubtitle}
                </span>
              )}
              {/* The progress ring already shows done/total, so skip the bare count there. */}
              {!progress && totalCount > 0 && (
                <span className="text-[15px] font-medium text-[var(--text-tertiary)] tabular-nums">
                  {totalCount}
                </span>
              )}
            </div>
          </div>

          <div className="shrink-0 flex items-center gap-2.5 md:gap-3">
            {progress && <ProgressRing completed={progress.completed} total={progress.total} />}

            <div
              role="group"
              aria-label="View"
              className="inline-flex items-center p-[3px] rounded-full md:rounded-[9px] bg-[var(--bg-hover)] border border-[var(--border-hairline)]"
            >
              {(
                [
                  ["list", ListGlyph, "List view"],
                  ["kanban", BoardGlyph, "Board view"],
                  ["calendar", CalendarGlyph, "Calendar view"],
                ] as const
              ).map(([mode, Glyph, label]) => {
                const on = displayMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    data-haptic
                    title={label}
                    onClick={() => {
                      if (!on) haptic("light");
                      setDisplayMode(mode);
                    }}
                    aria-label={label}
                    aria-pressed={on}
                    className={cn(
                      "relative w-9 h-[30px] md:w-8 md:h-6 rounded-full md:rounded-[6px] flex items-center justify-center cursor-pointer transition-colors duration-150",
                      on ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
                    )}
                  >
                    {on && (
                      <motion.span
                        layoutId="view-mode-pill"
                        transition={INDICATOR_SPRING}
                        className="mobile-tabbar-active absolute inset-0 rounded-full md:rounded-[6px]"
                      />
                    )}
                    <Glyph active={on} className="relative w-[18px] h-[18px] md:w-4 md:h-4" />
                  </button>
                );
              })}
            </div>

            {/* Phones have no N key: quick capture lives here, by the title. */}
            <motion.button
              type="button"
              data-haptic
              onClick={onQuickCapture}
              aria-label="Quick capture"
              whileTap={{ scale: 0.9 }}
              style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,0.22), 0 3px 10px rgba(0,0,0,0.16)" }}
              className="md:hidden w-9 h-9 rounded-full bg-[var(--accent-primary)] text-[var(--accent-contrast)] flex items-center justify-center cursor-pointer"
            >
              <Plus className="w-5 h-5" strokeWidth={2} />
            </motion.button>
          </div>
        </div>
        {showCategoryBar && (
          <div className="mt-2.5 max-md:mt-2 -mx-1">
            <CategoryBar
              // A fresh bar per view, so it starts scrolled to "All".
              key={filterKey}
              categories={categories}
              counts={categoryCounts}
              total={allFlatTasks.length}
              selected={activeFilter}
              onToggle={categoryFilter.toggle}
              onClear={categoryFilter.clear}
              onSortWithAI={() => onSortWithAI?.()}
              sorting={sortingCategories}
              sortError={sortCategoriesError}
              onCreate={(name) => onCreateCategory?.(name)}
              onRename={(id, name) => onRenameCategory?.(id, name)}
              onDelete={(id) => onDeleteCategory?.(id)}
            />
          </div>
        )}
      </StickyBlurHeader>

      {displayMode === "kanban" ? (
        <KanbanView
          tasks={flatTasks}
          onSelectTask={(id) => onSelectTask(id, false)}
          onCompleteTask={onCompleteTask}
          onMoveStatus={onMoveStatus}
        />
      ) : displayMode === "calendar" ? (
        <CalendarView
          tasks={calendarTasks}
          todayIso={todayIso}
          onSelectTask={(id) => onSelectTask(id, false)}
          onCreateOnDate={onCreateOnDate}
        />
      ) : (
        <motion.div
          // Phones get a short settle-in when the list changes; desktop stays put.
          key={isDesktop ? "list" : `${routeKind}:${activeProjectId ?? title}`}
          initial={isDesktop ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={PANEL_TRANSITION}
          className="max-w-[760px] mx-auto px-3 sm:px-6 space-y-6"
        >
          {totalCount === 0 && sections.length <= 1 ? (
            <div className="py-14 text-center space-y-1.5">
              <p className="text-[14px] text-[var(--text-secondary)]">
                {filtering && allFlatTasks.length > 0
                  ? "Nothing in these categories."
                  : EMPTY_COPY[routeKind] ?? "All clear."}
              </p>
              <p className="md:hidden orbit-meta text-[var(--text-tertiary)]">
                Tap + to capture, or hold the orb to talk.
              </p>
              <p className="max-md:hidden orbit-meta text-[var(--text-tertiary)]">
                Press <Kbd className="mx-0.5">N</Kbd> to capture or <Kbd className="mx-0.5">?</Kbd> for shortcuts.
              </p>
            </div>
          ) : (
            <DndContext collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
                {sections.map((section) => {
                  const rows = (
                    <div className="space-y-0.5 pt-0.5">
                      {section.tasks.map((task) => (
                        <TaskContextMenu
                          key={task.id}
                          task={task}
                          projects={projects ?? []}
                          categories={categories}
                          todayIso={todayIso}
                          onOpen={(id) => onSelectTask(id, false)}
                          onComplete={onCompleteTask}
                          onUpdate={(id, data) => onUpdateTask?.(id, data)}
                          onDelete={(id) => onDeleteTask?.(id)}
                        >
                        <SortableTaskRow
                          task={task}
                          project={
                            // Grouped views already say which project a row belongs to.
                            task.projectId && routeKind !== "project" && routeKind !== "all"
                              ? projectMap.get(task.projectId)
                              : undefined
                          }
                          category={
                            // The Inbox's groups already say which category a row is in.
                            !groupedByCategory && task.categoryId ? categoryById.get(task.categoryId) : undefined
                          }
                          subtasks={subtasksMap.get(task.id)}
                          onOpenTask={(id) => onSelectTask(id, false)}
                          todayIso={todayIso}
                          hideScheduledDate={impliedDate(section)}
                          focused={focusedTaskId === task.id}
                          selected={selectedTaskId === task.id}
                          multiSelected={multiSelectedIds.has(task.id)}
                          onFocus={() => onFocusTask(task.id)}
                          onSelect={(shift) => onSelectTask(task.id, shift)}
                          onComplete={onCompleteTask}
                        />
                        </TaskContextMenu>
                      ))}
                    </div>
                  );

                  if (section.categoryGroup) {
                    const folded = isFolded(section);
                    const catId = section.categoryId;
                    return (
                      <section key={section.id} className="space-y-1">
                        <ProjectSectionHeader
                          id={section.id}
                          title={section.label}
                          count={section.tasks.length}
                          collapsed={folded}
                          editable={!!catId}
                          dotColor={section.color ? cssColor(section.color) : undefined}
                          onToggle={() => collapsedSections.toggle(section.id)}
                          onRename={(name) => catId && onRenameCategory?.(catId, name)}
                          onDelete={() => catId && onDeleteCategory?.(catId)}
                        />
                        <AnimatePresence initial={false}>
                          {!folded && (
                            <motion.div
                              key="rows"
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={PANEL_TRANSITION}
                              className="overflow-hidden"
                            >
                              {rows}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </section>
                    );
                  }

                  if (section.sectionId === undefined) {
                    return (
                      <section key={section.id} className="space-y-1">
                        {section.label && (
                          <SectionHeader
                            title={section.label}
                            count={section.tasks.length}
                            dotColor={section.color}
                          />
                        )}
                        {rows}
                      </section>
                    );
                  }

                  const folded = isFolded(section);
                  return (
                    <section key={section.id} className="space-y-1">
                      <ProjectSectionHeader
                        id={section.id}
                        title={section.label}
                        count={section.tasks.length}
                        collapsed={folded}
                        editable={section.sectionId !== null}
                        onToggle={() => collapsedSections.toggle(section.id)}
                        onRename={(name) => onRenameSection?.(section.id, name)}
                        onDelete={() => onDeleteSection?.(section.id)}
                      />
                      <AnimatePresence initial={false}>
                        {!folded && (
                          <motion.div
                            key="rows"
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={PANEL_TRANSITION}
                            className="overflow-hidden"
                          >
                            {rows}
                            <InlineAddTask
                              dropId={`${SECTION_END_PREFIX}${section.id}`}
                              onCreate={(title) => onInlineCreate(title, section.sectionId)}
                            />
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </section>
                  );
                })}
              </SortableContext>
            </DndContext>
          )}

          {/* Quiet inline quick-add row (each project section has its own) */}
          {!hasProjectSections && <InlineAddTask onCreate={(title) => onInlineCreate(title)} />}

          {/* Add Section in Project View */}
          {activeProjectId && onCreateSection && (
            <div className="px-2.5">
              {addingSection ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (sectionName.trim()) {
                      onCreateSection(activeProjectId, sectionName.trim());
                      setSectionName("");
                      setAddingSection(false);
                    }
                  }}
                  className="flex items-center gap-2.5 py-1.5"
                >
                  <Plus className="w-3.5 h-3.5 text-[var(--text-tertiary)]" strokeWidth={1.75} />
                  <input
                    autoFocus
                    value={sectionName}
                    maxLength={80}
                    onChange={(e) => setSectionName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setSectionName("");
                        setAddingSection(false);
                      }
                    }}
                    onBlur={() => {
                      if (!sectionName.trim()) setAddingSection(false);
                    }}
                    placeholder="Section name… (Enter to add)"
                    className="flex-1 bg-transparent orbit-section-header text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] placeholder:font-normal outline-none"
                  />
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingSection(true)}
                  className="inline-flex items-center gap-2 max-md:gap-3 py-1.5 max-md:min-h-11 text-[13px] max-md:text-[15px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 max-md:w-[18px] max-md:h-[18px]" strokeWidth={1.75} /> Add section
                </button>
              )}
            </div>
          )}

          {/* Quiet Per-View Completed History Toggle */}
          <div className="pt-2 max-md:pt-1 px-2.5 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setShowCompleted((v) => !v)}
              className="inline-flex items-center gap-1.5 max-md:min-h-11 orbit-meta text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] cursor-pointer"
            >
              {showCompleted ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              {showCompleted ? "Hide completed" : "Show completed"}
            </button>

            {showCompleted && (
              <div className="mt-2 space-y-1">
                {completedTasks.length === 0 && completedQuery.isPending ? null : completedTasks.length === 0 ? (
                  <p className="orbit-meta text-[var(--text-tertiary)] py-2">No completed tasks yet.</p>
                ) : (
                  completedTasks.map((ct) => (
                    <div
                      key={ct.id}
                      className="flex items-center gap-2.5 max-md:gap-3 px-2 py-1.5 max-md:min-h-11 rounded-[8px] text-[var(--text-tertiary)]"
                    >
                      <Checkbox
                        checked
                        priority={ct.priority}
                        aria-label={`Reopen ${ct.title}`}
                        onCheckedChange={() => onReopenTask(ct.id)}
                      />
                      <span className="orbit-task-title line-through truncate">{ct.title}</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </motion.div>
      )}
    </TaskSheet>
  );
}
