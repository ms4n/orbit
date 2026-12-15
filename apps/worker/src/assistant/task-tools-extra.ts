import {
  bulkUpdateTasksSchema,
  createLabelSchema,
  formatRecurrenceLabel,
  isoDateSchema,
  recurrenceRuleSchema,
  type Category,
  type Project,
  type Task,
} from "@orbit/shared";
import type { AccountDb } from "../db/account-db";
import { ProjectService } from "../services/project-service";
import { HttpError, TaskService } from "../services/task-service";
import type { AssistantAction, TaskUndoFields, ToolExecutor, ToolResult, ToolSpec } from "./types";

/**
 * Task tools beyond the basics in tools.ts: reopen, restore, bulk changes,
 * reminders, projects and the activity log, plus the helpers create_task,
 * update_task and list_tasks use for subtasks, repeats, labels, sections and
 * the extra list views. Everything goes through the same services as the app
 * (TaskService, ProjectService) with source "assistant", bound to one account.
 */

/** Most tasks a list sends back to the model. */
const LIST_LIMIT = 30;
/** Most tasks one bulk change touches (the bulk API's own cap). */
export const BULK_LIMIT = 100;

export const LIST_VIEWS = ["today", "agenda", "overdue", "upcoming", "inbox", "waiting", "completed", "trash"] as const;
export type ListView = (typeof LIST_VIEWS)[number];

const BULK_SELECTIONS = ["overdue", "today", "inbox", "waiting"] as const;

/** JSON Schema for a repeat rule, in the app's own format (a RecurrenceRule). */
export const RECURRENCE_PARAM = {
  type: ["object", "null"],
  description:
    "Repeat rule, or null to stop repeating. weekly and monthly repeat from scheduledDate, so set that to the first occurrence",
  additionalProperties: false,
  required: ["freq"],
  properties: {
    freq: { type: "string", enum: ["daily", "weekly", "weekdays", "monthly"] },
    interval: { type: "integer", minimum: 1, maximum: 365, description: "Every N days/weeks/months, default 1" },
    mode: {
      type: "string",
      enum: ["scheduled", "after_completion"],
      description: "after_completion counts from the day it's done (\"2 weeks after i last did it\")",
    },
    endDate: { type: "string", description: "Last date it may repeat on, YYYY-MM-DD" },
  },
};

export const REMIND_AT_PARAM = {
  type: "string",
  description: "Reminder time in the user's local time, YYYY-MM-DDTHH:MM (for example 2026-12-16T17:00)",
};

export const SECTION_PARAM = {
  type: ["string", "null"],
  description: "Existing section of the task's project, or null for none",
};

export const EXTRA_TASK_TOOLS: ToolSpec[] = [
  {
    name: "reopen_task",
    description: "Mark a completed task as not done again.",
    parameters: {
      type: "object",
      required: ["taskId"],
      additionalProperties: false,
      properties: { taskId: { type: "string" } },
    },
  },
  {
    name: "restore_task",
    description: "Bring a task back from Trash (find trashed tasks with list_tasks view trash).",
    parameters: {
      type: "object",
      required: ["taskId"],
      additionalProperties: false,
      properties: { taskId: { type: "string" } },
    },
  },
  {
    name: "bulk_update_tasks",
    description: `Apply one change to many tasks at once, for example "move everything overdue to tomorrow". Pick tasks by taskIds or by selection (optionally within projectName). At most ${BULK_LIMIT} tasks; the app can undo it.`,
    parameters: {
      type: "object",
      required: ["set"],
      additionalProperties: false,
      properties: {
        taskIds: { type: "array", items: { type: "string" } },
        selection: {
          type: "string",
          enum: [...BULK_SELECTIONS],
          description: "overdue = open tasks scheduled or due before today",
        },
        projectName: { type: "string", description: "Only tasks in this project (with selection)" },
        set: {
          type: "object",
          additionalProperties: false,
          properties: {
            scheduledDate: { type: ["string", "null"], description: "YYYY-MM-DD, or null to unschedule" },
            priority: { type: "integer", enum: [1, 2, 3, 4] },
            status: { type: "string", enum: ["open", "waiting"] },
            projectName: { type: ["string", "null"], description: "Move to this project, or null for Inbox" },
            category: { type: ["string", "null"], description: "Existing category name, or null for none" },
          },
        },
      },
    },
  },
  {
    name: "set_reminder",
    description: "Add a reminder to an existing task at a local time, or clear its pending reminders.",
    parameters: {
      type: "object",
      required: ["taskId"],
      additionalProperties: false,
      properties: {
        taskId: { type: "string" },
        at: REMIND_AT_PARAM,
        clear: { type: "boolean", description: "true removes the task's reminders that haven't gone off" },
      },
    },
  },
  {
    name: "manage_project",
    description: "Rename or archive a project, or add a section to it. Only when the user asks.",
    parameters: {
      type: "object",
      required: ["project"],
      additionalProperties: false,
      properties: {
        project: { type: "string", description: "Existing project name" },
        rename: { type: "string" },
        archive: { type: "boolean", description: "true archives it (its tasks stay; the app can unarchive)" },
        addSection: { type: "string", description: "Name of a new section" },
      },
    },
  },
  {
    name: "get_activity",
    description:
      "Recent changes in the account (created, completed, moved to Trash, bulk changes), newest first, with who made them (source). Use for \"what did i just do\" or to undo an earlier assistant change.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        source: { type: "string", enum: ["assistant", "manual", "mcp", "api"] },
        limit: { type: "integer", minimum: 1, maximum: 30 },
      },
    },
  },
];

