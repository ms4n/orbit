import { createTaskPageSchema, createTaskSchema, updateTaskPageSchema, updateTaskSchema, type Category, type Project, type Task } from "@orbit/shared";
import type { AccountDb } from "../db/account-db";
import { CategoryService } from "../services/category-service";
import { ProjectService } from "../services/project-service";
import { HttpError, TaskService } from "../services/task-service";
import type { AssistantAction, ToolExecutor, ToolResult, ToolSpec } from "./types";
import {
  LIST_VIEWS,
  RECURRENCE_PARAM,
  REMIND_AT_PARAM,
  SECTION_PARAM,
  appendNotes,
  createTaskHelpers,
  recurrenceFromArg,
  undoFieldsFor,
} from "./task-tools-extra";

const DATE = { type: ["string", "null"], description: "YYYY-MM-DD, or null to clear" };
const PRIORITY = { type: "integer", enum: [1, 2, 3, 4], description: "1 urgent, 2 high, 3 normal (default), 4 low" };

export const ASSISTANT_TOOLS: ToolSpec[] = [
  {
    name: "create_task",
    description:
      "Create a task. Use for anything the user wants to remember or do: a todo, note, reminder or follow-up.",
    parameters: {
      type: "object",
      required: ["title"],
      additionalProperties: false,
      properties: {
        title: { type: "string", description: "Short title in the house style" },
        notes: { type: "string", description: "Extra detail in the house style, using bullets when there are several points" },
        scheduledDate: { ...DATE, description: "Day the user plans to do it (YYYY-MM-DD)" },
        deadline: { ...DATE, description: "Hard due date, only if the user says due / deadline / by (YYYY-MM-DD)" },
        priority: PRIORITY,
        status: { type: "string", enum: ["open", "waiting"], description: "waiting = blocked on someone else" },
        projectName: { type: "string", description: "Existing project name, if the user names one" },
        category: {
          type: "string",
          description:
            "Category for the task. Pick the best existing one; use a new name only when the user says where it goes (\"this goes to X\", \"put it under X\")",
        },
        estimatedMinutes: { type: "integer", minimum: 1, maximum: 1440 },
        labels: { type: "array", items: { type: "string" } },
        parentTaskId: { type: "string", description: "Makes it a subtask of this task" },
        section: SECTION_PARAM,
        scheduledTime: { type: "string", description: "HH:MM (24h) on scheduledDate, only if the user gives a time" },
        externalUrl: { type: "string", description: "Optional http(s) URL linked to the task" },
        recurrence: RECURRENCE_PARAM,
        remindAt: REMIND_AT_PARAM,
      },
    },
  },
  {
    name: "update_task",
    description: "Change an existing task. Only send the fields that change.",
    parameters: {
      type: "object",
      required: ["taskId"],
      additionalProperties: false,
      properties: {
        taskId: { type: "string" },
        title: { type: "string" },
        notes: { type: ["string", "null"] },
        scheduledDate: DATE,
        deadline: DATE,
        priority: PRIORITY,
        status: { type: "string", enum: ["open", "waiting"] },
        appendNotes: { type: "string", description: "Text to add after the existing notes (keeps them)" },
        scheduledTime: { type: ["string", "null"], description: "HH:MM (24h), or null to clear" },
        externalUrl: { type: ["string", "null"], description: "http(s) URL linked to the task, or null to clear" },
        estimatedMinutes: { type: ["integer", "null"], minimum: 1, maximum: 1440 },
        recurrence: RECURRENCE_PARAM,
        parentTaskId: { type: ["string", "null"], description: "Make it a subtask of this task, or null to make it top level" },
        section: SECTION_PARAM,
        addLabels: { type: "array", items: { type: "string" }, description: "Label names to add (new ones are created)" },
        removeLabels: { type: "array", items: { type: "string" } },
        projectName: { type: ["string", "null"], description: "Move to this project, or null for Inbox" },
        category: {
          type: ["string", "null"],
          description: "Move to this category (an existing one, or a new name the user gives), or null for none",
        },
      },
    },
  },
  {
    name: "get_task",
    description:
      "Read one task in full: its notes and its tabs (extra markdown pages after the notes, listed as `tabs` in the task list). Use it before answering about what a task's notes or tabs say.",
    parameters: {
      type: "object",
      required: ["taskId"],
      additionalProperties: false,
      properties: { taskId: { type: "string" } },
    },
  },
  {
    name: "add_task_tab",
    description:
      "Add a tab (an extra markdown page after the notes) to a task, only when the user asks for a new tab or page on a task. Short title; body in clean markdown.",
    parameters: {
      type: "object",
      required: ["taskId", "title", "body"],
      additionalProperties: false,
      properties: {
        taskId: { type: "string" },
        title: { type: "string", description: "Up to 60 characters, not already a tab of the task" },
        body: { type: "string", description: "Markdown" },
      },
    },
  },
  {
    name: "update_task_tab",
    description:
      "Edit or rename an existing markdown tab on a task. mode \"append\" adds to the end (default); \"replace\" rewrites it, only when the user asks.",
    parameters: {
      type: "object",
      required: ["taskId", "tab"],
      additionalProperties: false,
      properties: {
        taskId: { type: "string" },
        tab: { type: "string", description: "Tab id or exact tab title" },
        title: { type: "string", description: "New tab name, up to 60 characters" },
        body: { type: "string", description: "Markdown" },
        mode: { type: "string", enum: ["append", "replace"], description: "Default append" },
      },
    },
  },
  {
    name: "delete_task_tab",
    description: "Remove a markdown tab from a task. Only when the user explicitly asks to delete the tab.",
    parameters: {
      type: "object",
      required: ["taskId", "tab"],
      additionalProperties: false,
      properties: {
        taskId: { type: "string" },
        tab: { type: "string", description: "Tab id or exact tab title" },
      },
    },
  },
  {
    name: "complete_task",
    description: "Mark a task done.",
    parameters: {
      type: "object",
      required: ["taskId"],
      additionalProperties: false,
      properties: { taskId: { type: "string" } },
    },
  },
  {
    name: "delete_task",
    description: "Move a task to Trash. Only when the user clearly asks to delete or remove it.",
    parameters: {
      type: "object",
      required: ["taskId"],
      additionalProperties: false,
      properties: { taskId: { type: "string" } },
    },
  },
  {
    name: "search_tasks",
    description: "Find tasks (including completed ones) by words in the title or notes, when the task isn't in the open-task list.",
    parameters: {
      type: "object",
      required: ["query"],
      additionalProperties: false,
      properties: { query: { type: "string" } },
    },
  },
  {
    name: "list_tasks",
    description:
      "List tasks: a view (agenda = overdue, today, due soon and waiting, for \"plan my day\"), a project, a task's subtasks, or a saved view. completed takes completedFrom/completedTo for \"what did i finish yesterday\".",
    parameters: {
      type: "object",
      required: ["view"],
      additionalProperties: false,
      properties: {
        view: { type: "string", enum: [...LIST_VIEWS] },
        projectName: { type: "string", description: "Only this project (open tasks, or completed with view completed)" },
        parentTaskId: { type: "string", description: "List this task's subtasks instead" },
        savedView: { type: "string", description: "Run this saved view by name instead" },
        completedFrom: { type: "string", description: "YYYY-MM-DD, local day, with view completed" },
        completedTo: { type: "string", description: "YYYY-MM-DD, local day, inclusive, with view completed" },
      },
    },
  },
  {
    name: "create_project",
    description: "Create a project, only when the user explicitly asks for a new project.",
    parameters: {
      type: "object",
      required: ["name"],
      additionalProperties: false,
      properties: { name: { type: "string" } },
    },
  },
];

