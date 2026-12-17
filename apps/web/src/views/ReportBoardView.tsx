import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  REPORT_TYPE_LABELS,
  midpointOrder,
  reportProjectIds,
  reportTeamIds,
  type Report,
  type ReportProject,
  type ReportStatus,
  type ReportTeam,
  type ReportType,
  type ReportUser,
} from "@orbit/shared";
import { AccountMenuButton } from "../components/AccountMenuButton";
import { Badge, Button, SectionHeader, StickyBlurHeader, TaskSheet, cn } from "../components/ui";
import { Globe, HelpCircle, Layers, ListChecks, Lock, Paperclip, Plus, Users } from "../components/ui/Icon";
import { NEEDS_INFO_STYLE, ReportSignals } from "../components/ReportSignals";
import { cssColor } from "../lib/colors";
import { haptic } from "../lib/haptics";
import { setCardDragging } from "../lib/cardDrag";
import { useSnapHaptic } from "../hooks/useSnapHaptic";
import { perAccountKey } from "../lib/account";
import { openExternal } from "../lib/desktop";

interface ReportBoardViewProps {
  type: ReportType;
  reports: Report[];
  projects: ReportProject[];
  teams: ReportTeam[];
  users: ReportUser[];
  /** The signed-in user's email (for "Assigned to me" and "My teams"). */
  me: string | undefined;
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  onOpen: (id: string) => void;
  onCreate: () => void;
  /** A drag changes the stage and order only, never the projects. */
  onMove: (id: string, patch: { status?: ReportStatus; sortOrder: string }) => void;
  onOpenMobileMenu: () => void;
  /**
   * Scopes the board to one report project (a project workspace): only its
   * reports show, and the project chips and "Group by project" give way to
   * the workspace's own header. Owner, team and needs-info filters stay.
   */
  lockedProjectId?: string;
  /** Replaces the title row (the workspace's project header and tabs). */
  header?: ReactNode;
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
const NO_PROJECT = "none";
const NO_TEAM = "none";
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
        <span className="tabular-nums shrink-0">#{report.number}</span>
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
            <Lock className="w-3 h-3" strokeWidth={1.75} />
          </span>
        )}
        {list && (
          <span className="shrink-0 inline-flex items-center gap-0.5 tabular-nums">
            <ListChecks className="w-3 h-3" strokeWidth={1.75} />
            {list.done}/{list.total}
          </span>
        )}
        {shots > 0 && (
          <span className="shrink-0 inline-flex items-center gap-0.5 tabular-nums">
            <Paperclip className="w-3 h-3" strokeWidth={1.75} />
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
  users: ReportUser[];
  selected: boolean;
  /** Some card on the board is being dragged. */
  boardDragging: boolean;
  onOpen: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortId,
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
        " bg-[var(--bg-canvas)]",
        // One swipe moves one column; it can't fling past the next.
        "max-md:snap-start max-md:snap-always max-md:shrink-0 max-md:w-[82vw] max-md:max-w-[360px]",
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

interface BoardFilter {
  projects: Set<string>;
  teams: Set<string>;
  mine: boolean;
  myTeams: boolean;
  grouped: boolean;
  needsInfo: boolean;
}

/** Which projects, teams and owners a board is filtered to, remembered per board (and per project workspace). */
function useBoardFilter(type: ReportType, scope?: string) {
  const key = perAccountKey(scope ? `orbit_report_filter:${type}:project:${scope}` : `orbit_report_filter:${type}`);
  const read = (): BoardFilter => {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? "{}") as {
        projects?: string[];
        teams?: string[];
        mine?: boolean;
        myTeams?: boolean;
        grouped?: boolean;
        needsInfo?: boolean;
      };
      return {
        projects: new Set(raw.projects ?? []),
        teams: new Set(raw.teams ?? []),
        mine: !!raw.mine,
        myTeams: !!raw.myTeams,
        grouped: !!raw.grouped,
        needsInfo: !!raw.needsInfo,
      };
    } catch {
      return { projects: new Set(), teams: new Set(), mine: false, myTeams: false, grouped: false, needsInfo: false };
    }
  };
  const [state, setState] = useState(read);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setState(read()), [key]);
  const save = (patch: Partial<BoardFilter>) => {
    const next = { ...state, ...patch };
    setState(next);
    try {
      localStorage.setItem(key, JSON.stringify({ ...next, projects: [...next.projects], teams: [...next.teams] }));
    } catch {
      /* storage unavailable */
    }
  };
  return { ...state, save };
}

