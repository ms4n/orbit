import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Calendar,
  ChevronRight,
  Clock,
  ExternalLink,
  Flag,
  GitBranch,
  GripVertical,
  Repeat,
} from "./ui/Icon";
import {
  formatDuration,
  formatFriendlyDate,
  formatRecurrenceLabel,
  isOverdue,
  isWithinNext48Hours,
  parseLinearUrl,
  type Category,
  type Project,
  type Task,
} from "@orbit/shared";
import { cssColor } from "../lib/colors";
import { Badge, Checkbox, ProjectDot, cn } from "./ui";
import { PANEL_TRANSITION } from "../lib/motion";

interface TaskRowProps {
  task: Task;
  project?: Project;
  /** Shown as a small tag, unless the view already groups by category. */
  category?: Category;
  /** Open subtasks of this task, shown in the expandable accordion. */
  subtasks?: Task[];
  todayIso: string;
  /** A scheduled date the view already implies (e.g. today in Today); not repeated on the row. */
  hideScheduledDate?: string;
  focused: boolean;
  selected: boolean;
  multiSelected?: boolean;
  dragHandleProps?: Record<string, unknown>;
  onFocus: () => void;
  onSelect: (shiftKey: boolean) => void;
  onComplete: (id: string) => void;
  /** Opens a task (used for subtasks) in the inspector. */
  onOpenTask?: (id: string) => void;
}

