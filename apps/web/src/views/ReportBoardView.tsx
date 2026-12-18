import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AutoScrollActivator,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  closestCenter,
  defaultDropAnimationSideEffects,
  rectIntersection,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragCancelEvent,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DropAnimation,
  type DroppableContainer,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  REPORT_STATUSES,
  REPORT_STATUS_LABELS,
  midpointOrder,
  reportProjectIds,
  type Report,
  type ReportProject,
  type ReportStatus,
  type ReportTeam,
  type ReportType,
  type ReportUser,
} from "@orbit/shared";
import { AccountMenuButton } from "../components/AccountMenuButton";
import { Badge, SectionHeader, StickyBlurHeader, TaskSheet, cn } from "../components/ui";
import { Globe, ListChecks, Lock, Paperclip, Plus, Search } from "../components/ui/Icon";
import { ReportSignals } from "../components/ReportSignals";
import { ActiveFilterRow, BoardFilterButton, NO_PROJECT, OWNER_ME, activeFilters, useBoardFilter } from "../components/BoardFilter";
import { TYPE_META } from "../components/reportTypeMeta";
import { TeamDot } from "../components/TeamSwitcher";
import { cssColor } from "../lib/colors";
import { haptic } from "../lib/haptics";
import { setCardDragging } from "../lib/cardDrag";
import { useSnapHaptic } from "../hooks/useSnapHaptic";

interface ReportBoardViewProps {
  /** Where the filter is remembered: a team workspace ("team:<slug>") or a project ("project:<id>"). */
  scope: string;
  /** The item types this board shows (from the team's board mode); one type hides the Type filter. */
  types: readonly ReportType[];
  /** The items in scope (the team's, or the project's), every type. */
  reports: Report[];
  /** The projects this board offers in its filter and rows: the team's own and the shared ones. */
  projects: ReportProject[];
  /** Every project the viewer can see, for the names on cards. */
  allProjects?: ReportProject[];
  teams: ReportTeam[];
  /** Show each card's team (All teams). */
  showTeam?: boolean;
  users: ReportUser[];
  /** The signed-in user's email (for "Assigned to me"). */
  me: string | undefined;
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  onOpen: (id: string) => void;
  onCreate: () => void;
  /** A drag changes the stage and order only, never the projects. */
  onMove: (id: string, patch: { status?: ReportStatus; sortOrder: string }) => void;
  /** Cross-team public items can't be dragged: they are read and comment only. */
  canMove?: (report: Report) => boolean;
  onOpenMobileMenu: () => void;
  /** The header's search button (Cmd+K). */
  onOpenSearch?: () => void;
  /** The header's title: the team switcher, or the project's name. */
  title: ReactNode;
  /** More header buttons, before Filter (a project's pin). */
  actions?: ReactNode;
  /** What + makes, for its label ("New work item"). */
  createLabel?: string;
  /** True when viewing a cross-team public board (read and comment only; hides + New). */
  readOnly?: boolean;
  /**
   * Scopes the board to one report project (a project workspace): the
   * project filter and "Group by project" give way to the workspace itself.
   */
  lockedProjectId?: string;
}

const EASE_OUT = "cubic-bezier(0.2, 0, 0, 1)";
const DROP_MS = 200;
const DROP_ANIMATION: DropAnimation = {
  duration: DROP_MS,
  easing: EASE_OUT,
  // `orbit-dropping` lets the lifted card ease back to size as it lands (see ReportCard).
  sideEffects: defaultDropAnimationSideEffects({
    styles: { active: { opacity: "0" } },
    className: { dragOverlay: "orbit-dropping" },
  }),
};
/**
 * Edge scrolling while a card is dragged. The finger or pointer drives it (a
 * phone card is nearly as wide as the screen, so its rect would always sit in
 * the edge zone), and the top speed is gentle (5px per 5ms at the very edge),
 * so the lane glides one column at a time instead of rocketing past the middle.
 */
const AUTO_SCROLL = {
  activator: AutoScrollActivator.Pointer,
  threshold: { x: 0.2, y: 0.15 },
  acceleration: 5,
  interval: 5,
  layoutShiftCompensation: false,
};
/** Columns change height and the phone lanes scroll during a drag: keep their rects fresh. */
const MEASURING = { droppable: { strategy: MeasuringStrategy.Always } };
/** How far inside another column the pointer must reach before the card moves there. */
const COLUMN_SWITCH_INSET = 20;
/** A click this soon after a drop is the drop's own (phones send it up to ~250ms late). */
const DROP_CLICK_GUARD_MS = 350;
/** Longest wait for a phone lane's glide onto the dropped column before snapping resumes. */
const LANE_SETTLE_MAX_MS = 600;
const COLUMN_PREFIX = "column:";
const ALL_LANE = "all";
/** A project workspace's (empty) project picks: one stable set, so memos keep. */
const NO_PICKS = new Set<string>();
/**
 * A card's drag id is "<lane>~<report id>": grouped by project, a report with
 * several projects shows once in each of their rows.
 */
