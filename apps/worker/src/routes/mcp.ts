import { Hono } from "hono";
import {
  REPORT_PRIORITIES,
  REPORT_STATUSES,
  REPORT_TYPES,
  createReportPageSchema,
  createTaskPageSchema,
  getLocalToday,
  updateReportPageSchema,
  updateReportSchema,
  updateTaskPageSchema,
  type ReportType,
  type TaskPriority,
  type TaskStatus,
} from "@orbit/shared";
import type { AppBindings } from "../env";
import { OWNER_ACCOUNT_ID, emailForAccountId, isAllowedAccount, isDevBypass, isSuperAdminAccount } from "../accounts";
import type { VisibilityViewer } from "../services/report-visibility";
import { AccountDb } from "../db/account-db";
import { findTokenAccount } from "../db/system";
import { parseScopes, type TokenScope } from "../scopes";
import { ProjectService, sha256Hex } from "../services/project-service";
import { TaskService } from "../services/task-service";
import { ReportService, zodMessage } from "../services/report-service";
import { sendReportEvents } from "../services/report-webhook";
import { createReportWithPagesSchema } from "./reports";

export const mcpRoutes = new Hono<AppBindings>();

interface McpTool {
  name: string;
  /** The token scope needed to see and call it (see src/scopes.ts). */
  scope: TokenScope;
  description: string;
  inputSchema: Record<string, unknown>;
}

const REPORT_BODY_HINT =
  "Write `body` as well-structured markdown: a one or two sentence summary first, then ## headed sections, lists and fenced code blocks where they help. Pick `project` from list_report_projects and `owners` from list_report_users; leave them out rather than guess.";

const reportPriority = { type: "string", enum: [...REPORT_PRIORITIES] };

const submitReportProperties = (bodyHint: string) => ({
  title: { type: "string", description: "One specific line, e.g. 'Saving a task offline loses its labels'." },
  body: { type: "string", description: `Markdown. ${bodyHint}` },
  project: { type: "string", description: "A project name (or id) from list_report_projects." },
  teams: { type: "array", items: { type: "string" }, description: "Team names, slugs, or ids from list_report_teams." },
  owners: { type: "array", items: { type: "string" }, description: "Emails from list_report_users." },
  priority: reportPriority,
  reporter: { type: "string", description: "Who reported it, e.g. the teammate you are helping." },
  source: { type: "string", description: "Which AI or tool is filing it, e.g. 'claude' or 'chatgpt'." },
  pages: {
    type: "array",
    maxItems: 10,
    description: "Optional extra tabs made with the report, in this order (always private). Titles 1-60 characters, unique.",
    items: {
      type: "object",
      required: ["title"],
      properties: { title: { type: "string" }, body: { type: "string", description: "Markdown." } },
    },
  },
  pinnedPage: {
    type: "string",
    description: "Tab to show first: the exact title of one of `pages`, or \"overview\" (the default).",
  },
});