/** Compact task shape sent to the model: enough to act on, cheap on tokens. */
export function compactTask(t: Task) {
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    scheduledDate: t.scheduledDate,
    deadline: t.deadline,
    priority: t.priority,
    categoryId: t.categoryId,
    // Titles only (cheap); get_task reads them.
    ...(t.pages?.length ? { tabs: t.pages.map((p) => p.title) } : {}),
  };
}

/** Longest tab or notes text sent to the model per field. */
const MAX_READ_CHARS = 8_000;
const clip = (text: string | null) =>
  text && text.length > MAX_READ_CHARS ? `${text.slice(0, MAX_READ_CHARS)}\n[cut off]` : text;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/**
 * Builds the executor the model's tool calls run through. Every change goes
 * through the same services as the UI and MCP, logged with source "assistant",
 * and bound to the signed-in account (`db`): a task id from another account is
 * "not found".
 */
export function createToolExecutor(
  db: AccountDb,
  projects: Project[],
  today: string,
  categories: Category[] = [],
  timezone?: string
) {
  const taskSvc = new TaskService(db);
  const extra = createTaskHelpers(db, { today, timezone, projects });
  const projSvc = new ProjectService(db);
  const catSvc = new CategoryService(db);

  /** A category by name; a name the user gave that doesn't exist yet is created. */
  const categoryIdFor = async (name: unknown): Promise<string | null | undefined> => {
    if (name === null) return null;
    const n = str(name);
    if (!n) return undefined;
    const lower = n.toLowerCase();
    // Exact name (any case) or id. No partial matching: "homework" is not "Work".
    const match = categories.find((c) => c.id === n || c.name.toLowerCase() === lower);
    if (match) return match.id;
    // The assistant writes in lowercase; category names are Title Case.
    const display = n === n.toLowerCase() ? n.replace(/\b\p{L}/gu, (ch) => ch.toUpperCase()) : n;
    const created = await catSvc.create({ name: display.slice(0, 40) }, categories);
    return created.id;
  };
  const actions: AssistantAction[] = [];

  const projectIdFor = (name: unknown): string | null | undefined => {
    if (name === null) return null;
    const n = str(name)?.toLowerCase();
    if (!n) return undefined;
    const match =
      projects.find((p) => p.name.toLowerCase() === n) ??
      projects.find((p) => p.name.toLowerCase().includes(n) || n.includes(p.name.toLowerCase()));
    if (!match) throw new HttpError(400, `No project named "${String(name)}". Leave projectName out, or ask the user.`);
    return match.id;
  };

  const fail = (message: string): ToolResult => ({ ok: false, output: { error: message } });

  const execute: ToolExecutor = async ({ name, args }) => {
    try {
      switch (name) {
        case "create_task": {
          const parentTaskId = str(args.parentTaskId);
          const projectId = projectIdFor(args.projectName) ?? null;
          const parsed = createTaskSchema.safeParse({
            title: str(args.title),
            description: str(args.notes) ?? null,
            scheduledDate: args.scheduledDate ?? null,
            deadline: args.deadline ?? null,
            priority: args.priority ?? 3,
            status: args.status ?? "open",
            projectId,
            categoryId: (await categoryIdFor(args.category)) ?? null,
            estimatedMinutes: args.estimatedMinutes ?? null,
            labelNames: Array.isArray(args.labels) ? args.labels.map(String) : undefined,
            parentTaskId: parentTaskId ?? null,
            sectionId: (await extra.sectionIdFor(args.section, projectId)) ?? null,
            scheduledTime: str(args.scheduledTime) ?? null,
            externalUrl: str(args.externalUrl) ?? null,
            recurrenceRule: recurrenceFromArg(args.recurrence) ?? null,
          });
          if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
          const task = await taskSvc.createTask(parsed.data, "assistant");
          actions.push({
            type: "created",
            taskId: task.id,
            title: task.title,
            scheduledDate: task.scheduledDate,
            ...(task.parentTaskId ? { parentTaskId: task.parentTaskId } : {}),
          });
          if (args.remindAt === undefined) return { ok: true, output: compactTask(task) };
          // The task stays even if the reminder can't be set; the model hears why.
          try {
            const reminder = await extra.addReminder(task.id, args.remindAt);
            actions.push({ type: "reminder_set", taskId: task.id, title: task.title, reminderId: reminder.id });
            return { ok: true, output: { ...compactTask(task), remindAt: reminder.remindAt } };
          } catch (err) {
            return { ok: true, output: { ...compactTask(task), reminderError: err instanceof Error ? err.message : "failed" } };
          }
        }
        case "update_task": {
          const taskId = str(args.taskId);
          if (!taskId) return fail("taskId is required");
          const before = await taskSvc.getTaskById(taskId);
          if (!before) return fail("Task not found");
          const patch: Record<string, unknown> = {};
          if (args.title !== undefined) patch.title = str(args.title);
          if (args.notes !== undefined) patch.description = args.notes === null ? null : str(args.notes) ?? null;
          if (str(args.appendNotes)) patch.description = appendNotes(before.description, String(args.appendNotes));
          if (args.scheduledTime !== undefined) patch.scheduledTime = args.scheduledTime === null ? null : str(args.scheduledTime);
          if (args.externalUrl !== undefined) patch.externalUrl = args.externalUrl === null ? null : str(args.externalUrl) ?? null;
          if (args.estimatedMinutes !== undefined) patch.estimatedMinutes = args.estimatedMinutes;
          if (args.recurrence !== undefined) patch.recurrenceRule = recurrenceFromArg(args.recurrence);
          if (args.parentTaskId !== undefined) {
            const parent = args.parentTaskId === null ? null : str(args.parentTaskId) ?? null;
            if (parent === taskId) return fail("A task can't be its own subtask");
            patch.parentTaskId = parent;
          }
          if (args.scheduledDate !== undefined) patch.scheduledDate = args.scheduledDate;
          if (args.deadline !== undefined) patch.deadline = args.deadline;
          if (args.priority !== undefined) patch.priority = args.priority;
          if (args.status !== undefined) patch.status = args.status;
          if (args.projectName !== undefined) patch.projectId = projectIdFor(args.projectName);
          if (args.category !== undefined) patch.categoryId = await categoryIdFor(args.category);
          if (args.section !== undefined) {
            const projectId = patch.projectId !== undefined ? (patch.projectId as string | null) : before.projectId;
            patch.sectionId = await extra.sectionIdFor(args.section, projectId);
          } else if (patch.projectId !== undefined && patch.projectId !== before.projectId) {
            patch.sectionId = null; // a section belongs to the old project
          }
          if (Array.isArray(args.addLabels) || Array.isArray(args.removeLabels)) {
            const drop = new Set((Array.isArray(args.removeLabels) ? args.removeLabels : []).map((n) => String(n).toLowerCase()));
            const kept = before.labels.filter((l) => !drop.has(l.name.toLowerCase())).map((l) => l.id);
            patch.labelIds = [...new Set([...kept, ...(await extra.labelIdsFor(args.addLabels))])];
          }
          const parsed = updateTaskSchema.safeParse(patch);
          if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
          const task = await taskSvc.updateTask(taskId, parsed.data, "assistant");
          const previous = undoFieldsFor(before, parsed.data);
          actions.push({
            type: "updated",
            taskId: task.id,
            title: task.title,
            scheduledDate: task.scheduledDate,
            ...(previous ? { previous } : {}),
          });
          return { ok: true, output: compactTask(task) };
        }
        case "get_task": {
          const taskId = str(args.taskId);
          if (!taskId) return fail("taskId is required");
          const task = await taskSvc.getTaskDetail(taskId);
          if (!task) return fail("Task not found");
          return {
            ok: true,
            output: {
              ...compactTask(task),
              notes: clip(task.description),
              tabs: task.pages.map((p) => ({ title: p.title, body: clip(p.body) })),
            },
          };
        }
        case "add_task_tab": {
          const taskId = str(args.taskId);
          if (!taskId) return fail("taskId is required");
          const parsed = createTaskPageSchema.safeParse({ title: args.title, body: typeof args.body === "string" ? args.body : "" });
          if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
          const page = await taskSvc.addPage(taskId, parsed.data, "assistant");
          const task = await taskSvc.getTaskById(taskId);
          actions.push({ type: "updated", taskId, title: task?.title ?? page.title, scheduledDate: task?.scheduledDate });
          return { ok: true, output: { taskId, tab: page.title } };
        }
        case "update_task_tab": {
          const taskId = str(args.taskId);
          const tabRef = str(args.tab);
          if (!taskId || !tabRef) return fail("taskId and tab are required");
          const detail = await taskSvc.getTaskDetail(taskId);
          if (!detail) return fail("Task not found");
          const existing =
            detail.pages.find((p) => p.id === tabRef) ??
            detail.pages.find((p) => p.title.toLowerCase() === tabRef.toLowerCase());
          if (!existing) {
            const titles = detail.pages.map((p) => `"${p.title}"`).join(", ");
            return fail(`The task has no tab "${tabRef}".${titles ? ` Its tabs: ${titles}.` : " It has no tabs."}`);
          }
          const patch: Record<string, unknown> = {};
          if (args.title !== undefined) patch.title = str(args.title);
          if (typeof args.body === "string" && args.body.trim()) {
            patch.body = args.mode === "replace" ? args.body.trim() : appendNotes(existing.body, args.body);
          }
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateTaskPageSchema.safeParse(patch);
          if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
          const updated = await taskSvc.updatePage(taskId, existing.id, parsed.data, "assistant");
          actions.push({ type: "updated", taskId, title: detail.title, scheduledDate: detail.scheduledDate });
          return { ok: true, output: { taskId, tab: updated.title } };
        }
        case "delete_task_tab": {
          const taskId = str(args.taskId);
          const tabRef = str(args.tab);
          if (!taskId || !tabRef) return fail("taskId and tab are required");
          const existing = await taskSvc.findPage(taskId, tabRef);
          const task = await taskSvc.getTaskById(taskId);
          await taskSvc.deletePage(taskId, existing.id, "assistant");
          actions.push({ type: "updated", taskId, title: task?.title ?? existing.title, scheduledDate: task?.scheduledDate });
          return { ok: true, output: { taskId, deletedTab: existing.title } };
        }
        case "complete_task": {
          const taskId = str(args.taskId);
          if (!taskId) return fail("taskId is required");
          const { task } = await taskSvc.completeTask(taskId, "assistant", today);
          actions.push({ type: "completed", taskId, title: task.title });
          return { ok: true, output: { completed: taskId } };
        }
        case "delete_task": {
          const taskId = str(args.taskId);
          if (!taskId) return fail("taskId is required");
          const existing = await taskSvc.getTaskById(taskId);
          if (!existing) return fail("Task not found");
          await taskSvc.softDeleteTask(taskId, "assistant");
          actions.push({ type: "deleted", taskId, title: existing.title });
          return { ok: true, output: { deleted: taskId } };
        }
        case "search_tasks": {
          const query = str(args.query);
          if (!query) return fail("query is required");
          const found = await taskSvc.searchTasks(query);
          return { ok: true, output: found.slice(0, 15).map(compactTask) };
        }
        case "list_tasks":
          return { ok: true, output: await extra.listTasks(args) };
        case "create_project": {
          const projName = str(args.name);
          if (!projName) return fail("name is required");
          const project = await projSvc.createProject({ name: projName, color: "#8E8E93" });
          projects.push(project);
          actions.push({ type: "project_created", title: project.name });
          return { ok: true, output: { id: project.id, name: project.name } };
        }
        default:
          return fail(`Unknown tool: ${name}`);
      }
    } catch (err) {
      return fail(err instanceof Error ? err.message : "Tool failed");
    }
  };

  return { execute, actions };
}
