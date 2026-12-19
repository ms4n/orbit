import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  closestCenter,
  defaultDropAnimationSideEffects,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DropAnimation,
  type Modifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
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
  ACTION_ICON,
  ACTION_ROW_GAP,
  ACTION_ROW_PAD,
  ACTION_STROKE,
  ActionIconSlot,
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

const EASE_OUT = "cubic-bezier(0.2, 0, 0, 1)";
const ICON_MD = { width: "var(--icon-md)", height: "var(--icon-md)" } as const;
const SORT_TRANSITION = { duration: 200, easing: EASE_OUT };
const DROP_ANIMATION: DropAnimation = {
  duration: 200,
  easing: EASE_OUT,
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0" } } }),
};
/** Rows only move up and down. */
const lockToVertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });
/** The row under the pointer, else the nearest one (gaps, keyboard). */
const pointerThenClosest: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length > 0 ? hits : closestCenter(args);
};

/**
 * A row you can drag anywhere on it with the mouse (after a few pixels, so
 * clicks still open it), or from its grip with the keyboard. While it's
 * dragged a floating copy follows the pointer and this spot shows where it
 * will land.
 */
function SortableTaskRow(props: Parameters<typeof TaskRow>[0]) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.task.id,
    transition: SORT_TRANSITION,
  });
  const { onKeyDown, ...mouse } = listeners ?? {};
  return (
    <div
      ref={setNodeRef}
      {...mouse}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "rounded-[var(--radius-row)]",
        isDragging && "bg-[var(--bg-hover)] outline outline-1 outline-dashed outline-[var(--border-strong)] -outline-offset-1"
      )}
    >
      <div className={isDragging ? "invisible" : undefined}>
        <TaskRow {...props} dragHandleProps={{ ...attributes, onKeyDown }} />
      </div>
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
  // Manual order everywhere, so a dragged row stays where it was dropped.
  const topTasks = tasks
    .filter((t) => !t.parentTaskId)
    .sort((a, b) => (a.sortOrder < b.sortOrder ? -1 : a.sortOrder > b.sortOrder ? 1 : 0));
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
  useEffect(() => {
    setShowCompleted(false);
  }, [routeKind, activeProjectId]);

  // ---- Drag and drop -------------------------------------------------------
  // While a row is dragged, `preview` says where every row sits (section id
  // -> task ids), so a row can hop into another group before it's dropped.
  // It stays until the moved task shows up in the data, so nothing jumps back.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [preview, setPreview] = useState<Record<string, string[]> | null>(null);
  const previewRef = useRef(preview);
  previewRef.current = preview;
  const justMovedRef = useRef(false);
  // The pointer has left the list (towards the sidebar): the row floats
  // freely and no group takes it; `dropTarget` is the sidebar list under it.
  const listRef = useRef<HTMLDivElement>(null);
  const outsideRef = useRef(false);
  const dropTargetRef = useRef<HTMLElement | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const collision: CollisionDetection = (args) => (outsideRef.current ? [] : pointerThenClosest(args));
  const followPointer: Modifier = (args) => (outsideRef.current ? args.transform : lockToVertical(args));
  const justDroppedRef = useRef(false);
  const clearTimerRef = useRef<number | undefined>(undefined);

  const taskById = useMemo(() => new Map(flatTasks.map((t) => [t.id, t])), [flatTasks]);
  const sectionById = useMemo(() => new Map(sections.map((sec) => [sec.id, sec])), [sections]);
  const layout = useMemo(
    () => Object.fromEntries(sections.map((sec) => [sec.id, sec.tasks.map((t) => t.id)])) as Record<string, string[]>,
    [sections]
  );
  const layoutKey = sections.map((sec) => `${sec.id}:${sec.tasks.map((t) => t.id).join(",")}`).join("|");
  useEffect(() => {
    if (!activeId) setPreview(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);
  useEffect(() => () => window.clearTimeout(clearTimerRef.current), []);

  const shownSections = useMemo(() => {
    if (!preview) return sections;
    return sections.map((sec) => ({
      ...sec,
      tasks: (preview[sec.id] ?? []).map((id) => taskById.get(id)).filter((t): t is Task => !!t),
    }));
  }, [sections, preview, taskById]);

  const containerOf = (id: string, l: Record<string, string[]>) => Object.keys(l).find((k) => l[k]!.includes(id));
  const containerForOver = (overId: string, l: Record<string, string[]>) => {
    if (overId.startsWith(SECTION_HEAD_PREFIX)) return overId.slice(SECTION_HEAD_PREFIX.length);
    if (overId.startsWith(SECTION_END_PREFIX)) return overId.slice(SECTION_END_PREFIX.length);
    return containerOf(overId, l);
  };
  /** Rows can change category groups or project sections; other groupings (dates, projects) are fixed. */
  const canMoveBetween = (from: string, to: string) => {
    const a = sectionById.get(from);
    const b = sectionById.get(to);
    if (!a || !b) return false;
    return (!!a.categoryGroup && !!b.categoryGroup) || (a.sectionId !== undefined && b.sectionId !== undefined);
  };

  const setTargetEl = (el: HTMLElement | null) => {
    if (dropTargetRef.current === el) return;
    dropTargetRef.current?.removeAttribute("data-drop-over");
    el?.setAttribute("data-drop-over", "");
    dropTargetRef.current = el;
    setDropTarget(el?.dataset.taskDrop ?? null);
  };

  const handleDragMove = ({ activatorEvent, delta }: DragMoveEvent) => {
    const start = activatorEvent as MouseEvent;
    const rect = listRef.current?.getBoundingClientRect();
    if (typeof start.clientX !== "number" || !rect) return; // keyboard drags stay in the list
    const x = start.clientX + delta.x;
    const y = start.clientY + delta.y;
    outsideRef.current = x < rect.left - 12 || x > rect.right + 12;
    const el = outsideRef.current
      ? (document.elementsFromPoint(x, y).find((n) => n instanceof HTMLElement && n.closest("[data-task-drop]")) as
          | HTMLElement
          | undefined)
      : undefined;
    setTargetEl((el?.closest("[data-task-drop]") as HTMLElement | null) ?? null);
  };

  /** What dropping on a sidebar list changes, or null if the task is already there. */
  const patchFor = (task: Task, target: string): UpdateTaskInput | null => {
    if (target === "inbox") {
      if (!task.projectId && !task.scheduledDate) return null;
      return { projectId: null, sectionId: null, scheduledDate: null, scheduledTime: null };
    }
    if (target === "today") return task.scheduledDate === todayIso ? null : { scheduledDate: todayIso };
    if (target === "upcoming") {
      const tomorrow = addDays(todayIso, 1);
      return task.scheduledDate === tomorrow ? null : { scheduledDate: tomorrow };
    }
    if (target === "waiting") return task.status === "waiting" ? null : { status: "waiting" };
    if (target.startsWith("project:")) {
      const projectId = target.slice("project:".length);
      return task.projectId === projectId ? null : { projectId, sectionId: null };
    }
    return null;
  };

  const endDrag = () => {
    outsideRef.current = false;
    // Only the highlight goes; `dropTarget` stays until the next drag so the
    // overlay knows not to fly back (see DragOverlay below).
    dropTargetRef.current?.removeAttribute("data-drop-over");
    dropTargetRef.current = null;
    setActiveId(null);
    document.body.style.removeProperty("cursor");
    justDroppedRef.current = true;
    window.setTimeout(() => (justDroppedRef.current = false), 0);
  };

  const handleDragStart = ({ active }: DragStartEvent) => {
    window.clearTimeout(clearTimerRef.current);
    setDropTarget(null);
    setActiveId(String(active.id));
    setPreview(layout);
    document.body.style.cursor = "grabbing";
    haptic("light");
  };

  const handleDragOver = ({ active, over }: DragOverEvent) => {
    const l = previewRef.current;
    if (!over || !l || justMovedRef.current) return;
    const activeKey = String(active.id);
    const overKey = String(over.id);
    const from = containerOf(activeKey, l);
    const to = containerForOver(overKey, l);
    if (!from || !to || from === to || !canMoveBetween(from, to)) return;
    if (isFolded(sectionById.get(to)!)) return; // a folded group takes the drop on its header
    const target = l[to]!.filter((id) => id !== activeKey);
    let index = target.length;
    if (overKey.startsWith(SECTION_HEAD_PREFIX)) index = 0;
    else if (!overKey.startsWith(SECTION_END_PREFIX)) {
      const overIndex = target.indexOf(overKey);
      const r = active.rect.current.translated;
      const below = !!r && r.top + r.height / 2 > over.rect.top + over.rect.height / 2;
      if (overIndex >= 0) index = overIndex + (below ? 1 : 0);
    }
    target.splice(index, 0, activeKey);
    // Moving the row changes what's under the pointer: wait a frame before
    // the next hop, or it can flip back and forth.
    justMovedRef.current = true;
    requestAnimationFrame(() => (justMovedRef.current = false));
    setPreview({ ...l, [from]: l[from]!.filter((id) => id !== activeKey), [to]: target });
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const sidebarTarget = dropTargetRef.current?.dataset.taskDrop;
    endDrag();
    if (!sidebarTarget) setDropTarget(null);
    if (sidebarTarget) {
      setPreview(null);
      const task = taskById.get(String(active.id));
      const patch = task ? patchFor(task, sidebarTarget) : null;
      if (task && patch) {
        haptic("medium");
        onUpdateTask?.(task.id, { ...patch, version: task.version });
      }
      return;
    }
    let l = previewRef.current;
    const activeKey = String(active.id);
    let container = l ? containerOf(activeKey, l) : undefined;
    if (!over || !l || !container) {
      setPreview(null);
      return;
    }
    const overKey = String(over.id);
    const overContainer = containerForOver(overKey, l);
    let ids = l[container]!;
    if (overContainer === container) {
      const rest = ids.filter((id) => id !== activeKey);
      if (overKey.startsWith(SECTION_HEAD_PREFIX)) ids = [activeKey, ...rest];
      else if (overKey.startsWith(SECTION_END_PREFIX)) ids = [...rest, activeKey];
      else if (overKey !== activeKey) ids = arrayMove(ids, ids.indexOf(activeKey), ids.indexOf(overKey));
    } else if (overContainer && canMoveBetween(container, overContainer)) {
      // Dropped on a folded group's header: it goes to the top of that group.
      l = { ...l, [container]: ids.filter((id) => id !== activeKey) };
      container = overContainer;
      ids = [activeKey, ...l[overContainer]!.filter((id) => id !== activeKey)];
    }

    const fromContainer = containerOf(activeKey, layout);
    if (fromContainer === container && layout[container]!.join() === ids.join()) {
      setPreview(null);
      return;
    }
    setPreview({ ...l, [container]: ids });
    // If the data never changes (an error, say), don't hold the preview forever.
    clearTimerRef.current = window.setTimeout(() => setPreview(null), 2500);

    const task = taskById.get(activeKey);
    const section = sectionById.get(container);
    if (!task || !section) return;
    const i = ids.indexOf(activeKey);
    const sortOrder = midpointOrder(
      taskById.get(ids[i - 1] ?? "")?.sortOrder ?? null,
      taskById.get(ids[i + 1] ?? "")?.sortOrder ?? null
    );
    const changedGroup = fromContainer !== container;
    if (section.categoryGroup) {
      onUpdateTask?.(task.id, {
        sortOrder,
        ...(changedGroup ? { categoryId: section.categoryId ?? null } : {}),
        version: task.version,
      });
    } else if (section.sectionId !== undefined && onMoveTask) {
      onMoveTask(task.id, { sortOrder, ...(changedGroup ? { sectionId: section.sectionId } : {}) }, task.version);
    } else {
      onReorderTask(task.id, sortOrder, task.version);
    }
  };

  const handleDragCancel = () => {
    endDrag();
    setDropTarget(null);
    setPreview(null);
  };

  const activeTask = activeId ? taskById.get(activeId) : undefined;

  const rowProps = (task: Task, section: TaskSection | undefined): Parameters<typeof TaskRow>[0] => ({
    task,
    project:
      // Grouped views already say which project a row belongs to.
      task.projectId && routeKind !== "project" && routeKind !== "all" ? projectMap.get(task.projectId) : undefined,
    category:
      // The Inbox's groups already say which category a row is in.
      !groupedByCategory && task.categoryId ? categoryById.get(task.categoryId) : undefined,
    subtasks: subtasksMap.get(task.id),
    onOpenTask: (id) => onSelectTask(id, false),
    todayIso,
    hideScheduledDate: section ? impliedDate(section) : undefined,
    focused: focusedTaskId === task.id,
    selected: selectedTaskId === task.id,
    multiSelected: multiSelectedIds.has(task.id),
    onFocus: () => onFocusTask(task.id),
    onSelect: (shift) => onSelectTask(task.id, shift),
    onComplete: onCompleteTask,
  });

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
      {/* The same 48px header row, title scale and padding as the Board, My Work and Projects. */}
      <StickyBlurHeader
        innerClassName={displayMode === "list" ? undefined : "max-w-[912px]"}
        className="pb-1.5 md:pb-3 md:pt-4"
      >
        <div className="o2-header-row">
          <AccountMenuButton onOpenMenu={onOpenMobileMenu} />
          <div className="min-w-0 flex-1 flex items-baseline gap-2 pl-2">
            {titleColor && <ProjectDot color={titleColor} className="w-2 h-2 self-center" />}
            <h1 className="o2-header-title truncate">{title}</h1>
            {todaySubtitle && (
              <span className="hidden sm:inline truncate orbit-meta text-[var(--text-tertiary)]">{todaySubtitle}</span>
            )}
            {/* The progress ring already shows done/total, so skip the bare count there. */}
            {!progress && totalCount > 0 && <span className="o2-header-count">{totalCount}</span>}
          </div>

          <div className="shrink-0 flex items-center gap-2 md:gap-3">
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

            {/* Phones have no N key: quick capture lives here, by the title, as the Board's 36px + button. */}
            <button
              type="button"
              data-haptic
              onClick={() => {
                haptic("light");
                onQuickCapture();
              }}
              aria-label="Quick capture"
              title="Quick capture"
              className="md:hidden o2-btn o2-btn-primary w-[var(--ctrl-btn-h)] px-0"
            >
              <Plus style={ICON_MD} strokeWidth={1.75} />
            </button>
          </div>
        </div>
        {showCategoryBar && (
          // Chips bleed 4px left for their focus ring; the 36px pencil and AI buttons end flush right, under the +.
          <div className="mt-2 md:mt-1 -ml-1">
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
            <DndContext
              sensors={sensors}
              collisionDetection={collision}
              onDragStart={handleDragStart}
              onDragMove={handleDragMove}
              onDragOver={handleDragOver}
              onDragEnd={handleDragEnd}
              onDragCancel={handleDragCancel}
            >
              <div
                ref={listRef}
                className="space-y-6"
                // A drop ends with a mouseup; don't let it also open a row.
                onClickCapture={(e) => {
                  if (justDroppedRef.current) {
                    e.stopPropagation();
                    e.preventDefault();
                  }
                }}
              >
                {shownSections.map((section) => {
                  const rows = (
                    <SortableContext
                      items={isFolded(section) ? [] : section.tasks.map((t) => t.id)}
                      strategy={verticalListSortingStrategy}
                    >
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
                        <SortableTaskRow {...rowProps(task, section)} />
                        </TaskContextMenu>
                      ))}
                    </div>
                    </SortableContext>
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
              </div>
              {createPortal(
                // Dropped on a sidebar list, the row leaves this view: no fly-back.
                <DragOverlay dropAnimation={dropTarget ? null : DROP_ANIMATION} modifiers={[followPointer]} zIndex={60}>
                  {activeTask ? (
                    <div
                      className={cn(
                        "rounded-[var(--radius-row)] bg-[var(--bg-elevated)] cursor-grabbing transition-[scale,opacity] duration-150",
                        dropTarget ? "scale-[0.9] opacity-80" : "scale-[1.015]"
                      )}
                      style={{ boxShadow: "var(--shadow-popover)" }}
                    >
                      <TaskRow
                        {...rowProps(activeTask, shownSections.find((sec) => sec.tasks.some((t) => t.id === activeTask.id)))}
                        // Same layout as the row it lifts from, grip space included.
                        dragHandleProps={{}}
                        focused={false}
                        selected={false}
                        multiSelected={false}
                      />
                    </div>
                  ) : null}
                </DragOverlay>,
                document.body
              )}
            </DndContext>
          )}

          {/* Quiet inline quick-add row (each project section has its own) */}
          {!hasProjectSections && <InlineAddTask onCreate={(title) => onInlineCreate(title)} />}

          {/* Add Section in Project View */}
          {activeProjectId && onCreateSection && (
            <div className={ACTION_ROW_PAD}>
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
                  className={cn("flex items-center py-1.5 max-md:min-h-11", ACTION_ROW_GAP)}
                >
                  <ActionIconSlot>
                    <Plus className="text-[var(--text-tertiary)]" style={ACTION_ICON} strokeWidth={ACTION_STROKE} />
                  </ActionIconSlot>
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
                  className={cn(
                    "inline-flex items-center py-1.5 max-md:min-h-11 text-[13px] max-md:text-[15px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] cursor-pointer",
                    ACTION_ROW_GAP
                  )}
                >
                  <ActionIconSlot>
                    <Plus style={ACTION_ICON} strokeWidth={ACTION_STROKE} />
                  </ActionIconSlot>
                  Add section
                </button>
              )}
            </div>
          )}

          {/* Quiet Per-View Completed History Toggle */}
          <div className={cn("pt-2 max-md:pt-1 border-t border-[var(--border-hairline)]", ACTION_ROW_PAD)}>
            <button
              type="button"
              onClick={() => setShowCompleted((v) => !v)}
              aria-expanded={showCompleted}
              className={cn(
                "inline-flex items-center py-1.5 max-md:min-h-11 text-[13px] max-md:text-[15px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] cursor-pointer",
                ACTION_ROW_GAP
              )}
            >
              <ActionIconSlot>
                {showCompleted ? (
                  <ChevronDown style={ACTION_ICON} strokeWidth={ACTION_STROKE} />
                ) : (
                  <ChevronRight style={ACTION_ICON} strokeWidth={ACTION_STROKE} />
                )}
              </ActionIconSlot>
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
