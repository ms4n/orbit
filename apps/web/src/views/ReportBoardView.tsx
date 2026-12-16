import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCorners,
  defaultDropAnimationSideEffects,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DropAnimation,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  REPORT_STATUSES,
  REPORT_STATUS_LABELS,
  REPORT_TYPE_LABELS,
  midpointOrder,
  type Report,
  type ReportProject,
  type ReportStatus,
  type ReportType,
  type ReportUser,
} from "@orbit/shared";
import { AccountMenuButton } from "../components/AccountMenuButton";
import { Badge, Button, SectionHeader, Segmented, StickyBlurHeader, TaskSheet, cn } from "../components/ui";
import { Globe, HelpCircle, Layers, ListChecks, Lock, Paperclip, Plus } from "../components/ui/Icon";
import { NEEDS_INFO_STYLE, ReportSignals } from "../components/ReportSignals";
import { cssColor } from "../lib/colors";
import { haptic } from "../lib/haptics";
import { perAccountKey } from "../lib/account";
import { openExternal } from "../lib/desktop";

interface ReportBoardViewProps {
  type: ReportType;
  reports: Report[];
  projects: ReportProject[];
  users: ReportUser[];
  /** The signed-in user's email (for "Assigned to me"). */
  me: string | undefined;
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  onOpen: (id: string) => void;
  onCreate: () => void;
  /** `project`: a project id, or null for none (when dragged to another project's row). */
  onMove: (id: string, patch: { status?: ReportStatus; sortOrder: string; project?: string | null }) => void;
  onOpenMobileMenu: () => void;
}