const MCP_TOOLS: McpTool[] = [
  {
    name: "create_task",
    scope: "tasks:write",
    description: "Create a new task in Orbit.",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        status: { type: "string", enum: ["open", "waiting"] },
        priority: { type: "number", enum: [1, 2, 3, 4] },
        projectId: { type: "string" },
        scheduledDate: { type: "string", description: "YYYY-MM-DD local date" },
        deadline: { type: "string", description: "YYYY-MM-DD hard deadline" },
        estimatedMinutes: { type: "number" },
        labelNames: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "list_tasks",
    scope: "tasks:read",
    description: "List tasks filtered by smart view or project.",
    inputSchema: {
      type: "object",
      properties: {
        view: { type: "string", enum: ["inbox", "today", "upcoming", "waiting", "completed"] },
        projectId: { type: "string" },
      },
    },
  },
  {
    name: "get_daily_agenda",
    scope: "tasks:read",
    description: "Get today's agenda including overdue, scheduled today, waiting, and 48h deadlines.",
    inputSchema: { type: "object", properties: { today: { type: "string" } } },
  },
  {
    name: "get_task",
    scope: "tasks:read",
    description:
      "Get one task by id, with its notes (`description`, the Notes tab) and its pages in full: extra markdown tabs after the notes, such as a plan, research or meeting notes. Task lists carry page titles only; use this for their text.",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
  },
  {
    name: "update_task",
    scope: "tasks:write",
    description: "Update fields on an existing task.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        status: { type: "string", enum: ["open", "waiting", "completed"] },
        priority: { type: "number", enum: [1, 2, 3, 4] },
        scheduledDate: { type: ["string", "null"] },
        deadline: { type: ["string", "null"] },
      },
    },
  },
  {
    name: "add_task_page",
    scope: "tasks:write",
    description:
      "Add a page (an extra markdown tab after the task's notes) to a task: a plan, research, meeting notes, a checklist. Use a short title such as 'Plan' or 'Research'. Write `body` as well-structured markdown. A task has at most 20 tabs, with unique titles. To change an existing page, use update_task_page instead of adding a second one with the same title.",
    inputSchema: {
      type: "object",
      required: ["task", "title", "body"],
      properties: {
        task: { type: "string", description: "Task id." },
        title: { type: "string", description: "Tab title, up to 60 characters." },
        body: { type: "string", description: "Markdown." },
      },
    },
  },
  {
    name: "update_task_page",
    scope: "tasks:write",
    description:
      "Change a page of a task (see get_task for its pages). Only the fields given change; `body` replaces the whole page body, in markdown.",
    inputSchema: {
      type: "object",
      required: ["task", "page"],
      properties: {
        task: { type: "string", description: "Task id." },
        page: { type: "string", description: "Page id, or its exact title (any case)." },
        title: { type: "string" },
        body: { type: "string", description: "Markdown." },
      },
    },
  },
  {
    name: "complete_task",
    scope: "tasks:write",
    description: "Mark a task completed (triggers next recurrence if recurring).",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
  },
  {
    name: "reschedule_task",
    scope: "tasks:write",
    description: "Change a task's scheduledDate without mutating its hard deadline.",
    inputSchema: {
      type: "object",
      required: ["id", "scheduledDate"],
      properties: { id: { type: "string" }, scheduledDate: { type: ["string", "null"] } },
    },
  },
  {
    name: "search_tasks",
    scope: "tasks:read",
    description: "Search tasks across active and completed history.",
    inputSchema: { type: "object", required: ["query"], properties: { query: { type: "string" } } },
  },
  {
    name: "delete_task",
    scope: "tasks:write",
    description: "Soft-delete a task to Trash.",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
  },
  {
    name: "list_projects",
    scope: "projects:read",
    description: "List active Orbit projects.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_project",
    scope: "projects:write",
    description: "Create a new Orbit project.",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: { name: { type: "string" }, color: { type: "string" } },
    },
  },
  {
    name: "list_labels",
    scope: "tasks:read",
    description: "List all Orbit labels.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "run_view",
    scope: "tasks:read",
    description: "Execute a saved Smart View by ID.",
    inputSchema: { type: "object", required: ["viewId"], properties: { viewId: { type: "string" } } },
  },
  {
    name: "submit_bug_report",
    scope: "reports:write",
    description: `File a bug report on Orbit's shared Bug Reports board (seen by the whole team). ${REPORT_BODY_HINT} Good sections: ## Steps to reproduce, ## Expected, ## Actual, ## Environment. Returns the new report with its #number.`,
    inputSchema: {
      type: "object",
      required: ["title", "body"],
      properties: submitReportProperties("Include steps to reproduce, what was expected and what happened."),
    },
  },
  {
    name: "submit_feature_request",
    scope: "reports:write",
    description: `File a feature request on Orbit's shared Feature Requests board (seen by the whole team). ${REPORT_BODY_HINT} Good sections: ## Problem, ## Proposal, ## Acceptance criteria. Returns the new report with its #number.`,
    inputSchema: {
      type: "object",
      required: ["title", "body"],
      properties: submitReportProperties("Say what problem it solves, the proposed change and how to tell it's done."),
    },
  },
  {
    name: "submit_work_item",
    scope: "reports:write",
    description: `File a general team work item (type: "task") on a team's Orbit board (Marketing, Sourcing, Ops, etc.). ${REPORT_BODY_HINT} Returns the new item with its #number.`,
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: submitReportProperties("Summarize the work item, deliverables, and next steps."),
    },
  },
  {
    name: "list_reports",
    scope: "reports:read",
    description: "List work items, bug reports, and feature requests visible to this account, optionally filtered. Newest-first within each column.",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: [...REPORT_TYPES] },
        status: { type: "string", enum: [...REPORT_STATUSES] },
        project: { type: "string", description: "Project name or id." },
        team: { type: "string", description: "Team name, slug, id, or 'none'." },
        owner: { type: "string", description: "Owner email." },
      },
    },
  },
  {
    name: "get_report",
    scope: "reports:read",
    description: "Get one work item, bug report, or feature request by its id or its number (12 or '#12'), with its pages (extra tabs such as fix notes or proof).",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: ["string", "number"] } } },
  },
  {
    name: "update_report",
    scope: "reports:write",
    description: `Update a work item, bug report, or feature request by id or number. Only the fields given change; owners and teams replace their lists. ${REPORT_BODY_HINT}`,
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: ["string", "number"], description: "Report id, or its number." },
        type: { type: "string", enum: [...REPORT_TYPES] },
        status: { type: "string", enum: [...REPORT_STATUSES] },
        owners: { type: "array", items: { type: "string" }, description: "Emails from list_report_users." },
        teams: { type: "array", items: { type: "string" }, description: "Team names, slugs, or ids from list_report_teams." },
        priority: { type: ["string", "null"], enum: [...REPORT_PRIORITIES, null] },
        title: { type: "string" },
        body: { type: "string", description: "Markdown." },
        project: {
          type: ["string", "null"],
          description:
            "Project name or id: replaces the report's primary project and keeps its others. null removes the primary project (the next one, if any, becomes primary).",
        },
      },
    },
  },
  {
    name: "add_report_page",
    scope: "reports:write",
    description:
      "Add a page (an extra markdown tab after the main body) to a bug report or feature request: fix notes, proof of the fix, test results, follow-ups. Use a short title such as 'Fix notes' or 'Proof'. Write `body` as well-structured markdown. To change an existing page, use update_report_page instead of adding a second one with the same title.",
    inputSchema: {
      type: "object",
      required: ["report", "title", "body"],
      properties: {
        report: { type: ["string", "number"], description: "Report id, or its number." },
        title: { type: "string", description: "Tab title, up to 60 characters." },
        body: { type: "string", description: "Markdown." },
      },
    },
  },
  {
    name: "update_report_page",
    scope: "reports:write",
    description:
      "Change a page of a report (see get_report for its pages). Only the fields given change; `body` replaces the whole page body, in markdown.",
    inputSchema: {
      type: "object",
      required: ["report", "page"],
      properties: {
        report: { type: ["string", "number"], description: "Report id, or its number." },
        page: { type: "string", description: "Page id, or its exact title (any case)." },
        title: { type: "string" },
        body: { type: "string", description: "Markdown." },
      },
    },
  },
  {
    name: "list_report_projects",
    scope: "reports:read",
    description: "List the projects reports and work items can be filed under. Use one of these names as `project`.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_report_teams",
    scope: "reports:read",
    description: "List the teams visible to this account (with slug, boardMode, isPublic, members).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_report_users",
    scope: "reports:read",
    description: "List the Orbit users reports can be assigned to. Use their emails as `owners`.",
    inputSchema: { type: "object", properties: {} },
  },
];