export const EXTRA_TASK_TOOL_NAMES = new Set(EXTRA_TASK_TOOLS.map((t) => t.name));

// ---- Helpers shared with tools.ts --------------------------------------------

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const fail = (message: string): ToolResult => ({ ok: false, output: { error: message } });

/** A task for the model: compactTask plus whatever is set of the newer fields. */
export function briefTask(t: Task, projects: Project[] = [], timezone?: string) {
  const repeats = formatRecurrenceLabel(t.recurrenceRule);
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    scheduledDate: t.scheduledDate,
    ...(t.scheduledTime ? { scheduledTime: t.scheduledTime } : {}),
    deadline: t.deadline,
    priority: t.priority,
    ...(t.projectId ? { project: projects.find((p) => p.id === t.projectId)?.name ?? t.projectId } : {}),
    ...(t.parentTaskId ? { parentTaskId: t.parentTaskId } : {}),
    ...(repeats ? { repeats } : {}),
    ...(t.labels?.length ? { labels: t.labels.map((l) => l.name) } : {}),
    ...(t.completedAt ? { completedOn: localDate(t.completedAt, timezone) } : {}),
  };
}

/**
 * The repeat rule as the app stores it (JSON text), from the model's object.
 * undefined: leave as is; null: stop repeating.
 */
