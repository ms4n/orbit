import { Hono } from "hono";
import { getLocalToday, type TaskPriority, type TaskStatus } from "@orbit/shared";
import type { AppBindings } from "../env";
import { OWNER_ACCOUNT_ID, emailForAccountId, isAllowedAccount, isDevBypass } from "../accounts";
import { AccountDb } from "../db/account-db";
import { findTokenAccount } from "../db/system";
import { ProjectService, sha256Hex } from "../services/project-service";
import { TaskService } from "../services/task-service";

export const mcpRoutes = new Hono<AppBindings>();

const MCP_TOOLS = [
  {
    name: "create_task",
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
    description: "Get today's agenda including overdue, scheduled today, waiting, and 48h deadlines.",
    inputSchema: { type: "object", properties: { today: { type: "string" } } },
  },
  {
    name: "update_task",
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
    name: "complete_task",
    description: "Mark a task completed (triggers next recurrence if recurring).",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
  },
  {
    name: "reschedule_task",
    description: "Change a task's scheduledDate without mutating its hard deadline.",
    inputSchema: {
      type: "object",
      required: ["id", "scheduledDate"],
      properties: { id: { type: "string" }, scheduledDate: { type: ["string", "null"] } },
    },
  },
  {
    name: "search_tasks",
    description: "Search tasks across active and completed history.",
    inputSchema: { type: "object", required: ["query"], properties: { query: { type: "string" } } },
  },
  {
    name: "delete_task",
    description: "Soft-delete a task to Trash.",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
  },
  {
    name: "list_projects",
    description: "List active Orbit projects.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_project",
    description: "Create a new Orbit project.",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: { name: { type: "string" }, color: { type: "string" } },
    },
  },
  {
    name: "list_labels",
    description: "List all Orbit labels.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "run_view",
    description: "Execute a saved Smart View by ID.",
    inputSchema: { type: "object", required: ["viewId"], properties: { viewId: { type: "string" } } },
  },
];

// Streamable HTTP JSON-RPC 2.0 MCP endpoint (/mcp)
mcpRoutes.post("/", async (c) => {
  const authHeader = c.req.header("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  // A token belongs to one account, and every call acts as that account. An
  // account taken off the allowlist loses MCP access along with sign-in.
  let accountId: string | null = null;
  let tokenId: string | null = null;
  if (token.length > 0) {
    const found = await findTokenAccount(c.env.DB, await sha256Hex(token));
    if (found && isAllowedAccount(c.env, emailForAccountId(c.env, found.accountId))) {
      accountId = found.accountId;
      tokenId = found.tokenId;
    }
  } else if (isDevBypass(c.env)) {
    // Local dev without a token acts as the owner, as before.
    accountId = OWNER_ACCOUNT_ID;
  }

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
    return c.json({ jsonrpc: "2.0", id: rpc.id ?? null, result: { tools: MCP_TOOLS } });
  }

  if (rpc.method === "tools/call") {
    const name = rpc.params?.name ?? "";
    const args = rpc.params?.arguments ?? {};
    const taskSvc = new TaskService(db);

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