export function TaskRow({
  task,
  project,
  category,
  subtasks = [],
  todayIso,
  hideScheduledDate,
  focused,
  selected,
  multiSelected = false,
  dragHandleProps,
  onFocus,
  onSelect,
  onComplete,
  onOpenTask,
}: TaskRowProps) {
  const [completing, setCompleting] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const subtaskCount = subtasks.length;
  const rowRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);

  // Keep keyboard-focused row smoothly inside viewport without animating focus itself
  useEffect(() => {
    if (focused) {
      rowRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [focused]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleToggleComplete = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (completing) {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      setCompleting(false);
      return;
    }
    // Complete straight away: the row folds out, the task lands under
    // "Show completed", and the toast offers Undo.
    setCompleting(true);
    onComplete(task.id);
  };

  const deadlineUrgent =
    isOverdue(task.deadline, todayIso) || isWithinNext48Hours(task.deadline, todayIso);
  const scheduleOverdue = isOverdue(task.scheduledDate, todayIso);
  const linearChip = parseLinearUrl(task.externalUrl);
  const recurrenceLabel = formatRecurrenceLabel(task.recurrenceRule);

  return (
    <div>
    <div
      ref={rowRef}
      role="button"
      tabIndex={0}
      onClick={(e) => {
        onFocus();
        onSelect(e.shiftKey);
      }}
      style={{
        backgroundColor: multiSelected || focused || selected ? "var(--bg-active)" : undefined,
        outline: multiSelected ? "1px solid var(--accent-primary)" : undefined,
      }}
      className={cn(
        "group flex items-center gap-2.5 max-md:gap-3 px-2.5 max-md:px-2 rounded-[var(--radius-row)] cursor-pointer select-none",
        "min-h-[52px] md:min-h-[44px] max-md:py-2 hover:bg-[var(--bg-hover)] max-md:active:bg-[var(--bg-active)]",
        completing ? "opacity-50" : "opacity-100"
      )}
    >
      {dragHandleProps && (
        <span
          {...dragHandleProps}
          onClick={(e) => e.stopPropagation()}
          className="hidden md:inline-flex w-3.5 opacity-0 group-hover:opacity-45 hover:!opacity-100 text-[var(--text-tertiary)] cursor-grab"
        >
          <GripVertical className="w-3.5 h-3.5" strokeWidth={1.5} />
        </span>
      )}

      <Checkbox
        checked={completing}
        priority={task.priority}
        aria-label={completing ? "Undo completion" : `Complete ${task.title}`}
        onClick={handleToggleComplete}
      />

      <div className="flex-1 min-w-0 flex items-center gap-2">
        <span
          className={cn(
            "orbit-task-title line-clamp-2",
            completing ? "line-through text-[var(--text-tertiary)]" : "text-[var(--text-primary)]"
          )}
        >
          {task.title}
        </span>

        {task.status === "waiting" && <Badge tone="waiting">Waiting</Badge>}

        {linearChip && (
          <a
            href={linearChip.url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="shrink-0 hover:opacity-80"
          >
            <Badge tone="neutral" pill={false}>
              <ExternalLink className="w-2.5 h-2.5" strokeWidth={1.75} />
              {linearChip.key}
            </Badge>
          </a>
        )}

        {subtaskCount > 0 && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={`${expanded ? "Hide" : "Show"} ${subtaskCount} subtask${subtaskCount === 1 ? "" : "s"}`}
            title={expanded ? "Hide subtasks" : "Show subtasks"}
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((v) => !v);
            }}
            onKeyDown={(e) => e.stopPropagation()}
            style={{ backgroundColor: expanded ? "var(--bg-hover)" : undefined }}
            className="shrink-0 inline-flex items-center gap-0.5 h-5 px-1.5 -mx-0.5 rounded-[6px] text-[11px] text-[var(--text-tertiary)] tabular-nums hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)] cursor-pointer"
          >
            <GitBranch className="w-3 h-3" strokeWidth={1.5} />
            {subtaskCount}
            <motion.span
              className="inline-flex"
              animate={{ rotate: expanded ? 90 : 0 }}
              transition={PANEL_TRANSITION}
            >
              <ChevronRight className="w-3 h-3" strokeWidth={1.75} />
            </motion.span>
          </button>
        )}
      </div>

      {/* Quiet right metadata — low visual weight unless overdue or deadline <=48h */}
      <div className="shrink-0 flex items-center gap-2.5 orbit-meta text-[var(--text-tertiary)]">
        {recurrenceLabel && (
          <span className="hidden sm:inline-flex" title={`Repeats: ${recurrenceLabel}`}>
            <Repeat className="w-3 h-3" strokeWidth={1.5} />
          </span>
        )}

        {task.estimatedMinutes && (
          <span className="hidden sm:inline-flex items-center gap-1">
            <Clock className="w-3 h-3" strokeWidth={1.5} />
            {formatDuration(task.estimatedMinutes)}
          </span>
        )}

        {category && (
          <span
            className="hidden sm:inline-flex items-center h-[18px] px-1.5 rounded-full max-w-[110px] text-[11px] font-medium"
            style={{
              color: cssColor(category.color),
              backgroundColor: `color-mix(in srgb, ${cssColor(category.color)} 12%, transparent)`,
            }}
            title={`Category: ${category.name}`}
          >
            <span className="truncate">{category.name}</span>
          </span>
        )}

        {project && (
          <span className="hidden sm:inline-flex items-center gap-1.5 max-w-[110px] truncate text-[var(--text-secondary)]">
            <ProjectDot color={project.color} />
            <span className="truncate">{project.name}</span>
          </span>
        )}

        {task.deadline && deadlineUrgent && (
          <Badge tone="urgent" pill={false} title={`Hard deadline: ${task.deadline}`}>
            <Flag className="w-3 h-3" strokeWidth={1.5} />
            {formatFriendlyDate(task.deadline, todayIso)}
          </Badge>
        )}

        {task.scheduledDate && task.scheduledDate !== hideScheduledDate && (
          <span
            style={{ color: scheduleOverdue ? "var(--p1-urgent)" : "var(--text-secondary)" }}
            className="inline-flex items-center gap-1"
          >
            <Calendar className="w-3 h-3 opacity-65" strokeWidth={1.5} />
            {formatFriendlyDate(task.scheduledDate, todayIso)}
          </span>
        )}
      </div>
    </div>

    <AnimatePresence initial={false}>
      {expanded && subtaskCount > 0 && (
        <motion.div
          key="subtasks"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={PANEL_TRANSITION}
          className="overflow-hidden"
        >
          <ul
            className={cn(
              "ml-[19px] pl-3 py-1 mb-1 border-l border-[var(--border-hairline)] space-y-px",
              dragHandleProps && "md:ml-[43px]"
            )}
          >
            {subtasks.map((st) => (
              <SubtaskItem
                key={st.id}
                task={st}
                onComplete={onComplete}
                onOpen={onOpenTask}
              />
            ))}
          </ul>
        </motion.div>
      )}
    </AnimatePresence>
    </div>
  );
}

export function SubtaskItem({
  task,
  onComplete,
  onOpen,
}: {
  task: Task;
  onComplete: (id: string) => void;
  onOpen?: (id: string) => void;
}) {
  const [completing, setCompleting] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <li
      onClick={() => onOpen?.(task.id)}
      className={cn(
        "flex items-center gap-2.5 h-8 px-2 rounded-[8px] cursor-pointer hover:bg-[var(--bg-hover)]",
        completing ? "opacity-50" : "opacity-100"
      )}
    >
      <Checkbox
        checked={completing}
        priority={task.priority}
        aria-label={completing ? "Undo completion" : `Complete ${task.title}`}
        onClick={(e) => {
          e.stopPropagation();
          if (completing) {
            if (timerRef.current) window.clearTimeout(timerRef.current);
            setCompleting(false);
            return;
          }
          setCompleting(true);
          onComplete(task.id);
        }}
      />
      <span
        className={cn(
          "truncate text-[13px]",
          completing ? "line-through text-[var(--text-tertiary)]" : "text-[var(--text-secondary)]"
        )}
      >
        {task.title}
      </span>
    </li>
  );
}