const str = (v: unknown) => (v === undefined || v === null ? undefined : String(v));

/** Optional string args: absent stays absent, explicit null stays null (it clears the field). */
const nullableStr = (v: unknown) => (v === null ? null : str(v));

// Streamable HTTP JSON-RPC 2.0 MCP endpoint (/mcp)
mcpRoutes.post("/", async (c) => {
  const authHeader = c.req.header("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  // A token belongs to one account, and every call acts as that account. An
  // account taken off the allowlist loses MCP access along with sign-in.
  let accountId: string | null = null;
  let tokenId: string | null = null;
  // What the token may do; null (dev without a token) means everything.
  let scopes: Set<string> | null = null;
  // Who report changes are credited to (createdBy, webhook actor).
  let actor = "api:dev";
  if (token.length > 0) {
    const found = await findTokenAccount(c.env.DB, await sha256Hex(token));
    if (found && isAllowedAccount(c.env, emailForAccountId(c.env, found.accountId))) {
      accountId = found.accountId;
      tokenId = found.tokenId;
      scopes = parseScopes(found.scopes);
      actor = `api:${found.name}`;
    }
  } else if (isDevBypass(c.env)) {
    // Local dev without a token acts as the owner, as before.
    accountId = OWNER_ACCOUNT_ID;
  }
  const allowed = (tool: McpTool) => scopes === null || scopes.has(tool.scope);

  if (!accountId) {
    return c.json(
      { jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized: valid Bearer API token required" } },
      401,
      { "WWW-Authenticate": `Bearer resource_metadata="${c.env.APP_URL}/.well-known/oauth-protected-resource"` }
    );
  }

  const db = new AccountDb(c.env.DB, accountId);
  const projSvc = new ProjectService(db);
  if (tokenId) await projSvc.markTokenUsed(tokenId);

  const rpc = (await c.req.json()) as {
    id?: string | number | null;
    method: string;
    params?: { name?: string; arguments?: Record<string, unknown> };
  };

  if (rpc.method === "initialize") {
    return c.json({
      jsonrpc: "2.0",
      id: rpc.id ?? null,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "orbit-mcp", version: "2.0.0" },
      },
    });
  }

  if (rpc.method === "tools/list") {
    const tools = MCP_TOOLS.filter(allowed).map(({ scope: _scope, ...tool }) => tool);
    return c.json({ jsonrpc: "2.0", id: rpc.id ?? null, result: { tools } });
  }

  if (rpc.method === "tools/call") {
    const name = rpc.params?.name ?? "";
    const args = rpc.params?.arguments ?? {};
    const tool = MCP_TOOLS.find((t) => t.name === name);
    if (tool && !allowed(tool)) {
      return c.json({
        jsonrpc: "2.0",
        id: rpc.id ?? null,
        error: {
          code: -32003,
          message: `Forbidden: this API token doesn't have the ${tool.scope} scope that ${name} needs. Create a token in Orbit that includes it.`,
        },
      });
    }
    const taskSvc = new TaskService(db);
    const reportSvc = new ReportService(c.env);
    const viewer: VisibilityViewer = {
      email: emailForAccountId(c.env, accountId),
      isSuperAdmin: isSuperAdminAccount(c.env, accountId),
    };
    const submitReport = async (type: ReportType) => {
      const input = createReportWithPagesSchema.safeParse({
        type,
        title: args.title,
        body: str(args.body) ?? "",
        project: str(args.project),
        teams: Array.isArray(args.teams) ? args.teams.map(String) : undefined,
        owners: Array.isArray(args.owners) ? args.owners.map(String) : undefined,
        priority: str(args.priority),
        reporter: str(args.reporter),
        source: str(args.source),
        pages: args.pages,
        pinnedPage: str(args.pinnedPage),
      });
      if (!input.success) throw new Error(`Invalid arguments: ${zodMessage(input.error)}`);
      const { report, events } = await reportSvc.create(input.data, { actor, source: "mcp", byPerson: false, viewer });
      sendReportEvents(c.env, events, actor);
      return report;
    };

    let data: unknown;
    try {
      switch (name) {
        case "create_task":
          data = await taskSvc.createTask(
            {
              title: String(args.title ?? ""),
              description: args.description ? String(args.description) : undefined,
              status: (args.status as "open" | "waiting") ?? "open",
              priority: (Number(args.priority) as TaskPriority) || 3,
              projectId: args.projectId ? String(args.projectId) : undefined,
              scheduledDate: args.scheduledDate ? String(args.scheduledDate) : undefined,
              deadline: args.deadline ? String(args.deadline) : undefined,
              estimatedMinutes: args.estimatedMinutes ? Number(args.estimatedMinutes) : undefined,
              labelNames: Array.isArray(args.labelNames) ? args.labelNames.map(String) : undefined,
            },
            "mcp"
          );
          break;
        case "list_tasks":
          data = await taskSvc.listTasks({
            view: args.view as "inbox" | "today" | "upcoming" | "waiting" | "completed" | undefined,
            projectId: args.projectId ? String(args.projectId) : undefined,
          });
          break;
        case "get_daily_agenda": {
          const today = args.today ? String(args.today) : getLocalToday();
          const [todayTasks, waitingTasks] = await Promise.all([
            taskSvc.listTasks({ view: "today", today }),
            taskSvc.listTasks({ view: "waiting", today }),
          ]);
          data = { today, todayTasks, waitingTasks };
          break;
        }
        case "get_task": {
          const task = await taskSvc.getTaskDetail(String(args.id ?? ""));
          if (!task) throw new Error("Task not found");
          data = task;
          break;
        }
        case "add_task_page": {
          const input = createTaskPageSchema.safeParse({ title: args.title, body: str(args.body) });
          if (!input.success) throw new Error(`Invalid arguments: ${zodMessage(input.error)}`);
          const taskId = String(args.task ?? "");
          const page = await taskSvc.addPage(taskId, input.data, "mcp");
          const task = await taskSvc.getTaskById(taskId);
          data = { page, task: { id: taskId, title: task?.title, pages: task?.pages.map((p) => p.title) ?? [] } };
          break;
        }
        case "update_task_page": {
          const input = updateTaskPageSchema.safeParse({ title: str(args.title), body: str(args.body) });
          if (!input.success) throw new Error(`Invalid arguments: ${zodMessage(input.error)}`);
          const taskId = String(args.task ?? "");
          const page = await taskSvc.findPage(taskId, String(args.page ?? ""));
          data = await taskSvc.updatePage(taskId, page.id, input.data, "mcp");
          break;
        }
        case "update_task":
          data = await taskSvc.updateTask(
            String(args.id),
            {
              title: args.title !== undefined ? String(args.title) : undefined,
              description: args.description !== undefined ? String(args.description) : undefined,
              status: args.status as TaskStatus | undefined,
              priority: args.priority ? (Number(args.priority) as TaskPriority) : undefined,
              scheduledDate: args.scheduledDate as string | null | undefined,
              deadline: args.deadline as string | null | undefined,
            },
            "mcp"
          );
          break;
        case "complete_task":
          data = await taskSvc.completeTask(String(args.id), "mcp");
          break;
        case "reschedule_task":
          data = await taskSvc.updateTask(
            String(args.id),
            { scheduledDate: (args.scheduledDate as string | null) ?? null },
            "mcp"
          );
          break;
        case "search_tasks":
          data = await taskSvc.searchTasks(String(args.query ?? ""));
          break;
        case "delete_task":
          await taskSvc.softDeleteTask(String(args.id), "mcp");
          data = { ok: true };
          break;
        case "list_projects":
          data = await projSvc.listProjects();
          break;
        case "create_project":
          data = await projSvc.createProject({
            name: String(args.name ?? ""),
            color: args.color ? String(args.color) : "#3B6EF8",
          });
          break;
        case "list_labels":
          data = await projSvc.listLabels();
          break;
        case "run_view":
          data = await projSvc.runSavedView(String(args.viewId));
          break;
        case "submit_bug_report":
          data = await submitReport("bug");
          break;
        case "submit_feature_request":
          data = await submitReport("feature");
          break;
        case "submit_work_item":
          data = await submitReport("task");
          break;
        case "list_reports":
          data = await reportSvc.list(
            {
              type: str(args.type),
              status: str(args.status),
              project: str(args.project),
              team: str(args.team),
              owner: str(args.owner),
              q: str(args.q),
              reporter: str(args.reporter),
              needsInfo: typeof args.needsInfo === "boolean" ? args.needsInfo : undefined,
              updatedSince: str(args.updatedSince),
              completedSince: str(args.completedSince),
            },
            viewer
          );
          break;
        case "get_report":
          data = await reportSvc.get(String(args.id ?? ""), viewer);
          break;
        case "update_report": {
          const input = updateReportSchema.safeParse({
            type: str(args.type),
            status: str(args.status),
            owners: Array.isArray(args.owners) ? args.owners.map(String) : undefined,
            teams: Array.isArray(args.teams) ? args.teams.map(String) : undefined,
            priority: nullableStr(args.priority),
            title: str(args.title),
            body: str(args.body),
            project: nullableStr(args.project),
          });
          if (!input.success) throw new Error(`Invalid arguments: ${zodMessage(input.error)}`);
          const { report, events } = await reportSvc.update(String(args.id ?? ""), input.data, { byPerson: false, viewer });
          sendReportEvents(c.env, events, actor);
          data = report;
          break;
        }
        case "add_report_page": {
          const input = createReportPageSchema.safeParse({ title: args.title, body: str(args.body) });
          if (!input.success) throw new Error(`Invalid arguments: ${zodMessage(input.error)}`);
          const { page, report, events } = await reportSvc.addPage(String(args.report ?? ""), input.data, actor, viewer);
          sendReportEvents(c.env, events, actor);
          data = { page, report: { id: report.id, number: report.number, pages: report.pages.map((p) => p.title) } };
          break;
        }
        case "update_report_page": {
          const input = updateReportPageSchema.safeParse({ title: str(args.title), body: str(args.body) });
          if (!input.success) throw new Error(`Invalid arguments: ${zodMessage(input.error)}`);
          // Never sets isPublic: only a signed-in person can publish a page.
          const { page, events } = await reportSvc.updatePage(String(args.report ?? ""), String(args.page ?? ""), input.data, {
            byPerson: false,
            viewer,
          });
          sendReportEvents(c.env, events, actor);
          data = page;
          break;
        }
        case "list_report_projects":
          data = await reportSvc.listProjects(viewer);
          break;
        case "list_report_teams":
          data = await reportSvc.listTeams(viewer);
          break;
        case "list_report_users":
          data = reportSvc.users();
          break;
        default:
          return c.json({
            jsonrpc: "2.0",
            id: rpc.id ?? null,
            error: { code: -32601, message: `Unknown tool: ${name}` },
          });
      }

      return c.json({
        jsonrpc: "2.0",
        id: rpc.id ?? null,
        result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] },
      });
    } catch (err) {
      return c.json({
        jsonrpc: "2.0",
        id: rpc.id ?? null,
        result: {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : "Tool error" }],
        },
      });
    }
  }

  return c.json({
    jsonrpc: "2.0",
    id: rpc.id ?? null,
    error: { code: -32601, message: `Method not found: ${rpc.method}` },
  });
});