export function recurrenceFromArg(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const parsed = recurrenceRuleSchema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, `recurrence: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
  }
  const { freq, interval, mode, endDate } = parsed.data;
  return JSON.stringify(endDate ? { freq, interval, mode, endDate } : { freq, interval, mode });
}

/** The account's local calendar date of a UTC timestamp. */
export function localDate(iso: string, timezone?: string): string {
  const fmt = (tz: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  try {
    return fmt(timezone || "UTC");
  } catch {
    return fmt("UTC");
  }
}

/**
 * "YYYY-MM-DDTHH:MM" in `timezone` as a UTC instant (DST-aware). A string that
 * already carries Z or an offset is taken as is. null for anything else.
 */
export function localTimeToUtc(local: string, timezone?: string): Date | null {
  const trimmed = local.trim();
  if (/(?:Z|[+-]\d{2}:\d{2})$/.test(trimmed)) {
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let tz = timezone || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = "UTC";
  }
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  // How far the zone's wall clock is ahead of UTC at instant `t`.
  const offset = (t: number) => {
    const parts = Object.fromEntries(fmt.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
    const asUtc = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
    return asUtc - t;
  };
  const first = wall - offset(wall);
  return new Date(wall - offset(first));
}

/** Old values of the undoable fields a patch changes. */
export function undoFieldsFor(before: Task, patch: Record<string, unknown>): TaskUndoFields | undefined {
  const prev: TaskUndoFields = {};
  const changed = (k: keyof TaskUndoFields) => patch[k] !== undefined && patch[k] !== before[k];
  if (changed("scheduledDate")) prev.scheduledDate = before.scheduledDate;
  if (changed("deadline")) prev.deadline = before.deadline;
  if (changed("priority")) prev.priority = before.priority;
  if (changed("status") && (before.status === "open" || before.status === "waiting")) prev.status = before.status;
  if (changed("projectId")) prev.projectId = before.projectId;
  if (changed("categoryId")) prev.categoryId = before.categoryId;
  return Object.keys(prev).length ? prev : undefined;
}

/** Adds text after a task's notes, with a blank line between. */
export function appendNotes(current: string | null, addition: string): string {
  const base = (current ?? "").replace(/\s+$/, "");
  const add = addition.trim();
  return base ? `${base}\n\n${add}` : add;
}

/**
 * Helpers bound to one account and command, used by tools.ts and by the
 * executor below.
 */
export function createTaskHelpers(db: AccountDb, ctx: { today: string; timezone?: string; projects: Project[] }) {
  const taskSvc = new TaskService(db);
  const projSvc = new ProjectService(db);

  const projectByName = (name: string): Project => {
    const n = name.trim().toLowerCase();
    const match =
      ctx.projects.find((p) => p.name.toLowerCase() === n) ??
      ctx.projects.find((p) => p.name.toLowerCase().includes(n) || n.includes(p.name.toLowerCase()));
    if (!match) throw new HttpError(400, `No project named "${name}".`);
    return match;
  };

  /** A section of `projectId` by name; null clears. */
  const sectionIdFor = async (name: unknown, projectId: string | null): Promise<string | null | undefined> => {
    if (name === undefined) return undefined;
    if (name === null) return null;
    const n = str(name);
    if (!n) return undefined;
    if (!projectId) throw new HttpError(400, "A section needs a project: set projectName too.");
    const sections = await projSvc.listSections(projectId);
    const match = sections.find((s) => s.name.toLowerCase() === n.toLowerCase());
    if (!match) {
      const names = sections.map((s) => `"${s.name}"`).join(", ");
      throw new HttpError(400, `No section "${n}" in that project.${names ? ` Its sections: ${names}.` : " It has no sections."}`);
    }
    return match.id;
  };

  /** Label ids for names, creating labels that don't exist yet (same as the app). */
  const labelIdsFor = async (names: unknown): Promise<string[]> => {
    if (!Array.isArray(names)) return [];
    const ids: string[] = [];
    for (const raw of names) {
      const parsed = createLabelSchema.safeParse({ name: String(raw) });
      if (!parsed.success) throw new HttpError(400, `Label "${String(raw)}": ${parsed.error.issues[0]?.message}`);
      ids.push((await projSvc.createLabel(parsed.data)).id);
    }
    return ids;
  };

  /** Adds a reminder; refuses a time that has already passed. */
  const addReminder = async (taskId: string, at: unknown) => {
    const when = typeof at === "string" ? localTimeToUtc(at, ctx.timezone) : null;
    if (!when) throw new HttpError(400, "Reminder time must be YYYY-MM-DDTHH:MM in the user's local time.");
    if (when.getTime() < Date.now() - 60_000) throw new HttpError(400, "That reminder time has already passed.");
    return projSvc.createReminder(taskId, when.toISOString());
  };

  /** Open (not done, not in Trash) tasks, up to 200. */
  const openTasks = () => taskSvc.listTasks({ today: ctx.today, limit: 200 });
  const isOverdue = (t: Task) =>
    (t.scheduledDate !== null && t.scheduledDate < ctx.today) || (t.deadline !== null && t.deadline < ctx.today);

  /** list_tasks: the app's views plus agenda, overdue, subtasks, saved views and completion dates. */
  const listTasks = async (args: Record<string, unknown>): Promise<unknown> => {
    const view = (str(args.view) ?? "today") as ListView;
    if (!(LIST_VIEWS as readonly string[]).includes(view)) throw new HttpError(400, `Unknown view "${view}".`);
    const brief = (list: Task[]) => list.slice(0, LIST_LIMIT).map((t) => briefTask(t, ctx.projects, ctx.timezone));

    const savedViewName = str(args.savedView);
    if (savedViewName) {
      const views = await projSvc.listSavedViews();
      const sv = views.find((v) => v.name.toLowerCase() === savedViewName.toLowerCase());
      if (!sv) {
        throw new HttpError(400, `No saved view "${savedViewName}". Saved views: ${views.map((v) => `"${v.name}"`).join(", ") || "none"}.`);
      }
      return brief(await projSvc.runSavedView(sv.id, ctx.today));
    }

    const parentTaskId = str(args.parentTaskId);
    if (parentTaskId) {
      const parent = await taskSvc.getTaskById(parentTaskId);
      if (!parent) throw new HttpError(404, "Task not found");
      const [open, done] = await Promise.all([
        openTasks(),
        taskSvc.listTasks({ view: "completed", today: ctx.today, limit: 200 }),
      ]);
      return brief([...open, ...done].filter((t) => t.parentTaskId === parentTaskId));
    }

    const projectName = str(args.projectName);
    if (projectName) {
      const project = projectByName(projectName);
      const list = await taskSvc.listTasks({
        projectId: project.id,
        view: view === "completed" ? "completed" : undefined,
        today: ctx.today,
        limit: 200,
      });
      return brief(list);
    }

    switch (view) {
      case "agenda": {
        const [open, waiting] = await Promise.all([openTasks(), taskSvc.listTasks({ view: "waiting", today: ctx.today, limit: 50 })]);
        const soon = addDaysIso(ctx.today, 2);
        const notWaiting = open.filter((t) => t.status !== "waiting");
        return {
          today: ctx.today,
          overdue: brief(notWaiting.filter(isOverdue)),
          scheduledToday: brief(notWaiting.filter((t) => t.scheduledDate === ctx.today)),
          dueSoon: brief(
            notWaiting.filter((t) => t.deadline !== null && t.deadline >= ctx.today && t.deadline <= soon && t.scheduledDate !== ctx.today)
          ),
          waiting: brief(waiting),
        };
      }
      case "overdue":
        return brief((await openTasks()).filter(isOverdue));
      case "upcoming": {
        const later = (await openTasks()).filter((t) => t.scheduledDate !== null && t.scheduledDate > ctx.today);
        return brief(later.sort((a, b) => a.scheduledDate!.localeCompare(b.scheduledDate!)));
      }
      case "completed": {
        const from = str(args.completedFrom);
        const to = str(args.completedTo);
        for (const d of [from, to]) if (d && !isoDateSchema.safeParse(d).success) throw new HttpError(400, "Dates must be YYYY-MM-DD.");
        const done = await taskSvc.listTasks({ view: "completed", today: ctx.today, limit: 200 });
        return brief(
          done.filter((t) => {
            if (!t.completedAt) return !from && !to;
            const day = localDate(t.completedAt, ctx.timezone);
            return (!from || day >= from) && (!to || day <= to);
          })
        );
      }
      default:
        return brief(await taskSvc.listTasks({ view, today: ctx.today, limit: LIST_LIMIT }));
    }
  };

  return { taskSvc, projSvc, projectByName, sectionIdFor, labelIdsFor, addReminder, listTasks, openTasks, isOverdue };
}

/** YYYY-MM-DD plus n days, in pure calendar math (no server timezone). */
function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Runs the tools in EXTRA_TASK_TOOLS. `actions` is the command's shared list,
 * so the app can show and undo what happened.
 */
export function createExtraTaskToolExecutor(
  db: AccountDb,
  ctx: { today: string; timezone?: string; projects: Project[]; categories: Category[]; actions: AssistantAction[] }
) {
  const h = createTaskHelpers(db, ctx);
  const { taskSvc, projSvc } = h;
  const actions = ctx.actions;

  const execute: ToolExecutor = async ({ name, args }) => {
    try {
      switch (name) {
        case "reopen_task": {
          const taskId = str(args.taskId);
          if (!taskId) return fail("taskId is required");
          const task = await taskSvc.reopenTask(taskId, "assistant");
          actions.push({ type: "reopened", taskId, title: task.title, scheduledDate: task.scheduledDate });
          return { ok: true, output: briefTask(task, ctx.projects, ctx.timezone) };
        }
        case "restore_task": {
          const taskId = str(args.taskId);
          if (!taskId) return fail("taskId is required");
          const task = await taskSvc.restoreTask(taskId, "assistant");
          actions.push({ type: "restored", taskId, title: task.title, scheduledDate: task.scheduledDate });
          return { ok: true, output: briefTask(task, ctx.projects, ctx.timezone) };
        }
        case "bulk_update_tasks": {
          const set = (args.set && typeof args.set === "object" ? args.set : {}) as Record<string, unknown>;
          const patch: Record<string, unknown> = {};
          if (set.scheduledDate !== undefined) patch.scheduledDate = set.scheduledDate;
          if (set.priority !== undefined) patch.priority = set.priority;
          if (set.status !== undefined) {
            if (set.status !== "open" && set.status !== "waiting") return fail("status must be open or waiting");
            patch.status = set.status;
          }
          if (set.projectName !== undefined) patch.projectId = set.projectName === null ? null : h.projectByName(String(set.projectName)).id;
          if (set.category !== undefined) {
            if (set.category === null) patch.categoryId = null;
            else {
              const n = String(set.category).trim().toLowerCase();
              const cat = ctx.categories.find((c) => c.name.toLowerCase() === n);
              if (!cat) return fail(`No category named "${String(set.category)}".`);
              patch.categoryId = cat.id;
            }
          }
          if (Object.keys(patch).length === 0) return fail("Nothing to change: give set.scheduledDate, priority, status, projectName or category");

          // Which tasks: given ids, or a selection the server works out.
          let targets: Task[];
          const ids = Array.isArray(args.taskIds) ? [...new Set(args.taskIds.map(String))] : [];
          const selection = str(args.selection);
          if (ids.length > 0) {
            const found = await Promise.all(ids.map((id) => taskSvc.getTaskById(id)));
            targets = found.filter((t): t is Task => t !== null);
          } else if (selection) {
            if (!(BULK_SELECTIONS as readonly string[]).includes(selection)) return fail(`Unknown selection "${selection}"`);
            const open = await h.openTasks();
            targets = open.filter((t) =>
              selection === "overdue"
                ? h.isOverdue(t)
                : selection === "today"
                  ? t.scheduledDate === ctx.today
                  : selection === "inbox"
                    ? t.projectId === null && t.scheduledDate === null
                    : t.status === "waiting"
            );
          } else {
            return fail("Give taskIds or a selection");
          }
          const projectName = str(args.projectName);
          if (projectName) {
            const pid = h.projectByName(projectName).id;
            targets = targets.filter((t) => t.projectId === pid);
          }
          if (targets.length === 0) return { ok: true, output: { count: 0, note: "No tasks matched; nothing changed." } };
          const skipped = Math.max(0, targets.length - BULK_LIMIT);
          targets = targets.slice(0, BULK_LIMIT);

          const parsed = bulkUpdateTasksSchema.safeParse({ taskIds: targets.map((t) => t.id), patch });
          if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
          const count = await taskSvc.bulkUpdateTasks(parsed.data, "assistant");
          const previous = targets.map((t) => ({ taskId: t.id, ...(undoFieldsFor(t, patch) ?? {}) }));
          actions.push({
            type: "bulk_updated",
            title: `Changed ${count} task${count === 1 ? "" : "s"}`,
            count,
            previous,
          });
          return {
            ok: true,
            output: {
              count,
              tasks: targets.slice(0, 10).map((t) => t.title),
              ...(skipped ? { note: `Only the first ${BULK_LIMIT} were changed; ${skipped} more matched.` } : {}),
            },
          };
        }
        case "set_reminder": {
          const taskId = str(args.taskId);
          if (!taskId) return fail("taskId is required");
          const task = await taskSvc.getTaskById(taskId);
          if (!task) return fail("Task not found");
          if (args.clear === true) {
            const pending = await projSvc.listPendingReminders(taskId);
            for (const r of pending) await projSvc.deleteReminder(r.id);
            if (pending.length) actions.push({ type: "reminder_removed", taskId, title: task.title });
            return { ok: true, output: { removed: pending.length } };
          }
          if (args.at === undefined) return fail("Give at, or clear: true");
          const reminder = await h.addReminder(taskId, args.at);
          actions.push({ type: "reminder_set", taskId, title: task.title, reminderId: reminder.id });
          return { ok: true, output: { taskId, remindAt: reminder.remindAt } };
        }
        case "manage_project": {
          const ref = str(args.project);
          if (!ref) return fail("project is required");
          const project = h.projectByName(ref);
          const rename = str(args.rename);
          const archive = args.archive === true;
          const addSection = str(args.addSection);
          if (!rename && !archive && !addSection) return fail("Nothing to change");
          const out: Record<string, unknown> = { project: project.name };
          if (rename || archive) {
            const updated = await projSvc.updateProject(project.id, {
              ...(rename ? { name: rename.slice(0, 80) } : {}),
              ...(archive ? { archivedAt: new Date().toISOString() } : {}),
            });
            Object.assign(project, updated);
            if (archive) ctx.projects.splice(ctx.projects.indexOf(project), 1);
            out.project = updated.name;
            out.archived = archive;
          }
          if (addSection) {
            const section = await projSvc.createSection({ projectId: project.id, name: addSection.slice(0, 80) });
            out.section = section.name;
          }
          actions.push({ type: "project_updated", title: project.name, projectId: project.id, archived: archive || undefined });
          return { ok: true, output: out };
        }
        case "get_activity": {
          const source = str(args.source);
          const limit = Math.min(30, Math.max(1, Number(args.limit) || 15));
          const entries = await projSvc.listActivity(source ? 200 : limit);
          return {
            ok: true,
            output: entries
              .filter((e) => !source || e.source === source)
              .slice(0, limit)
              .map((e) => ({
                at: e.createdAt,
                day: localDate(e.createdAt, ctx.timezone),
                action: e.action,
                source: e.source,
                summary: e.summary,
                [e.entityType === "task" ? "taskId" : `${e.entityType}Id`]: e.entityId,
              })),
          };
        }
        default:
          return fail(`Unknown tool: ${name}`);
      }
    } catch (err) {
      return fail(err instanceof Error ? err.message : "Tool failed");
    }
  };

  return { execute };
}
