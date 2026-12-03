import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Bell, ChevronRight, ExternalLink, GitBranch, Plus, Trash2, X } from "./ui/Icon";
import {
  formatFriendlyDate,
  formatRecurrenceLabel,
  getLocalToday,
  parseLinearUrl,
  parseRecurrenceRule,
  type CreateTaskInput,
  type Label,
  type Project,
  type Reminder,
  type Section,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type UpdateTaskInput,
} from "@orbit/shared";
import { SubtaskItem } from "./TaskRow";
import { LabelChips } from "./LabelChips";
import { ProjectPicker } from "./ProjectPicker";
import { NotesEditor } from "./editor/NotesEditor";
import { PANEL_TRANSITION } from "../lib/motion";
import { Badge, Button, FieldLabel, FloatingPanel, Input, ProgressiveBlurBackdrop, ProjectDot, Select } from "./ui";

const DETAILS_OPEN_KEY = "orbit_details_open";

function useDetailsOpen() {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(DETAILS_OPEN_KEY) === "true";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(DETAILS_OPEN_KEY, String(open));
    } catch {
      /* storage unavailable */
    }
  }, [open]);
  return [open, setOpen] as const;
}

interface TaskInspectorProps {
  /** "panel" is the desktop side panel; "sheet" fills a phone BottomSheet, which supplies the surface. */
  variant?: "panel" | "sheet";
  task: Task | null;
  /** The parent, when the open task is a subtask (shown in the breadcrumb). */
  parentTask?: Task | null;
  subtasks: Task[];
  reminders: Reminder[];
  projects: Project[];
  sections: Section[];
  allLabels: Label[];
  onClose: () => void;
  onUpdate: (id: string, data: UpdateTaskInput) => void;
  onCreateLabel: (name: string) => Promise<Label>;
  onCreateSubtask: (input: CreateTaskInput) => void;
  onCompleteSubtask: (id: string) => void;
  /** Opens another task (a subtask, or the parent from the breadcrumb). */
  onOpenTask: (id: string) => void;
  onAddReminder: (taskId: string, remindAtIso: string) => void;
  onDeleteReminder: (id: string) => void;
  onDelete: (id: string) => void;
}