const itemKey = (lane: string, id: string) => `${lane}~${id}`;
const reportIdOf = (key: string) => key.slice(key.indexOf("~") + 1);
const laneOfColumn = (column: string) => column.split("|")[0];

/** The lane part of a `<lane>|<status>` column key. */
const columnLane = (column: string) => column.slice(0, column.lastIndexOf("|"));

/**
 * The column (`<lane>|<status>`) a dragged card is over.
 *
 * - With a pointer (mouse, touch), a column reaches down to the bottom of the
 *   tallest column in its lane, so a short phone column still catches a card
 *   dragged beside a long one.
 * - The card stays in `last` while the pointer is anywhere inside it, or in a
 *   gap. It moves to another column only once the pointer is 20px inside it,
 *   so a card resting on a boundary never flips back and forth.
 * - Without a pointer (keyboard), the card's own rect decides.
 * - Only columns are considered, never a stray card in a distant column.
 */
function pickColumn(
  args: Parameters<CollisionDetection>[0],
  columns: DroppableContainer[],
  last: string | undefined
): string | undefined {
  const keyOf = (id: string | number) => String(id).slice(COLUMN_PREFIX.length);
  const pointer = args.pointerCoordinates;
  if (!pointer) {
    const [hit] = rectIntersection({ ...args, droppableContainers: columns });
    const nearest = hit ?? closestCenter({ ...args, droppableContainers: columns })[0];
    return nearest ? keyOf(nearest.id) : last;
  }
  const boxes: { key: string; lane: string; left: number; right: number; top: number }[] = [];
  const laneBottom = new Map<string, number>();
  for (const c of columns) {
    const rect = args.droppableRects.get(c.id);
    if (!rect) continue;
    const key = keyOf(c.id);
    const lane = columnLane(key);
    boxes.push({ key, lane, left: rect.left, right: rect.right, top: rect.top });
    laneBottom.set(lane, Math.max(laneBottom.get(lane) ?? rect.bottom, rect.bottom));
  }
  const within = (b: (typeof boxes)[number], inset: number) =>
    pointer.x >= b.left + inset &&
    pointer.x <= b.right - inset &&
    pointer.y >= b.top &&
    pointer.y <= (laneBottom.get(b.lane) ?? b.top);
  const current = boxes.find((b) => b.key === last);
  if (current && within(current, 0)) return current.key;
  const next = boxes.find((b) => within(b, COLUMN_SWITCH_INSET));
  if (next) return next.key;
  if (current) return current.key;
  const [nearest] = closestCenter({ ...args, droppableContainers: columns });
  return nearest ? keyOf(nearest.id) : undefined;
}

/**
 * Glides a phone lane so `column`'s column sits at the lane's snap position.
 * Returns the lane when it started moving, or null when there is nothing to
 * wait for (desktop grid, already in place, reduced motion, column gone).
 */
function alignLane(board: HTMLElement | null, column: string | undefined): HTMLElement | null {
  if (!board || !column) return null;
  const el = Array.from(board.querySelectorAll<HTMLElement>("[data-column]")).find((c) => c.dataset.column === column);
  const lane = el?.parentElement;
  if (!el || !lane) return null;
  const style = getComputedStyle(lane);
  // Only the phone layout is a sliding flex row; the desktop grid stays put.
  if (style.display !== "flex" || lane.scrollWidth <= lane.clientWidth) return null;
  const padding = parseFloat(style.scrollPaddingLeft) || 0;
  const offset = el.getBoundingClientRect().left - lane.getBoundingClientRect().left - lane.clientLeft - padding;
  const left = Math.min(lane.scrollWidth - lane.clientWidth, Math.max(0, lane.scrollLeft + offset));
  if (Math.abs(left - lane.scrollLeft) < 1) return null;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  lane.scrollTo({ left, behavior: reduce ? "auto" : "smooth" });
  return reduce ? null : lane;
}

interface Lane {
  key: string;
  name: string;
  color: string;
  isPublic?: boolean;
}

const PRIORITY_TONE = { urgent: "urgent", high: "high", medium: "neutral", low: "neutral" } as const;

