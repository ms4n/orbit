import type { BulkUpdateTasksInput } from "@orbit/shared";
import { api } from "../../lib/api";
import { isWorkspaceAction, type AssistantAction, type TaskUndoFields } from "./api";

/** Task changes: everything but reports, teams and report projects. */
type TaskAction = Exclude<AssistantAction, { reportId: string } | { id: string }>;

/** One step back for one action, or null when the app can't undo it. */
function undoStep(a: TaskAction): (() => Promise<unknown>) | null {
  if (a.type === "bulk_updated") {
    // Tasks that had the same old values go back together in one bulk call.
    const groups = new Map<string, { patch: TaskUndoFields; ids: string[] }>();
    for (const { taskId, ...patch } of a.previous) {
      if (Object.keys(patch).length === 0) continue;
      const key = JSON.stringify(patch);
      const g = groups.get(key) ?? { patch, ids: [] };
      g.ids.push(taskId);
      groups.set(key, g);
    }
    if (groups.size === 0) return null;
    return () =>
      Promise.all(
        [...groups.values()].flatMap(({ patch, ids }) => {
          // The bulk endpoint can't set deadlines; those go one by one.
          const { deadline, ...rest } = patch;
          const calls: Promise<unknown>[] = [];
          if (Object.keys(rest).length) {
            calls.push(api.bulkUpdateTasks({ taskIds: ids, patch: rest as BulkUpdateTasksInput["patch"] }));
          }
          if (deadline !== undefined) calls.push(...ids.map((id) => api.updateTask(id, { deadline, force: true })));
          return calls;
        })
      );
  }
  const id = a.taskId;
  switch (a.type) {
    case "created":
      return id ? () => api.deleteTask(id) : null;
    case "completed":
      return id ? () => api.reopenTask(id) : null;
    case "deleted":
      return id ? () => api.restoreTask(id) : null;
    case "restored":
      return id ? () => api.deleteTask(id) : null;
    case "updated":
      return id && a.previous ? () => api.updateTask(id, { ...a.previous, force: true }) : null;
    case "reminder_set":
      return a.reminderId ? () => api.deleteReminder(a.reminderId!) : null;
    case "project_updated":
      return a.projectId && a.archived ? () => api.updateProject(a.projectId!, { archivedAt: null }) : null;
    default:
      return null;
  }
}

function label(a: TaskAction): string {
  switch (a.type) {
    case "created":
      return `Added "${a.title}"`;
    case "completed":
      return `Completed "${a.title}"`;
    case "deleted":
      return `Moved "${a.title}" to Trash`;
    case "restored":
      return `Restored "${a.title}"`;
    case "reminder_set":
      return `Reminder on "${a.title}"`;
    case "project_updated":
      return `Archived "${a.title}"`;
    case "bulk_updated":
      return a.title;
    default:
      return `Changed "${a.title}"`;
  }
}

/**
 * The Undo toast for what the assistant just did: every undoable task change
 * of the command, undone newest first. Report changes aren't undone here.
 */
export function assistantUndo(actions: AssistantAction[]): { label: string; undo: () => Promise<void> } | null {
  const steps = actions
    .filter((a): a is TaskAction => !isWorkspaceAction(a))
    .map((a) => ({ a, step: undoStep(a) }))
    .filter((x): x is { a: TaskAction; step: () => Promise<unknown> } => x.step !== null);
  if (steps.length === 0) return null;
  // A task created in this command and changed again only needs the create undone.
  const created = new Set(steps.flatMap(({ a }) => (a.type === "created" && a.taskId ? [a.taskId] : [])));
  const later = ({ a }: { a: TaskAction }) =>
    a.type !== "created" && a.type !== "bulk_updated" && !!a.taskId && created.has(a.taskId);
  // Its reminder still goes, so it can't fire for a task in Trash.
  const needed = steps.filter((s) => !later(s) || s.a.type === "reminder_set");
  const shown = steps.filter((s) => !later(s));
  return {
    label: shown.length === 1 ? label(shown[0]!.a) : `${shown.length} assistant changes`,
    undo: async () => {
      for (const { step } of [...needed].reverse()) await step();
    },
  };
}