export function TaskInspector({
  variant = "panel",
  task,
  parentTask,
  subtasks,
  reminders,
  projects,
  sections,
  allLabels,
  onClose,
  onUpdate,
  onCreateLabel,
  onCreateSubtask,
  onCompleteSubtask,
  onOpenTask,
  onAddReminder,
  onDeleteReminder,
  onDelete,
}: TaskInspectorProps) {
  const [title, setTitle] = useState("");
  const [detailsOpen, setDetailsOpen] = useDetailsOpen();
  const [externalUrl, setExternalUrl] = useState("");
  const [newSubtask, setNewSubtask] = useState("");
  const [remindInput, setRemindInput] = useState("");

  useEffect(() => {
    if (task) {
      setTitle(task.title);
      setExternalUrl(task.externalUrl ?? "");
    }
  }, [task?.id]);

  if (!task) return null;

  const projectSections = sections.filter((s) => s.projectId === task.projectId);
  const linearChip = parseLinearUrl(task.externalUrl);
  const currentRule = parseRecurrenceRule(task.recurrenceRule);

  const project = projects.find((p) => p.id === task.projectId);
  const todayIso = getLocalToday();
  const summary = [
    task.scheduledDate && formatFriendlyDate(task.scheduledDate, todayIso),
    task.deadline && `Due ${formatFriendlyDate(task.deadline, todayIso)}`,
    task.status === "waiting" && "Waiting",
    task.priority <= 2 && `P${task.priority}`,
    task.recurrenceRule && formatRecurrenceLabel(task.recurrenceRule),
    reminders.length > 0 && `${reminders.length} reminder${reminders.length === 1 ? "" : "s"}`,
  ]
    .filter(Boolean)
    .join(" · ");


  const sheet = variant === "sheet";
  const Shell = sheet ? "div" : FloatingPanel;
  const actionSize = sheet ? "touch" : "icon";
  const actionIcon = sheet ? "w-5 h-5" : "w-4 h-4";

  return (
    <Shell
      aria-label={sheet ? undefined : "Task details"}
      className={
        sheet
          ? "flex-1 min-h-0 flex flex-col overflow-hidden"
          : "w-full h-full rounded-[12px] shrink-0"
      }
    >
      <div className={sheet ? "shrink-0 pl-5 pr-2.5 pb-1" : "progressive-blur-top px-4 py-3"}>{!sheet && <ProgressiveBlurBackdrop direction="top" />}<div className="relative z-20 flex items-center justify-between gap-2">
        {/* Breadcrumb: where this task lives */}
        <div className={`min-w-0 flex items-center gap-1.5 text-[var(--text-tertiary)] ${sheet ? "text-[13px]" : "text-[12px]"}`}>
          {project ? <ProjectDot color={project.color} /> : null}
          <span className="truncate">{project?.name ?? "Inbox"}</span>
          {parentTask && (
            <>
              <ChevronRight className="w-3 h-3 shrink-0 opacity-60" strokeWidth={1.75} />
              <button
                type="button"
                onClick={() => onOpenTask(parentTask.id)}
                className="truncate hover:text-[var(--text-primary)] cursor-pointer"
                title="Open parent task"
              >
                {parentTask.title}
              </button>
            </>
          )}
        </div>
        <div className="shrink-0 flex items-center gap-1">
          <Button
            variant="danger"
            size={actionSize}
            onClick={() => {
              onDelete(task.id);
              onClose();
            }}
            aria-label="Delete task"
          >
            <Trash2 className={actionIcon} strokeWidth={1.5} />
          </Button>
          <Button variant="ghost" size={actionSize} onClick={onClose} aria-label="Close details">
            <X className={actionIcon} strokeWidth={1.5} />
          </Button>
        </div>
      </div>
      </div>

      <div className={`flex-1 overflow-y-auto pb-6 space-y-4 ${sheet ? "px-5 overscroll-contain" : "px-4"}`}>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => {
            const trimmed = title.trim();
            if (trimmed && trimmed !== task.title) {
              onUpdate(task.id, { title: trimmed, version: task.version });
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          className="w-full bg-transparent text-[16px] max-md:!text-[19px] font-semibold tracking-[-0.015em] text-[var(--text-primary)] outline-none"
        />

        {/* Labels on the left, the project on the right */}
        <div className="-mt-2 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <LabelChips
              labels={task.labels}
              allLabels={allLabels}
              onChange={(labelIds) => onUpdate(task.id, { labelIds, version: task.version })}
              onCreateLabel={onCreateLabel}
            />
          </div>
          <ProjectPicker
            projectId={task.projectId}
            projects={projects}
            onChange={(projectId) =>
              onUpdate(task.id, { projectId, sectionId: null, version: task.version })
            }
          />
        </div>

        {/* 1-Level Subtasks — kept at the top for a quick read */}
        {!task.parentTaskId && (
          <div className="space-y-1">
            <div className="orbit-section-header text-[var(--text-tertiary)] flex items-center gap-1.5">
              <GitBranch className="w-3 h-3" strokeWidth={1.5} />
              Subtasks
              {subtasks.length > 0 && <span className="tabular-nums">{subtasks.length}</span>}
            </div>
            {subtasks.length > 0 && (
              <ul className="-mx-2 space-y-px">
                {subtasks.map((st) => (
                  <SubtaskItem
                    key={st.id}
                    task={st}
                    onComplete={onCompleteSubtask}
                    onOpen={onOpenTask}
                  />
                ))}
              </ul>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newSubtask.trim()) return;
                onCreateSubtask({
                  title: newSubtask.trim(),
                  status: "open",
                  priority: 3,
                  projectId: task.projectId,
                  parentTaskId: task.id,
                });
                setNewSubtask("");
              }}
              className="flex items-center gap-2.5 h-8 -mx-2 px-2 rounded-[8px] focus-within:bg-[var(--bg-hover)]"
            >
              <Plus className="w-[18px] h-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} />
              <input
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                placeholder="Add subtask"
                aria-label="Add subtask"
                className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
              />
            </form>
          </div>
        )}

        {/* Notes: Apple Notes-style rich text, stored as markdown */}
        <NotesEditor
          key={task.id}
          value={task.description ?? ""}
          // No version check: the notes text is last-write-wins, so typing never conflicts.
          onChange={(md) => onUpdate(task.id, { description: md || null })}
        />

        {/* Details: dates, status, project and the rest, folded away by default */}
        <div className="border-t border-[var(--border-hairline)] pt-1">
          <button
            type="button"
            onClick={() => setDetailsOpen((v) => !v)}
            aria-expanded={detailsOpen}
            className="w-full flex items-center gap-1.5 h-8 -mx-1 px-1 rounded-[7px] text-left hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <motion.span
              className="inline-flex text-[var(--text-tertiary)]"
              initial={false}
              animate={{ rotate: detailsOpen ? 90 : 0 }}
              transition={PANEL_TRANSITION}
            >
              <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </motion.span>
            <span className="orbit-section-header text-[var(--text-secondary)]">Details</span>
            {!detailsOpen && summary && (
              <span className="ml-1 min-w-0 truncate text-[12px] text-[var(--text-tertiary)]">{summary}</span>
            )}
          </button>
          <AnimatePresence initial={false}>
            {detailsOpen && (
              <motion.div
                key="details"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={PANEL_TRANSITION}
                className="overflow-hidden"
              >
                <div className="space-y-4 pt-2 pb-1">
        {/* Linear / External Reference Link */}
        <FieldLabel label="External / Linear URL">
          <div className="flex items-center gap-1.5">
            <Input
              type="url"
              value={externalUrl}
              onChange={(e) => setExternalUrl(e.target.value)}
              onBlur={() => {
                const next = externalUrl.trim() || null;
                if (next !== task.externalUrl) {
                  onUpdate(task.id, { externalUrl: next, version: task.version });
                }
              }}
              placeholder="https://linear.app/team/issue/ENG-142"
            />
            {linearChip && (
              <a href={linearChip.url} target="_blank" rel="noreferrer" className="shrink-0">
                <Badge tone="accent" pill={false}>
                  <ExternalLink className="w-3 h-3" /> {linearChip.key}
                </Badge>
              </a>
            )}
          </div>
        </FieldLabel>

        {/* Core Metadata Grid */}
        <div className="grid grid-cols-2 gap-3">
          <FieldLabel label="Scheduled">
            <Input
              type="date"
              value={task.scheduledDate ?? ""}
              onChange={(e) =>
                onUpdate(task.id, { scheduledDate: e.target.value || null, version: task.version })
              }
            />
          </FieldLabel>

          <FieldLabel label="Hard Deadline">
            <Input
              type="date"
              value={task.deadline ?? ""}
              onChange={(e) =>
                onUpdate(task.id, { deadline: e.target.value || null, version: task.version })
              }
            />
          </FieldLabel>

          <FieldLabel label="Status">
            <Select
              value={task.status}
              onChange={(e) =>
                onUpdate(task.id, { status: e.target.value as TaskStatus, version: task.version })
              }
            >
              <option value="open">Open</option>
              <option value="waiting">Waiting</option>
              <option value="completed">Completed</option>
            </Select>
          </FieldLabel>

          <FieldLabel label="Priority">
            <Select
              value={task.priority}
              onChange={(e) =>
                onUpdate(task.id, {
                  priority: Number(e.target.value) as TaskPriority,
                  version: task.version,
                })
              }
            >
              <option value={1}>P1 — Urgent</option>
              <option value={2}>P2 — High</option>
              <option value={3}>P3 — Normal</option>
              <option value={4}>P4 — Low</option>
            </Select>
          </FieldLabel>

          <FieldLabel label="Recurrence">
            <Select
              value={currentRule?.freq ?? ""}
              onChange={(e) => {
                const freq = e.target.value;
                const nextRule = freq
                  ? JSON.stringify({ freq, interval: 1, mode: "scheduled" })
                  : null;
                onUpdate(task.id, { recurrenceRule: nextRule, version: task.version });
              }}
            >
              <option value="">Does not repeat</option>
              <option value="daily">Daily</option>
              <option value="weekdays">Weekdays</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </Select>
          </FieldLabel>

          {projectSections.length > 0 && (
            <FieldLabel label="Section">
              <Select
                value={task.sectionId ?? ""}
                onChange={(e) =>
                  onUpdate(task.id, { sectionId: e.target.value || null, version: task.version })
                }
              >
                <option value="">No Section</option>
                {projectSections.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </Select>
            </FieldLabel>
          )}

          <FieldLabel label="Estimate (min)">
            <Input
              type="number"
              min={1}
              max={1440}
              value={task.estimatedMinutes ?? ""}
              onChange={(e) =>
                onUpdate(task.id, {
                  estimatedMinutes: e.target.value ? Number(e.target.value) : null,
                  version: task.version,
                })
              }
              placeholder="15"
            />
          </FieldLabel>
        </div>

        {/* Reminders */}
        <div className="pt-2 border-t border-[var(--border-hairline)] space-y-2">
          <div className="orbit-section-header text-[var(--text-tertiary)] flex items-center gap-1.5">
            <Bell className="w-3 h-3" strokeWidth={1.5} /> Reminders
          </div>
          {reminders.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between text-[12px] px-2 py-1 rounded-[6px] bg-[var(--bg-hover)] tabular-nums"
            >
              <span>{new Date(r.remindAt).toLocaleString()}</span>
              <Button size="icon" variant="danger" onClick={() => onDeleteReminder(r.id)}>
                <X className="w-3 h-3" />
              </Button>
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!remindInput) return;
              onAddReminder(task.id, new Date(remindInput).toISOString());
              setRemindInput("");
            }}
            className="flex gap-1.5"
          >
            <Input
              type="datetime-local"
              value={remindInput}
              onChange={(e) => setRemindInput(e.target.value)}
            />
            <Button type="submit" variant="subtle" size="sm">Set</Button>
          </form>
        </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </Shell>
  );
}