/** "3d", "5h", "now": how long ago, kept short for cards. */
function ago(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d`;
  return `${Math.round(days / 30)}mo`;
}

/** Done/total of the markdown checklist items, if there are any. */
function checklist(body: string): { done: number; total: number } | null {
  const items = body.match(/^\s*[-*+] \[[ xX]\]/gm);
  if (!items) return null;
  return { done: items.filter((i) => /\[[xX]\]/.test(i)).length, total: items.length };
}

export function initials(user: ReportUser | string): string {
  const email = typeof user === "string" ? user : user.email;
  const name = typeof user === "string" ? "" : user.name ?? "";
  const source = name || email.split("@")[0] || email;
  const parts = source
    .split(/[\s._-]+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/** Owner avatars, overlapping. */
export function OwnerStack({ owners, users, size = 20 }: { owners: string[]; users: ReportUser[]; size?: number }) {
  if (owners.length === 0) return null;
  const shown = owners.slice(0, 3);
  return (
    <span className="inline-flex items-center" title={owners.join(", ")}>
      {shown.map((email, i) => {
        const user = users.find((u) => u.email === email) ?? email;
        return (
          <span
            key={email}
            style={{ width: size, height: size, marginLeft: i === 0 ? 0 : -6, fontSize: size * 0.42 }}
            className="inline-flex items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] font-semibold ring-2 ring-[var(--bg-surface)]"
          >
            {initials(user)}
          </span>
        );
      })}
      {owners.length > 3 && <span className="ml-1 orbit-meta text-[var(--text-tertiary)]">+{owners.length - 3}</span>}
    </span>
  );
}

function ReportCard({
  report,
  projects,
  showProject,
  showType,
  team,
  users,
  selected,
  lifted,
  still,
}: {
  report: Report;
  /** Its known projects, primary first. */
  projects: ReportProject[];
  /** Off in project rows: the row already says it. */
  showProject: boolean;
  /** A board with several types marks each card with its type's icon. */
  showType?: boolean;
  /** Its team, on the All teams board. */
  team?: ReportTeam;
  users: ReportUser[];
  selected?: boolean;
  /** The copy under the finger or pointer while dragging. */
  lifted?: boolean;
  /** No press feedback: a drag is under way. */
  still?: boolean;
}) {
  const list = checklist(report.body);
  const project = showProject ? projects[0] : undefined;
  const isPublic = projects.some((p) => p.isPublic);
  const shots = (report.body.match(/!\[[^\]]*\]\(/g) ?? []).length;
  const type = TYPE_META[report.type] ?? TYPE_META.feature;
  const TypeIcon = type.icon;
  return (
    <div
      className={cn(
        "rounded-[var(--radius-row)] p-3 max-md:p-3.5 bg-[var(--bg-surface)] border space-y-2 select-none transition-[scale,border-color] duration-150 ease-[var(--ease-orbit)]",
        // A crisp press on a phone, like a native list cell; none once a drag is under way.
        !lifted && !still && "max-md:active:scale-[0.985] motion-reduce:active:scale-100",
        // Lifted: a touch larger in the hand, back to size as the drop lands.
        lifted && "motion-safe:scale-[1.02] [.orbit-dropping_&]:scale-100",
        selected ? "border-[color-mix(in_srgb,var(--text-primary)_22%,transparent)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--text-primary)_5%,transparent)]" : "border-[var(--border-hairline)] hover:border-[var(--border-strong)]",
        lifted ? "cursor-grabbing" : "cursor-pointer"
      )}
      style={lifted ? { boxShadow: "var(--shadow-popover)" } : undefined}
    >
      <div className="flex items-start gap-2">
        <span className="orbit-task-title text-[var(--text-primary)] line-clamp-3 flex-1 min-w-0">{report.title}</span>
        {report.priority && report.priority !== "low" && report.priority !== "medium" && (
          <Badge tone={PRIORITY_TONE[report.priority]} className="capitalize mt-0.5">
            {report.priority}
          </Badge>
        )}
      </div>
      <ReportSignals report={report} />
      <div className="flex items-center gap-2 min-w-0 orbit-meta text-[var(--text-tertiary)]">
        {showType && (
          <span className="shrink-0 inline-flex" title={type.one} aria-label={type.one}>
            <TypeIcon style={{ width: "var(--icon-sm)", height: "var(--icon-sm)", color: `var(--palette-${type.tint})` }} strokeWidth={1.75} />
          </span>
        )}
        <span className="tabular-nums shrink-0">#{report.number}</span>
        {team && (
          <span className="shrink-0 max-w-[96px] inline-flex items-center gap-1" title={`Team: ${team.name}`}>
            <TeamDot color={team.color} className="w-1.5 h-1.5" />
            <span className="truncate">{team.name}</span>
          </span>
        )}
        {project && (
          <span className="min-w-0 inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: cssColor(project.color) }} />
            <span className="truncate">{project.name}</span>
            {projects.length > 1 && (
              <span className="shrink-0 tabular-nums" title={`Also in ${projects.slice(1).map((p) => p.name).join(", ")}`}>
                +{projects.length - 1}
              </span>
            )}
          </span>
        )}
        {isPublic && report.hiddenFromPublic && (
          <span className="shrink-0 inline-flex items-center" title="Private: not on In the Works" aria-label="Private">
            <Lock style={{ width: "var(--icon-sm)", height: "var(--icon-sm)" }} strokeWidth={1.75} />
          </span>
        )}
        {list && (
          <span className="shrink-0 inline-flex items-center gap-0.5 tabular-nums">
            <ListChecks style={{ width: "var(--icon-sm)", height: "var(--icon-sm)" }} strokeWidth={1.75} />
            {list.done}/{list.total}
          </span>
        )}
        {shots > 0 && (
          <span className="shrink-0 inline-flex items-center gap-0.5 tabular-nums">
            <Paperclip style={{ width: "var(--icon-sm)", height: "var(--icon-sm)" }} strokeWidth={1.75} />
            {shots}
          </span>
        )}
        <span className="flex-1" />
        <span className="shrink-0 tabular-nums" title={new Date(report.createdAt).toLocaleString()}>
          {ago(report.createdAt)}
        </span>
        <OwnerStack owners={report.owners} users={users} size={18} />
      </div>
    </div>
  );
}

function SortableCard({
  sortId,
  onOpen,
  ...props
}: {
  /** "<lane>~<report id>". */
  sortId: string;
  report: Report;
  projects: ReportProject[];
  showProject: boolean;
  showType: boolean;
  team?: ReportTeam;
  users: ReportUser[];
  selected: boolean;
  /** Read only (a cross-team public item): it opens, but never drags. */
  locked?: boolean;
  /** Some card on the board is being dragged. */
  boardDragging: boolean;
  onOpen: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortId,
    disabled: props.locked,
    transition: { duration: 200, easing: EASE_OUT },
  });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => onOpen(props.report.id)}
      onKeyDown={(e) => {
        listeners?.onKeyDown?.(e);
        if (e.key === "Enter" && !e.defaultPrevented) onOpen(props.report.id);
      }}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "rounded-[var(--radius-row)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]",
        // Press and hold drags on a phone: no grey tap flash, no iOS link callout.
        "touch-manipulation [-webkit-tap-highlight-color:transparent] [-webkit-touch-callout:none]",
        isDragging && "bg-[var(--bg-hover)] outline outline-1 outline-dashed outline-[var(--border-strong)] -outline-offset-1"
      )}
    >
      <div className={isDragging ? "invisible" : undefined}>
        <ReportCard
          report={props.report}
          projects={props.projects}
          showProject={props.showProject}
          showType={props.showType}
          team={props.team}
          users={props.users}
          selected={props.selected}
          still={isDragging || props.boardDragging}
        />
      </div>
    </div>
  );
}

function Column({
  container,
  status,
  ids,
  compact,
  children,
}: {
  /** `<lane>|<status>`: which project lane and stage this column is. */
  container: string;
  status: ReportStatus;
  ids: string[];
  /** Grouped rows are shorter. */
  compact?: boolean;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `${COLUMN_PREFIX}${container}` });
  return (
    <section
      ref={setNodeRef}
      data-column={container}
      aria-label={REPORT_STATUS_LABELS[status]}
      className={cn(
        // Concentric corners: the column's radius is the card's plus the 6px gap between them.
        "flex flex-col rounded-[calc(var(--radius-row)+6px)] p-1.5",
        compact ? "min-h-[88px]" : "min-h-[160px]",
        // One swipe moves one column (see .o2-kanban): ~84vw wide on phones, so the next one peeks in.
        "bg-[var(--bg-canvas)]",
        // No outline at rest (it would double the card's at the corners); an accent one while a card is over it.
        isOver && "outline outline-1 -outline-offset-1 outline-[var(--accent-primary)]"
      )}
    >
      <header className="flex items-center justify-between px-2 pt-0.5 pb-2">
        <span className="orbit-section-header text-[var(--text-secondary)]">{REPORT_STATUS_LABELS[status]}</span>
        <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{ids.length}</span>
      </header>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div className="flex-1 space-y-2">{children}</div>
      </SortableContext>
    </section>
  );
}


const ICON_MD = { width: "var(--icon-md)", height: "var(--icon-md)" };

/**
 * A team's Kanban board (Orbit 2.0): New, In progress, Done. One 48px header
 * row (title, Filter, Search, +); filters live in one sheet or popover, and
 * only while some are on does one compact line name them. Phones scroll the
 * columns sideways one at a time with the next peeking in; wide screens show
 * all three. Drag a card to change its stage or order; click it to open it.
 */
export const ReportBoardView = memo(function ReportBoardView({
  scope,
  types,
  reports,
  projects,
  allProjects,
  teams,
  showTeam = false,
  users,
  me,
  loading,
  error,
  selectedId,
  onOpen,
  onCreate,
  onMove,
  canMove,
  onOpenMobileMenu,
  onOpenSearch,
  title,
  actions,
  createLabel = "New",
  readOnly = false,
  lockedProjectId,
}: ReportBoardViewProps) {
  const stored = useBoardFilter(scope);
  // A workspace is one project already: no project picks, no project rows.
  const filter = lockedProjectId ? { ...stored, projects: NO_PICKS, grouped: false } : stored;
  const projectById = useMemo(() => new Map((allProjects ?? projects).map((p) => [p.id, p])), [allProjects, projects]);
  const offered = useMemo(() => new Set(projects.map((p) => p.id)), [projects]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  /** Its projects on this board, primary first; [NO_PROJECT] for none. */
  const projectKeys = (r: Report) => {
    const ids = reportProjectIds(r).filter((id) => offered.has(id));
    return ids.length > 0 ? ids : [NO_PROJECT];
  };
  const inScope = useMemo(
    () => reports.filter((r) => types.includes(r.type) && (!lockedProjectId || reportProjectIds(r).includes(lockedProjectId))),
    [reports, types, lockedProjectId]
  );
  const needsInfoCount = useMemo(() => inScope.filter((r) => r.needsInfo).length, [inScope]);
  const active = activeFilters(filter, { types, needsInfoCount });
  const ownerEmail = filter.owner === OWNER_ME ? me : filter.owner;
  const shown = useMemo(
    () =>
      inScope.filter((r) => {
        if (active.type && r.type !== active.type) return false;
        if (filter.owner && !(ownerEmail && r.owners.includes(ownerEmail))) return false;
        if (active.needsInfo && !r.needsInfo) return false;
        if (filter.projects.size === 0) return true;
        return projectKeys(r).some((k) => filter.projects.has(k));
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inScope, active.type, active.needsInfo, filter.owner, ownerEmail, filter.projects, offered]
  );
  // An item counts once under each of its projects.
  const projectCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of inScope) for (const key of projectKeys(r)) counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inScope, offered]);

  /** The rows an item shows in: every project it has when grouped. */
  const lanesOf = (r: Report) => (!filter.grouped ? [ALL_LANE] : projectKeys(r));

  // Rows of the board: one per project when grouped (in project order), else one.
  const lanes = useMemo((): Lane[] => {
    if (!filter.grouped) return [{ key: ALL_LANE, name: "", color: "" }];
    const picked = (key: string) => filter.projects.size === 0 || filter.projects.has(key);
    const rows: Lane[] = projects
      .filter((p) => picked(p.id) && (projectCounts.get(p.id) ?? 0) > 0)
      .map((p) => ({ key: p.id, name: p.name, color: p.color, isPublic: p.isPublic }));
    if (picked(NO_PROJECT) && (shown.some((r) => lanesOf(r).includes(NO_PROJECT)) || rows.length === 0)) {
      rows.push({ key: NO_PROJECT, name: "No project", color: "" });
    }
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter.grouped, filter.projects, projects, shown, projectCounts]);

  // Column contents ("<lane>|<status>" -> "<lane>~<report id>" keys), in manual order.
  const layout = useMemo(() => {
    const sorted = [...shown].sort((a, b) => (a.sortOrder < b.sortOrder ? -1 : a.sortOrder > b.sortOrder ? 1 : 0));
    const out: Record<string, string[]> = {};
    for (const lane of lanes) for (const s of REPORT_STATUSES) out[`${lane.key}|${s}`] = [];
    for (const r of sorted) for (const lane of lanesOf(r)) out[`${lane}|${r.status}`]?.push(itemKey(lane, r.id));
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, lanes]);
  const byId = useMemo(() => new Map(inScope.map((r) => [r.id, r])), [inScope]);

  // ---- Drag and drop: the same feel as task lists --------------------------
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Phones: press and hold a card, so swiping still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [preview, setPreview] = useState<Record<string, string[]> | null>(null);
  const previewRef = useRef(preview);
  previewRef.current = preview;
  const justMovedRef = useRef(false);
  const justDroppedRef = useRef(false);
  const dropGuardTimerRef = useRef<number | undefined>(undefined);
  const clearTimerRef = useRef<number | undefined>(undefined);
  const boardRef = useRef<HTMLDivElement>(null);
  const layoutKey = Object.entries(layout)
    .map(([k, ids]) => `${k}:${ids.join(",")}`)
    .join(";");
  useEffect(() => {
    if (!activeId) setPreview(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);
  const columns = preview ?? layout;

  // ---- Phone lanes: no snapping while a card is dragged or landing ---------
  // Mandatory scroll snap would pull the lane back on every auto-scroll step,
  // so it is off for the drag. It stays off through the drop animation; then
  // the lane glides onto the column the card landed in and snapping resumes.
  const [settling, setSettling] = useState(false);
  const settleCleanupRef = useRef<(() => void) | undefined>(undefined);
  const dragging = activeId !== null;
  const snapOff = dragging || settling;
  useLayoutEffect(() => {
    if (!snapOff) return;
    setCardDragging(true);
    return () => setCardDragging(false);
  }, [snapOff]);
  useEffect(
    () => () => {
      window.clearTimeout(clearTimerRef.current);
      window.clearTimeout(dropGuardTimerRef.current);
      settleCleanupRef.current?.();
    },
    []
  );

  const stopSettling = () => {
    settleCleanupRef.current?.();
    settleCleanupRef.current = undefined;
  };

  const settleLane = (column: string | undefined) => {
    stopSettling();
    setSettling(true);
    let timer = 0;
    let lane: HTMLElement | null = null;
    const cleanup = () => {
      window.clearTimeout(timer);
      lane?.removeEventListener("scrollend", done);
    };
    function done() {
      cleanup();
      settleCleanupRef.current = undefined;
      setSettling(false);
    }
    // Let the drop animation land before the lane moves under it.
    timer = window.setTimeout(() => {
      lane = alignLane(boardRef.current, column);
      if (!lane) return done();
      lane.addEventListener("scrollend", done, { once: true });
      timer = window.setTimeout(done, LANE_SETTLE_MAX_MS);
    }, DROP_MS);
    settleCleanupRef.current = cleanup;
  };

  // ---- Collision: the column first, then the closest card inside it --------
  const lastColumnRef = useRef<string | undefined>(undefined);
  const collisionDetection = useCallback<CollisionDetection>((args) => {
    const columnContainers = args.droppableContainers.filter((c) => String(c.id).startsWith(COLUMN_PREFIX));
    const column = pickColumn(args, columnContainers, lastColumnRef.current);
    if (!column) return [];
    lastColumnRef.current = column;
    const ids = previewRef.current?.[column] ?? [];
    if (ids.length > 0) {
      const cards = args.droppableContainers.filter((c) => ids.includes(String(c.id)));
      const [card] = closestCenter({ ...args, droppableContainers: cards });
      if (card) return [card];
    }
    return [{ id: `${COLUMN_PREFIX}${column}` }];
  }, []);

  const columnOf = (id: string, l: Record<string, string[]>): string | undefined => {
    if (id.startsWith(COLUMN_PREFIX)) return id.slice(COLUMN_PREFIX.length);
    return Object.keys(l).find((k) => l[k]!.includes(id));
  };

  const handleDragStart = ({ active: a }: DragStartEvent) => {
    window.clearTimeout(clearTimerRef.current);
    window.clearTimeout(dropGuardTimerRef.current);
    justDroppedRef.current = false;
    stopSettling();
    setSettling(false);
    lastColumnRef.current = columnOf(String(a.id), layout);
    setActiveId(String(a.id));
    setPreview(layout);
    document.body.style.cursor = "grabbing";
    haptic("light");
  };

  const handleDragOver = ({ active: a, over }: DragOverEvent) => {
    const l = previewRef.current;
    if (!over || !l || justMovedRef.current) return;
    const id = String(a.id);
    const from = columnOf(id, l);
    const to = columnOf(String(over.id), l);
    // A card moves between stages of its own row only: dragging never changes its projects.
    if (!from || !to || from === to || laneOfColumn(from) !== laneOfColumn(to)) return;
    const target = (l[to] ?? []).filter((x) => x !== id);
    let index = target.length;
    const overId = String(over.id);
    if (!overId.startsWith(COLUMN_PREFIX)) {
      const overIndex = target.indexOf(overId);
      const r = a.rect.current.translated;
      const below = !!r && r.top + r.height / 2 > over.rect.top + over.rect.height / 2;
      if (overIndex >= 0) index = overIndex + (below ? 1 : 0);
    }
    target.splice(index, 0, id);
    justMovedRef.current = true;
    requestAnimationFrame(() => (justMovedRef.current = false));
    setPreview({ ...l, [from]: (l[from] ?? []).filter((x) => x !== id), [to]: target });
  };

  /** `column`: where the card ends up, for the phone lane to settle on. */
  const endDrag = (column: string | undefined) => {
    setActiveId(null);
    lastColumnRef.current = undefined;
    document.body.style.removeProperty("cursor");
    // Swallow the click a phone sends after the drop, so the card doesn't open.
    justDroppedRef.current = true;
    window.clearTimeout(dropGuardTimerRef.current);
    dropGuardTimerRef.current = window.setTimeout(() => (justDroppedRef.current = false), DROP_CLICK_GUARD_MS);
    settleLane(column);
  };

  const handleDragEnd = ({ active: a, over }: DragEndEvent) => {
    const l = previewRef.current;
    const id = String(a.id);
    const column = l ? columnOf(id, l) : undefined;
    if (!over || !l || !column) {
      endDrag(columnOf(id, layout));
      setPreview(null);
      return;
    }
    endDrag(column);
    let ids = l[column] ?? [];
    const overId = String(over.id);
    if (columnOf(overId, l) === column && !overId.startsWith(COLUMN_PREFIX) && overId !== id) {
      ids = arrayMove(ids, ids.indexOf(id), ids.indexOf(overId));
    }
    const fromColumn = columnOf(id, layout);
    if (fromColumn === column && (layout[column] ?? []).join() === ids.join()) {
      setPreview(null);
      return;
    }
    setPreview({ ...l, [column]: ids });
    clearTimerRef.current = window.setTimeout(() => setPreview(null), 2500);
    const i = ids.indexOf(id);
    const neighbour = (key: string | undefined) => (key ? byId.get(reportIdOf(key))?.sortOrder ?? null : null);
    const sortOrder = midpointOrder(neighbour(ids[i - 1]), neighbour(ids[i + 1]));
    haptic(fromColumn !== column ? "medium" : "light");
    const toStatus = column.split("|")[1] as ReportStatus;
    const fromStatus = (fromColumn ?? "|").split("|")[1];
    onMove(reportIdOf(id), {
      sortOrder,
      ...(toStatus !== fromStatus ? { status: toStatus } : {}),
    });
  };

  const handleDragCancel = ({ active: a }: DragCancelEvent) => {
    endDrag(columnOf(String(a.id), layout));
    setPreview(null);
  };

  const lifted = activeId ? byId.get(reportIdOf(activeId)) : undefined;
  const cardProjects = (r: Report) => reportProjectIds(r).flatMap((id) => projectById.get(id) ?? []);
  const cardTeam = (r: Report) => {
    if (!showTeam) return undefined;
    const direct = r.teamIds?.find((id) => teamById.has(id));
    if (direct) return teamById.get(direct);
    for (const pid of reportProjectIds(r)) {
      const tid = projectById.get(pid)?.teamId;
      if (tid && teamById.has(tid)) return teamById.get(tid);
    }
    return undefined;
  };
  const multiType = types.length > 1;
  const emptyNew = types.length === 1 ? `New ${TYPE_META[types[0]!].one.toLowerCase()}s land here.` : "New items land here.";

  const snapHaptic = useSnapHaptic<HTMLDivElement>();
  const filterProjects = useMemo(
    () => projects.map((project) => ({ project, count: projectCounts.get(project.id) ?? 0 })),
    [projects, projectCounts]
  );

  return (
    <TaskSheet>
      <StickyBlurHeader innerClassName="max-w-[1180px]" className="pb-1.5 md:pb-3 md:pt-4">
        <div className="o2-header-row">
          <AccountMenuButton onOpenMenu={onOpenMobileMenu} />
          <div className="min-w-0 flex-1 flex items-center">{title}</div>
          {actions}
          <BoardFilterButton
            filter={stored}
            types={types}
            projects={filterProjects}
            noProjectCount={projectCounts.get(NO_PROJECT) ?? 0}
            users={users}
            me={me}
            needsInfoCount={needsInfoCount}
            lockedProject={!!lockedProjectId}
          />
          {onOpenSearch && (
            <button type="button" data-haptic className="o2-icon-btn" aria-label="Search" title="Search (Cmd+K)" onClick={onOpenSearch}>
              <Search style={ICON_MD} strokeWidth={1.75} />
            </button>
          )}
          {readOnly ? (
            <Badge
              tone="neutral"
              className="shrink-0"
              title="Public cross-team board: you can open items, read them, and comment, but not edit."
            >
              <Globe style={{ width: "var(--icon-sm)", height: "var(--icon-sm)" }} strokeWidth={1.75} aria-hidden />
              View only
            </Badge>
          ) : (
            <button
              type="button"
              data-haptic
              className="o2-btn o2-btn-primary max-md:w-[var(--ctrl-btn-h)] max-md:px-0"
              aria-label={createLabel}
              title={createLabel}
              onClick={() => {
                haptic("light");
                onCreate();
              }}
            >
              <Plus style={ICON_MD} strokeWidth={1.75} />
              <span className="max-md:hidden">New</span>
            </button>
          )}
        </div>
        <ActiveFilterRow filter={stored} types={types} needsInfoCount={needsInfoCount} projects={projects} users={users} />
      </StickyBlurHeader>

      {error ? (
        <p className="py-14 text-center text-[14px] text-[var(--text-secondary)]">{error}</p>
      ) : loading && inScope.length === 0 ? (
        <p className="py-14 text-center orbit-meta text-[var(--text-tertiary)]">Loading…</p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={collisionDetection}
          measuring={MEASURING}
          autoScroll={AUTO_SCROLL}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <div
            ref={boardRef}
            onClickCapture={(e) => {
              if (justDroppedRef.current) {
                e.stopPropagation();
                e.preventDefault();
              }
            }}
            className={cn(
              "max-w-[1180px] mx-auto px-3 sm:px-6 pb-16",
              filter.grouped && "space-y-6",
              // While a card is held, the page never pans under the finger.
              dragging && "touch-none"
            )}
          >
            {lanes.map((lane) => {
              const laneCount = REPORT_STATUSES.reduce((n, st) => n + (columns[`${lane.key}|${st}`]?.length ?? 0), 0);
              return (
                <section key={lane.key} aria-label={lane.name || undefined}>
                  {filter.grouped && (
                    <SectionHeader title={lane.name} count={laneCount} dotColor={lane.color || undefined} className="mb-2.5" />
                  )}
                  {/* Phones: the columns slide one at a time, the next one peeking in (not while a card is dragged). */}
                  <div ref={snapHaptic} className="o2-kanban md:overflow-x-auto sm:max-md:-mx-6 sm:max-md:px-6" data-snap-off={snapOff || undefined}>
                    {REPORT_STATUSES.map((status) => {
                      const container = `${lane.key}|${status}`;
                      const ids = columns[container] ?? [];
                      return (
                        <Column key={container} container={container} status={status} ids={ids} compact={filter.grouped}>
                          {ids.map((key) => {
                            const report = byId.get(reportIdOf(key));
                            if (!report) return null;
                            return (
                              <SortableCard
                                key={key}
                                sortId={key}
                                report={report}
                                projects={cardProjects(report)}
                                showProject={!filter.grouped && !lockedProjectId}
                                showType={multiType}
                                team={cardTeam(report)}
                                users={users}
                                selected={selectedId === report.id}
                                locked={canMove ? !canMove(report) : false}
                                boardDragging={dragging}
                                onOpen={onOpen}
                              />
                            );
                          })}
                          {ids.length === 0 && (
                            <p className={cn("px-2 text-center orbit-meta text-[var(--text-tertiary)]", filter.grouped ? "py-3" : "py-6")}>
                              {filter.grouped
                                ? "Drag cards here."
                                : status === "new"
                                  ? active.count > 0
                                    ? "Nothing new here."
                                    : emptyNew
                                  : "Drag cards here."}
                            </p>
                          )}
                        </Column>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
          {createPortal(
            <DragOverlay dropAnimation={DROP_ANIMATION} zIndex={60} className="pointer-events-none">
              {lifted ? (
                <div className="pointer-events-none">
                  <ReportCard
                    report={lifted}
                    projects={cardProjects(lifted)}
                    showProject={!filter.grouped && !lockedProjectId}
                    showType={multiType}
                    team={cardTeam(lifted)}
                    users={users}
                    lifted
                  />
                </div>
              ) : null}
            </DragOverlay>,
            document.body
          )}
        </DndContext>
      )}
    </TaskSheet>
  );
});