const EASE_OUT = "cubic-bezier(0.2, 0, 0, 1)";
const DROP_ANIMATION: DropAnimation = {
  duration: 200,
  easing: EASE_OUT,
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0" } } }),
};
const pointerThenCorners: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length > 0 ? hits : closestCorners(args);
};
const COLUMN_PREFIX = "column:";
/** Phones: a stage segment in the header, which a card can be dropped on. */
const SEGMENT_PREFIX = "segment:";
const NO_PROJECT = "none";
const ALL_LANE = "all";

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
  project,
  users,
  selected,
  lifted,
}: {
  report: Report;
  project: ReportProject | undefined;
  users: ReportUser[];
  selected?: boolean;
  lifted?: boolean;
}) {
  const list = checklist(report.body);
  const shots = (report.body.match(/!\[[^\]]*\]\(/g) ?? []).length;
  return (
    <div
      className={cn(
        "rounded-[var(--radius-row)] p-3 max-md:p-3.5 bg-[var(--bg-surface)] border space-y-2 select-none transition-[transform,border-color] duration-150 ease-[var(--ease-orbit)]",
        // A crisp press on a phone, like a native list cell.
        !lifted && "max-md:active:scale-[0.985] motion-reduce:active:scale-100",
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
          </span>
        )}
        {project?.isPublic && report.hiddenFromPublic && (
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

function SortableCard(props: {
  report: Report;
  project: ReportProject | undefined;
  users: ReportUser[];
  selected: boolean;
  onOpen: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.report.id,
    transition: { duration: 200, easing: EASE_OUT },
  });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => props.onOpen(props.report.id)}
      onKeyDown={(e) => {
        listeners?.onKeyDown?.(e);
        if (e.key === "Enter" && !e.defaultPrevented) props.onOpen(props.report.id);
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
        <ReportCard {...props} />
      </div>
    </div>
  );
}

function Column({
  container,
  status,
  ids,
  compact,
  hiddenOnPhone,
  children,
}: {
  /** `<lane>|<status>`: which project lane and stage this column is. */
  container: string;
  status: ReportStatus;
  ids: string[];
  /** Grouped rows are shorter. */
  compact?: boolean;
  /** Phones show one stage at a time (the segmented control picks it). */
  hiddenOnPhone?: boolean;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `${COLUMN_PREFIX}${container}` });
  return (
    <section
      ref={setNodeRef}
      aria-label={REPORT_STATUS_LABELS[status]}
      className={cn(
        // Concentric corners: the column's radius is the card's plus the 6px gap between them.
        "flex flex-col rounded-[calc(var(--radius-row)+6px)] p-1.5",
        compact ? "min-h-[88px]" : "min-h-[160px]",
        " bg-[var(--bg-canvas)]",
        hiddenOnPhone && "max-md:hidden",
        // No outline at rest (it would double the card's at the corners); an accent one while a card is over it.
        isOver && "outline outline-1 -outline-offset-1 outline-[var(--accent-primary)]"
      )}
    >
      {/* Phones: the stage segment above already names it and counts it. */}
      <header className="max-md:hidden flex items-center justify-between px-2 pt-0.5 pb-2">
        <span className="orbit-section-header text-[var(--text-secondary)]">{REPORT_STATUS_LABELS[status]}</span>
        <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{ids.length}</span>
      </header>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div className="flex-1 space-y-2">{children}</div>
      </SortableContext>
    </section>
  );
}

/** Phones: a stage segment that takes a dropped card, outlined like a column while one is over it. */
function StageDrop({ status, children }: { status: ReportStatus; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `${SEGMENT_PREFIX}${status}` });
  return (
    <div ref={setNodeRef} className={cn("flex-1 flex rounded-full", isOver && "outline outline-1 -outline-offset-1 outline-[var(--accent-primary)]")}>
      {children}
    </div>
  );
}

/** Which projects and owners a board is filtered to, remembered per board. */
function useBoardFilter(type: ReportType) {
  const key = perAccountKey(`orbit_report_filter:${type}`);
  const read = () => {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? "{}") as {
        projects?: string[];
        mine?: boolean;
        grouped?: boolean;
        needsInfo?: boolean;
      };
      return { projects: new Set(raw.projects ?? []), mine: !!raw.mine, grouped: !!raw.grouped, needsInfo: !!raw.needsInfo };
    } catch {
      return { projects: new Set<string>(), mine: false, grouped: false, needsInfo: false };
    }
  };
  const [state, setState] = useState(read);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setState(read()), [key]);
  const save = (patch: Partial<{ projects: Set<string>; mine: boolean; grouped: boolean; needsInfo: boolean }>) => {
    const next = { ...state, ...patch };
    setState(next);
    try {
      localStorage.setItem(
        key,
        JSON.stringify({ projects: [...next.projects], mine: next.mine, grouped: next.grouped, needsInfo: next.needsInfo })
      );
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
  users,
  me,
  loading,
  error,
  selectedId,
  onOpen,
  onCreate,
  onMove,
  onOpenMobileMenu,
}: ReportBoardViewProps) {
  const filter = useBoardFilter(type);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const ofType = useMemo(() => reports.filter((r) => r.type === type), [reports, type]);
  const needsInfoCount = useMemo(() => ofType.filter((r) => r.needsInfo).length, [ofType]);
  // A remembered filter with nothing left to match quietly lets go, so the board never looks empty for no reason.
  const needsInfoOn = filter.needsInfo && needsInfoCount > 0;
  const shown = useMemo(
    () =>
      ofType.filter((r) => {
        if (filter.mine && !(me && r.owners.includes(me))) return false;
        if (needsInfoOn && !r.needsInfo) return false;
        if (filter.projects.size === 0) return true;
        const key = r.projectId && projectById.has(r.projectId) ? r.projectId : NO_PROJECT;
        return filter.projects.has(key);
      }),
    [ofType, filter.mine, filter.projects, me, projectById, needsInfoOn]
  );
  const projectCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of ofType) {
      const key = r.projectId && projectById.has(r.projectId) ? r.projectId : NO_PROJECT;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [ofType, projectById]);

  const laneOf = (r: Report) =>
    !filter.grouped ? ALL_LANE : r.projectId && projectById.has(r.projectId) ? r.projectId : NO_PROJECT;

  // Rows of the board: one per project when grouped (in project order), else one.
  const lanes = useMemo((): Lane[] => {
    if (!filter.grouped) return [{ key: ALL_LANE, name: "", color: "" }];
    const picked = (key: string) => filter.projects.size === 0 || filter.projects.has(key);
    const rows: Lane[] = projects
      .filter((p) => picked(p.id))
      .map((p) => ({ key: p.id, name: p.name, color: p.color, isPublic: p.isPublic }));
    if (picked(NO_PROJECT) && (shown.some((r) => laneOf(r) === NO_PROJECT) || rows.length === 0)) {
      rows.push({ key: NO_PROJECT, name: "No project", color: "" });
    }
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter.grouped, filter.projects, projects, shown]);

  // Column contents ("<lane>|<status>" -> ids), in manual order.
  const layout = useMemo(() => {
    const sorted = [...shown].sort((a, b) => (a.sortOrder < b.sortOrder ? -1 : a.sortOrder > b.sortOrder ? 1 : 0));
    const out: Record<string, string[]> = {};
    for (const lane of lanes) for (const s of REPORT_STATUSES) out[`${lane.key}|${s}`] = [];
    for (const r of sorted) out[`${laneOf(r)}|${r.status}`]?.push(r.id);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, lanes]);
  const byId = useMemo(() => new Map(ofType.map((r) => [r.id, r])), [ofType]);

  // ---- Drag and drop: the same feel as task lists --------------------------
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Phones: press and hold a card, so swiping still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  /** Phones: the one stage on screen. */
  const [stage, setStage] = useState<ReportStatus>("new");
  const [preview, setPreview] = useState<Record<string, string[]> | null>(null);
  const previewRef = useRef(preview);
  previewRef.current = preview;
  const justMovedRef = useRef(false);
  const justDroppedRef = useRef(false);
  const clearTimerRef = useRef<number | undefined>(undefined);
  const layoutKey = Object.entries(layout)
    .map(([k, ids]) => `${k}:${ids.join(",")}`)
    .join(";");
  useEffect(() => {
    if (!activeId) setPreview(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);
  useEffect(() => () => window.clearTimeout(clearTimerRef.current), []);
  const columns = preview ?? layout;

  const columnOf = (id: string, l: Record<string, string[]>): string | undefined => {
    if (id.startsWith(COLUMN_PREFIX)) return id.slice(COLUMN_PREFIX.length);
    return Object.keys(l).find((k) => l[k]!.includes(id));
  };

  const handleDragStart = ({ active }: DragStartEvent) => {
    window.clearTimeout(clearTimerRef.current);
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
    const overKey = String(over.id);
    // A stage segment: the same lane, that stage.
    const to = overKey.startsWith(SEGMENT_PREFIX)
      ? from && `${from.split("|")[0]}|${overKey.slice(SEGMENT_PREFIX.length)}`
      : columnOf(overKey, l);
    if (!from || !to || from === to) return;
    const target = (l[to] ?? []).filter((x) => x !== id);
    let index = target.length;
    const overId = String(over.id);
    if (!overId.startsWith(COLUMN_PREFIX) && !overId.startsWith(SEGMENT_PREFIX)) {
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

  const endDrag = () => {
    setActiveId(null);
    document.body.style.removeProperty("cursor");
    justDroppedRef.current = true;
    window.setTimeout(() => (justDroppedRef.current = false), 0);
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    endDrag();
    const l = previewRef.current;
    const id = String(active.id);
    const column = l ? columnOf(id, l) : undefined;
    if (!over || !l || !column) {
      setPreview(null);
      return;
    }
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
    const sortOrder = midpointOrder(byId.get(ids[i - 1] ?? "")?.sortOrder ?? null, byId.get(ids[i + 1] ?? "")?.sortOrder ?? null);
    haptic(fromColumn !== column ? "medium" : "light");
    const [toLane, toStatus] = column.split("|") as [string, ReportStatus];
    // Dropped on a stage segment: follow the card there.
    if (overId.startsWith(SEGMENT_PREFIX)) setStage(toStatus);
    const [fromLane, fromStatus] = (fromColumn ?? "|").split("|");
    onMove(id, {
      sortOrder,
      ...(toStatus !== fromStatus ? { status: toStatus } : {}),
      ...(filter.grouped && toLane !== fromLane ? { project: toLane === NO_PROJECT ? null : toLane } : {}),
    });
  };

  const handleDragCancel = () => {
    endDrag();
    setPreview(null);
  };

  const active = activeId ? byId.get(activeId) : undefined;
  const label = REPORT_TYPE_LABELS[type];
  const filtering = filter.mine || needsInfoOn || filter.projects.size > 0;
  const toggleProject = (key: string) => {
    const next = new Set(filter.projects);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    haptic("light");
    filter.save({ projects: next });
  };

  const stageCount = (status: ReportStatus) => lanes.reduce((n, lane) => n + (columns[`${lane.key}|${status}`]?.length ?? 0), 0);

  return (
    <TaskSheet>
      <DndContext
        sensors={sensors}
        collisionDetection={pointerThenCorners}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
      <StickyBlurHeader innerClassName="max-w-[1180px]">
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
                filter.save({ projects: new Set(), mine: false, needsInfo: false });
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
            <button
              type="button"
              aria-pressed={filter.grouped}
              data-haptic
              onClick={() => {
                haptic("light");
                filter.save({ grouped: !filter.grouped });
              }}
              title="One row per project. Drag a card to another row to move it to that project."
              className={cn(chip, filter.grouped ? "bg-[var(--accent-soft)] text-[var(--accent-primary)]" : chipOff)}
            >
              <Layers className="w-3.5 h-3.5" strokeWidth={1.75} />
              Group by project
            </button>
            <span aria-hidden className="shrink-0 w-px h-4 bg-[var(--border-hairline)] mx-0.5" />
            {projects.map((p) => {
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
            {(projectCounts.get(NO_PROJECT) ?? 0) > 0 && (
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
          </div>
        )}
        {/* Phones: one stage at a time, instead of columns side by side. Drop a card on a stage to move it there. */}
        <div className="md:hidden mt-2.5">
          <Segmented
            label="Stage"
            value={stage}
            onChange={setStage}
            options={REPORT_STATUSES.map((st) => ({ value: st, label: REPORT_STATUS_LABELS[st], count: stageCount(st) }))}
            wrap={(st, segment) => <StageDrop status={st}>{segment}</StageDrop>}
          />
        </div>
      </StickyBlurHeader>

      {error ? (
        <p className="py-14 text-center text-[14px] text-[var(--text-secondary)]">{error}</p>
      ) : loading && ofType.length === 0 ? (
        <p className="py-14 text-center orbit-meta text-[var(--text-tertiary)]">Loading…</p>
      ) : (
        <>
          <div
            onClickCapture={(e) => {
              if (justDroppedRef.current) {
                e.stopPropagation();
                e.preventDefault();
              }
            }}
            className={cn("max-w-[1180px] mx-auto px-3 sm:px-6 pb-16", filter.grouped && "space-y-6")}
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
                  {/* Phones: only the stage picked in the header shows, full width. */}
                  <div className="grid md:grid-cols-[repeat(3,minmax(232px,1fr))] md:overflow-x-auto gap-3">
                    {REPORT_STATUSES.map((status) => {
                      const container = `${lane.key}|${status}`;
                      const ids = columns[container] ?? [];
                      return (
                        <Column
                          key={container}
                          container={container}
                          status={status}
                          ids={ids}
                          compact={filter.grouped}
                          hiddenOnPhone={status !== stage}
                        >
                          {ids.map((id) => {
                            const report = byId.get(id);
                            if (!report) return null;
                            return (
                              <SortableCard
                                key={id}
                                report={report}
                                project={!filter.grouped && report.projectId ? projectById.get(report.projectId) : undefined}
                                users={users}
                                selected={selectedId === id}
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
            <DragOverlay dropAnimation={DROP_ANIMATION} zIndex={60}>
              {active ? (
                <div>
                  <ReportCard
                    report={active}
                    project={active.projectId ? projectById.get(active.projectId) : undefined}
                    users={users}
                    lifted
                  />
                </div>
              ) : null}
            </DragOverlay>,
            document.body
          )}
        </>
      )}
      </DndContext>
    </TaskSheet>
  );
}