const chip =
  "shrink-0 inline-flex items-center gap-1.5 h-7 max-md:h-9 px-2.5 max-md:px-3.5 rounded-full text-[12.5px] max-md:text-[13.5px] font-medium leading-none whitespace-nowrap cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent] max-md:snap-start max-md:active:scale-[0.97] motion-reduce:active:scale-100 transition-[color,background-color,transform] duration-150 select-none";
const chipOff = "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]";

/**
 * A kanban board of bug reports or feature requests: New, In progress, Done.
 * Drag a card to change its stage or order; click it to open the report.
 */
export function ReportBoardView({
  type,
  reports,
  projects,
  teams,
  users,
  me,
  loading,
  error,
  selectedId,
  onOpen,
  onCreate,
  onMove,
  onOpenMobileMenu,
  lockedProjectId,
  header,
}: ReportBoardViewProps) {
  const stored = useBoardFilter(type, lockedProjectId);
  // A workspace is one project already: no project picks, no project rows.
  const filter = lockedProjectId ? { ...stored, projects: NO_PICKS, grouped: false } : stored;
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const teamById = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  /** Its projects that still exist, primary first; [NO_PROJECT] for none. */
  const projectKeys = (r: Report) => {
    const ids = reportProjectIds(r).filter((id) => projectById.has(id));
    return ids.length > 0 ? ids : [NO_PROJECT];
  };
  /** Its teams that still exist; [NO_TEAM] for none. */
  const teamKeys = (r: Report) => {
    const ids = reportTeamIds(r).filter((id) => teamById.has(id));
    return ids.length > 0 ? ids : [NO_TEAM];
  };
  const ofType = useMemo(
    () =>
      reports.filter((r) => r.type === type && (!lockedProjectId || reportProjectIds(r).includes(lockedProjectId))),
    [reports, type, lockedProjectId]
  );
  const needsInfoCount = useMemo(() => ofType.filter((r) => r.needsInfo).length, [ofType]);
  const myTeamIds = useMemo(
    () => new Set(me ? teams.filter((t) => t.members.includes(me)).map((t) => t.id) : []),
    [teams, me]
  );
  // A remembered filter with nothing left to match quietly lets go, so the board never looks empty for no reason.
  const needsInfoOn = filter.needsInfo && needsInfoCount > 0;
  const myTeamsOn = filter.myTeams && myTeamIds.size > 0;
  const teamFilter = useMemo(
    () => new Set([...filter.teams].filter((k) => k === NO_TEAM || teamById.has(k))),
    [filter.teams, teamById]
  );
  const shown = useMemo(
    () =>
      ofType.filter((r) => {
        if (filter.mine && !(me && r.owners.includes(me))) return false;
        if (needsInfoOn && !r.needsInfo) return false;
        if (myTeamsOn && !reportTeamIds(r).some((id) => myTeamIds.has(id))) return false;
        if (teamFilter.size > 0 && !teamKeys(r).some((k) => teamFilter.has(k))) return false;
        if (filter.projects.size === 0) return true;
        return projectKeys(r).some((k) => filter.projects.has(k));
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ofType, filter.mine, filter.projects, me, projectById, teamById, needsInfoOn, myTeamsOn, myTeamIds, teamFilter]
  );
  // A report counts once under each of its projects (and teams).
  const projectCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of ofType) for (const key of projectKeys(r)) counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ofType, projectById]);
  const teamCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of ofType) for (const key of teamKeys(r)) counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ofType, teamById]);

  /** The rows a report shows in: every project it has when grouped. */
  const lanesOf = (r: Report) => (!filter.grouped ? [ALL_LANE] : projectKeys(r));

  // Rows of the board: one per project when grouped (in project order), else one.
  const lanes = useMemo((): Lane[] => {
    if (!filter.grouped) return [{ key: ALL_LANE, name: "", color: "" }];
    const picked = (key: string) => filter.projects.size === 0 || filter.projects.has(key);
    const rows: Lane[] = projects
      .filter((p) => picked(p.id))
      .map((p) => ({ key: p.id, name: p.name, color: p.color, isPublic: p.isPublic }));
    if (picked(NO_PROJECT) && (shown.some((r) => lanesOf(r).includes(NO_PROJECT)) || rows.length === 0)) {
      rows.push({ key: NO_PROJECT, name: "No project", color: "" });
    }
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter.grouped, filter.projects, projects, shown]);

  // Column contents ("<lane>|<status>" -> "<lane>~<report id>" keys), in manual order.
  const layout = useMemo(() => {
    const sorted = [...shown].sort((a, b) => (a.sortOrder < b.sortOrder ? -1 : a.sortOrder > b.sortOrder ? 1 : 0));
    const out: Record<string, string[]> = {};
    for (const lane of lanes) for (const s of REPORT_STATUSES) out[`${lane.key}|${s}`] = [];
    for (const r of sorted) for (const lane of lanesOf(r)) out[`${lane}|${r.status}`]?.push(itemKey(lane, r.id));
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, lanes]);
  const byId = useMemo(() => new Map(ofType.map((r) => [r.id, r])), [ofType]);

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
  // Cards never match a card in another column, and column changes carry
  // hysteresis (see pickColumn), so nothing ping-pongs across a boundary.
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

  const handleDragStart = ({ active }: DragStartEvent) => {
    window.clearTimeout(clearTimerRef.current);
    window.clearTimeout(dropGuardTimerRef.current);
    justDroppedRef.current = false;
    stopSettling();
    setSettling(false);
    lastColumnRef.current = columnOf(String(active.id), layout);
    setActiveId(String(active.id));
    setPreview(layout);
    document.body.style.cursor = "grabbing";
    haptic("light");
  };

  const handleDragOver = ({ active, over }: DragOverEvent) => {
    const l = previewRef.current;
    if (!over || !l || justMovedRef.current) return;
    const id = String(active.id);
    const from = columnOf(id, l);
    const to = columnOf(String(over.id), l);
    // A card moves between stages of its own row only: dragging never changes its projects.
    if (!from || !to || from === to || laneOfColumn(from) !== laneOfColumn(to)) return;
    const target = (l[to] ?? []).filter((x) => x !== id);
    let index = target.length;
    const overId = String(over.id);
    if (!overId.startsWith(COLUMN_PREFIX)) {
      const overIndex = target.indexOf(overId);
      const r = active.rect.current.translated;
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

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const l = previewRef.current;
    const id = String(active.id);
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

  const handleDragCancel = ({ active }: DragCancelEvent) => {
    endDrag(columnOf(String(active.id), layout));
    setPreview(null);
  };

  const active = activeId ? byId.get(reportIdOf(activeId)) : undefined;
  const label = REPORT_TYPE_LABELS[type];
  const filtering = filter.mine || needsInfoOn || myTeamsOn || filter.projects.size > 0 || teamFilter.size > 0;
  const toggleIn = (set: Set<string>, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    haptic("light");
    return next;
  };
  const toggleProject = (key: string) => filter.save({ projects: toggleIn(filter.projects, key) });
  const toggleTeam = (key: string) => filter.save({ teams: toggleIn(teamFilter, key) });
  const cardProjects = (r: Report) => reportProjectIds(r).flatMap((id) => projectById.get(id) ?? []);

  const snapHaptic = useSnapHaptic<HTMLDivElement>();

  return (
    <TaskSheet>
      <StickyBlurHeader innerClassName="max-w-[1180px]">
        {header ?? (
        <div className="flex items-center justify-between gap-2 md:gap-3">
          <div className="min-w-0 flex items-center gap-1 md:gap-2.5">
            <AccountMenuButton onOpenMenu={onOpenMobileMenu} />
            <div className="min-w-0 flex items-baseline gap-2 md:gap-2.5">
              <h1 className="orbit-view-title max-md:truncate">{label.many}</h1>
              {ofType.length > 0 && (
                <span className="text-[15px] font-medium text-[var(--text-tertiary)] tabular-nums">{ofType.length}</span>
              )}
            </div>
          </div>
          <div className="shrink-0 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => openExternal(`${window.location.origin}/board`)}
              title="Open In the Works, the public board"
              aria-label="Open In the Works, the public board"
              className="w-8 h-8 max-md:w-10 max-md:h-10 inline-flex items-center justify-center rounded-full text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation"
            >
              <Globe className="w-4 h-4" strokeWidth={1.5} />
            </button>
            <Button
              variant="primary"
              size="sm"
              data-haptic
              className="max-md:h-9 max-md:px-3.5 max-md:rounded-full max-md:text-[14px] touch-manipulation"
              onClick={() => {
                haptic("light");
                onCreate();
              }}
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              New
            </Button>
          </div>
        </div>
        )}
        {(projects.length > 0 || ofType.length > 0) && (
          <div
            role="group"
            aria-label="Filter reports"
            // Phones: the strip runs edge to edge with a soft fade at the right, so it reads as scrollable.
            className="mt-2.5 max-md:mt-3 -mx-1 max-md:-mx-4 flex items-center gap-1.5 max-md:gap-2 overflow-x-auto overscroll-x-contain px-1 max-md:pl-4 max-md:pr-8 py-0.5 max-md:snap-x max-md:snap-proximity max-md:scroll-px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden max-md:[mask-image:linear-gradient(to_right,#000_calc(100%_-_28px),transparent)]"
          >
            <button
              type="button"
              aria-pressed={!filtering}
              data-haptic
              onClick={() => {
                haptic("light");
                filter.save({ projects: new Set(), teams: new Set(), mine: false, myTeams: false, needsInfo: false });
              }}
              title="Show every report"
              className={cn(chip, !filtering ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]" : chipOff)}
            >
              All <span className="tabular-nums opacity-60">{ofType.length}</span>
            </button>
            <button
              type="button"
              aria-pressed={filter.mine}
              data-haptic
              onClick={() => {
                haptic("light");
                filter.save({ mine: !filter.mine });
              }}
              className={cn(chip, filter.mine ? "bg-[var(--accent-soft)] text-[var(--accent-primary)]" : chipOff)}
            >
              Assigned to me
            </button>
            {myTeamIds.size > 0 && (
              <button
                type="button"
                aria-pressed={myTeamsOn}
                data-haptic
                onClick={() => {
                  haptic("light");
                  filter.save({ myTeams: !myTeamsOn });
                }}
                title="Only reports tagged with a team you're in"
                className={cn(chip, myTeamsOn ? "bg-[var(--accent-soft)] text-[var(--accent-primary)]" : chipOff)}
              >
                <Users className="w-3.5 h-3.5" strokeWidth={1.75} />
                My teams
              </button>
            )}
            {needsInfoCount > 0 && (
              <button
                type="button"
                aria-pressed={needsInfoOn}
                data-haptic
                onClick={() => {
                  haptic("light");
                  filter.save({ needsInfo: !needsInfoOn });
                }}
                title="Only reports waiting on more information from the reporter"
                className={cn(chip, !needsInfoOn && chipOff)}
                style={needsInfoOn ? NEEDS_INFO_STYLE : undefined}
              >
                <HelpCircle className="w-3.5 h-3.5" strokeWidth={1.75} />
                Needs info <span className="tabular-nums opacity-60">{needsInfoCount}</span>
              </button>
            )}
            {!lockedProjectId && (
            <button
              type="button"
              aria-pressed={filter.grouped}
              data-haptic
              onClick={() => {
                haptic("light");
                filter.save({ grouped: !filter.grouped });
              }}
              title="One row per project. A report in several projects shows in each of their rows."
              className={cn(chip, filter.grouped ? "bg-[var(--accent-soft)] text-[var(--accent-primary)]" : chipOff)}
            >
              <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
              Group by project
            </button>
            )}
            {!lockedProjectId && <span aria-hidden className="shrink-0 w-px h-4 bg-[var(--border-hairline)] mx-0.5" />}
            {!lockedProjectId && projects.map((p) => {
              const on = filter.projects.has(p.id);
              const count = projectCounts.get(p.id) ?? 0;
              if (!on && count === 0) return null;
              const color = cssColor(p.color);
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={on}
                  data-haptic
                  onClick={() => toggleProject(p.id)}
                  className={cn(chip, !on && chipOff)}
                  style={on ? { color, backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)` } : undefined}
                >
                  <span aria-hidden className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
                  {p.name}
                  {p.isPublic && <Globe className="w-3 h-3 opacity-60" strokeWidth={1.75} aria-label="Public" />}
                  <span className="tabular-nums opacity-60">{count}</span>
                </button>
              );
            })}
            {!lockedProjectId && (projectCounts.get(NO_PROJECT) ?? 0) > 0 && (
              <button
                type="button"
                aria-pressed={filter.projects.has(NO_PROJECT)}
                data-haptic
                onClick={() => toggleProject(NO_PROJECT)}
                className={cn(
                  chip,
                  filter.projects.has(NO_PROJECT)
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-strong)]"
                    : chipOff
                )}
              >
                No project <span className="tabular-nums opacity-60">{projectCounts.get(NO_PROJECT)}</span>
              </button>
            )}
            {teams.length > 0 && <span aria-hidden className="shrink-0 w-px h-4 bg-[var(--border-hairline)] mx-0.5" />}
            {teams.map((t) => {
              const on = teamFilter.has(t.id);
              const count = teamCounts.get(t.id) ?? 0;
              if (!on && count === 0) return null;
              const color = cssColor(t.color);
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  data-haptic
                  onClick={() => toggleTeam(t.id)}
                  title={`Team: ${t.name}`}
                  className={cn(chip, !on && chipOff)}
                  style={on ? { color, backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)` } : undefined}
                >
                  <Users className="w-3.5 h-3.5" strokeWidth={1.75} style={{ color }} />
                  {t.name}
                  <span className="tabular-nums opacity-60">{count}</span>
                </button>
              );
            })}
            {teams.length > 0 && (teamCounts.get(NO_TEAM) ?? 0) > 0 && (
              <button
                type="button"
                aria-pressed={teamFilter.has(NO_TEAM)}
                data-haptic
                onClick={() => toggleTeam(NO_TEAM)}
                title="Reports no team has picked up yet"
                className={cn(
                  chip,
                  teamFilter.has(NO_TEAM)
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-strong)]"
                    : chipOff
                )}
              >
                No team <span className="tabular-nums opacity-60">{teamCounts.get(NO_TEAM)}</span>
              </button>
            )}
          </div>
        )}
      </StickyBlurHeader>

      {error ? (
        <p className="py-14 text-center text-[14px] text-[var(--text-secondary)]">{error}</p>
      ) : loading && ofType.length === 0 ? (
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
                    <SectionHeader
                      title={lane.name}
                      count={laneCount}
                      dotColor={lane.color || undefined}
                      className="mb-2.5"
                    />
                  )}
                  {/* Phones: the columns slide edge to edge and snap to the page margin (not while a card is dragged). */}
                  <div
                    ref={snapHaptic}
                    className={cn(
                      "grid md:grid-cols-[repeat(3,minmax(232px,1fr))] md:overflow-x-auto gap-3 max-md:flex max-md:items-start max-md:overflow-x-auto max-md:overscroll-x-contain max-md:-mx-3 max-md:px-3 max-md:scroll-px-3 sm:max-md:-mx-6 sm:max-md:px-6 sm:max-md:scroll-px-6 max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden",
                      snapOff ? "max-md:snap-none" : "max-md:snap-x max-md:snap-mandatory"
                    )}
                  >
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
                                users={users}
                                selected={selectedId === report.id}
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
                                  ? filtering
                                    ? "Nothing new here."
                                    : `New ${label.one.toLowerCase()}s land here.`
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
            {filter.grouped && projects.length === 0 && (
              <p className="orbit-meta text-[var(--text-tertiary)] text-center">
                No projects yet. Add one from a report&apos;s project pill, or in Settings, Reports.
              </p>
            )}
          </div>
          {createPortal(
            <DragOverlay dropAnimation={DROP_ANIMATION} zIndex={60} className="pointer-events-none">
              {active ? (
                <div className="pointer-events-none">
                  <ReportCard
                    report={active}
                    projects={cardProjects(active)}
                    showProject={!filter.grouped && !lockedProjectId}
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
}
