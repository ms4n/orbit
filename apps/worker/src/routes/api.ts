import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { zValidator } from "@hono/zod-validator";
import {
  bulkUpdateTasksSchema,
  createApiTokenSchema,
  createCategorySchema,
  createLabelSchema,
  createProjectSchema,
  createReminderSchema,
  createSavedViewSchema,
  createSectionSchema,
  createTaskPageSchema,
  createTaskSchema,
  importPayloadSchema,
  pushSubscribeSchema,
  taskQuerySchema,
  updateCategorySchema,
  updateProjectSchema,
  updateSectionSchema,
  updateTaskPageSchema,
  updateTaskSchema,
} from "@orbit/shared";
import type { AppBindings } from "../env";
import { requireAuth } from "../middleware/auth";
import { idempotencyMiddleware } from "../middleware/idempotency";
import { aiLimit, tryAiLimit } from "../middleware/ai-limit";
import { stripNulFromBody } from "../middleware/request-limits";
import { ProjectService } from "../services/project-service";
import { HttpError, TaskService } from "../services/task-service";
import { CategoryService } from "../services/category-service";
import { sortTasks, suggestAndSort } from "../assistant/categorize";
import { createChatProvider } from "../assistant/providers";
import { AssistantError } from "../assistant/types";
import { TOKEN_SCOPES, unknownScopes } from "../scopes";
import { waitUntil } from "../runtime/background";


export const apiRoutes = new Hono<AppBindings>();

// requireAuth binds the request to the active account (c.get("db")); every
// service below is built from that handle, so all of it is account-scoped.
apiRoutes.use("*", requireAuth);
apiRoutes.use("*", idempotencyMiddleware);

apiRoutes.onError((err, c) => {
  if (err instanceof HttpError) {
    return c.json({ error: err.message }, err.status as 400 | 403 | 404 | 409 | 500);
  }
  if (err instanceof AssistantError) return c.json({ error: err.message }, err.status);
  // Hono throws this for a body that isn't valid JSON (and for its own 4xx answers).
  if (err instanceof HTTPException && err.status < 500) {
    return c.json({ error: err.status === 400 ? "The request body isn't valid JSON." : err.message }, err.status);
  }
  console.error("[Orbit API Error]", err);
  return c.json({ error: "Internal Server Error" }, 500);
});

// Single-roundtrip initial load
apiRoutes.get("/bootstrap", async (c) => {
  const svc = new TaskService(c.get("db"));
  return c.json(await svc.getBootstrap(c.get("user"), c.get("accounts")));
});

// Global Search (Phase 2)
apiRoutes.get("/search", async (c) => {
  const q = c.req.query("q") ?? "";
  if (!q.trim()) return c.json({ tasks: [] });
  const svc = new TaskService(c.get("db"));
  return c.json({ tasks: await svc.searchTasks(q, true) });
});

// Tasks CRUD + Bulk + Trash
apiRoutes.get("/tasks", zValidator("query", taskQuerySchema), async (c) => {
  const svc = new TaskService(c.get("db"));
  return c.json({ tasks: await svc.listTasks(c.req.valid("query")) });
});

apiRoutes.post("/tasks", zValidator("json", createTaskSchema), async (c) => {
  const db = c.get("db");
  const svc = new TaskService(db);
  const input = c.req.valid("json");
  const task = await svc.createTask(input, "manual");
  // No category given: AI picks one in the background, if the account has
  // categories (the app refreshes a few seconds later). The save itself never
  // waits for it, so the new task has its real id at once.
  // Counted (auto-sort spends AI); over the limit the task is saved unsorted.
  if (input.categoryId === undefined && !input.parentTaskId && (await tryAiLimit(c, "autosort"))) {
    try {
      const chat = createChatProvider(c.env);
      waitUntil(
        sortTasks(db, chat, [task.id]).catch((err) => {
          console.warn("[categories] auto-sort failed", err instanceof Error ? err.message : err);
        }),
        "category auto-sort"
      );
    } catch (err) {
      // No AI key configured: categories are manual only.
      if (!(err instanceof AssistantError)) throw err;
    }
  }
  return c.json({ task }, 201);
});

apiRoutes.post("/tasks/bulk", zValidator("json", bulkUpdateTasksSchema), async (c) => {
  const svc = new TaskService(c.get("db"));
  const count = await svc.bulkUpdateTasks(c.req.valid("json"), "manual");
  return c.json({ ok: true, count });
});

/** One task with its tabs in full (lists carry tab titles only). */
apiRoutes.get("/tasks/:id", async (c) => {
  const task = await new TaskService(c.get("db")).getTaskDetail(c.req.param("id"));
  if (!task) return c.json({ error: "Task not found" }, 404);
  return c.json({ task });
});

apiRoutes.patch("/tasks/:id", zValidator("json", updateTaskSchema), async (c) => {
  const svc = new TaskService(c.get("db"));
  return c.json({ task: await svc.updateTask(c.req.param("id"), c.req.valid("json"), "manual") });
});

apiRoutes.post("/tasks/:id/complete", async (c) => {
  const svc = new TaskService(c.get("db"));
  const result = await svc.completeTask(c.req.param("id"), "manual", c.req.query("today"));
  return c.json(result);
});

apiRoutes.post("/tasks/:id/reopen", async (c) => {
  const svc = new TaskService(c.get("db"));
  return c.json({ task: await svc.reopenTask(c.req.param("id"), "manual") });
});

apiRoutes.post("/tasks/:id/restore", async (c) => {
  const svc = new TaskService(c.get("db"));
  return c.json({ task: await svc.restoreTask(c.req.param("id"), "manual") });
});

apiRoutes.delete("/tasks/:id", async (c) => {
  const svc = new TaskService(c.get("db"));
  await svc.softDeleteTask(c.req.param("id"), "manual");
  return c.json({ ok: true });
});

apiRoutes.delete("/tasks/:id/permanent", async (c) => {
  const svc = new TaskService(c.get("db"));
  await svc.permanentlyDeleteTask(c.req.param("id"));
  return c.json({ ok: true });
});

// Task pages: extra Markdown tabs after a task's notes. Each change touches
// the task's updatedAt (not its version: see TaskService.touchTaskForPages).
apiRoutes.post("/tasks/:id/pages", zValidator("json", createTaskPageSchema), async (c) => {
  const svc = new TaskService(c.get("db"));
  return c.json({ page: await svc.addPage(c.req.param("id"), c.req.valid("json"), "manual") }, 201);
});

apiRoutes.patch("/tasks/:id/pages/:pageId", zValidator("json", updateTaskPageSchema), async (c) => {
  const svc = new TaskService(c.get("db"));
  const page = await svc.updatePage(c.req.param("id"), c.req.param("pageId"), c.req.valid("json"), "manual");
  return c.json({ page });
});

apiRoutes.delete("/tasks/:id/pages/:pageId", async (c) => {
  const svc = new TaskService(c.get("db"));
  await svc.deletePage(c.req.param("id"), c.req.param("pageId"), "manual");
  return c.body(null, 204);
});

// Projects & Sections
apiRoutes.get("/projects", async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ projects: await svc.listProjects() });
});

apiRoutes.post("/projects", zValidator("json", createProjectSchema), async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ project: await svc.createProject(c.req.valid("json")) }, 201);
});

apiRoutes.patch("/projects/:id", zValidator("json", updateProjectSchema), async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ project: await svc.updateProject(c.req.param("id"), c.req.valid("json")) });
});

apiRoutes.delete("/projects/:id", async (c) => {
  const svc = new ProjectService(c.get("db"));
  await svc.deleteProject(c.req.param("id"));
  return c.json({ ok: true });
});

apiRoutes.post("/sections", zValidator("json", createSectionSchema), async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ section: await svc.createSection(c.req.valid("json")) }, 201);
});

apiRoutes.patch("/sections/:id", zValidator("json", updateSectionSchema), async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ section: await svc.updateSection(c.req.param("id"), c.req.valid("json")) });
});

apiRoutes.delete("/sections/:id", async (c) => {
  const svc = new ProjectService(c.get("db"));
  await svc.deleteSection(c.req.param("id"));
  return c.json({ ok: true });
});

// Labels
apiRoutes.get("/labels", async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ labels: await svc.listLabels() });
});

apiRoutes.post("/labels", zValidator("json", createLabelSchema), async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ label: await svc.createLabel(c.req.valid("json")) }, 201);
});

apiRoutes.delete("/labels/:id", async (c) => {
  const svc = new ProjectService(c.get("db"));
  await svc.deleteLabel(c.req.param("id"));
  return c.json({ ok: true });
});

// Categories (one per task; AI suggests and sorts, the user edits)
apiRoutes.get("/categories", async (c) => {
  return c.json({ categories: await new CategoryService(c.get("db")).list() });
});

apiRoutes.post("/categories", zValidator("json", createCategorySchema), async (c) => {
  return c.json({ category: await new CategoryService(c.get("db")).create(c.req.valid("json")) }, 201);
});

apiRoutes.patch("/categories/:id", zValidator("json", updateCategorySchema), async (c) => {
  const svc = new CategoryService(c.get("db"));
  return c.json({ category: await svc.update(c.req.param("id"), c.req.valid("json")) });
});

apiRoutes.delete("/categories/:id", async (c) => {
  await new CategoryService(c.get("db")).remove(c.req.param("id"));
  return c.json({ ok: true });
});

/** No categories yet: AI proposes some from the open tasks and sorts every task. */
apiRoutes.post("/categories/suggest", aiLimit("categories"), async (c) => {
  return c.json(await suggestAndSort(c.get("db"), createChatProvider(c.env)));
});

/** AI sorts every open task without a category into the existing ones. */
apiRoutes.post("/categories/sort", aiLimit("categories"), async (c) => {
  return c.json({ sorted: await sortTasks(c.get("db"), createChatProvider(c.env)) });
});

// Saved Smart Views (Phase 3)
apiRoutes.get("/views", async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ views: await svc.listSavedViews() });
});

apiRoutes.post("/views", zValidator("json", createSavedViewSchema), async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ view: await svc.createSavedView(c.req.valid("json")) }, 201);
});

apiRoutes.delete("/views/:id", async (c) => {
  const svc = new ProjectService(c.get("db"));
  await svc.deleteSavedView(c.req.param("id"));
  return c.json({ ok: true });
});

apiRoutes.get("/views/:id/tasks", async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ tasks: await svc.runSavedView(c.req.param("id"), c.req.query("today")) });
});

// MCP Bearer API Tokens (Phase 3)
apiRoutes.get("/tokens", async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ tokens: await svc.listApiTokens() });
});

apiRoutes.post("/tokens", zValidator("json", createApiTokenSchema), async (c) => {
  const body = c.req.valid("json");
  // Scopes are enforced (routes/mcp.ts, routes/reports.ts), so a typo must not silently grant nothing.
  const unknown = unknownScopes(body.scopes);
  if (unknown.length > 0) {
    return c.json({ error: `Unknown scopes: ${unknown.join(", ")}. Allowed: ${TOKEN_SCOPES.join(" ")}.` }, 400);
  }
  const scopes = [...new Set(body.scopes.split(/\s+/).filter(Boolean))].join(" ");
  if (!scopes) return c.json({ error: `Pick at least one scope: ${TOKEN_SCOPES.join(" ")}.` }, 400);
  const svc = new ProjectService(c.get("db"));
  return c.json(await svc.createApiToken(body.name, scopes), 201);
});

apiRoutes.delete("/tokens/:id", async (c) => {
  const svc = new ProjectService(c.get("db"));
  await svc.revokeApiToken(c.req.param("id"));
  return c.json({ ok: true });
});

// Activity Log (Phase 3)
apiRoutes.get("/activity", async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json({ entries: await svc.listActivity(60) });
});

// Export / Import (Phase 3)
apiRoutes.get("/export", async (c) => {
  const format = c.req.query("format") ?? "json";
  const svc = new ProjectService(c.get("db"));
  const data = await svc.exportWorkspace();

  if (format === "csv") {
    const header = "id,title,status,priority,project_id,scheduled_date,deadline,estimated_minutes,external_url,created_at";
    const escape = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = data.tasks.map((t) =>
      [t.id, t.title, t.status, t.priority, t.projectId, t.scheduledDate, t.deadline, t.estimatedMinutes, t.externalUrl, t.createdAt]
        .map(escape)
        .join(",")
    );
    return c.body([header, ...rows].join("\n"), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="orbit-export.csv"',
    });
  }

  return c.body(JSON.stringify(data, null, 2), 200, {
    "Content-Type": "application/json",
    "Content-Disposition": 'attachment; filename="orbit-export.json"',
  });
});

// Up to 10 MB, so the global NUL cleaning skips it (it runs before sign-in); cleaned here.
apiRoutes.post("/import", stripNulFromBody, zValidator("json", importPayloadSchema), async (c) => {
  const svc = new ProjectService(c.get("db"));
  return c.json(await svc.importWorkspace(c.req.valid("json")));
});

// Reminders & Web Push (Phase 4)
apiRoutes.post("/reminders", zValidator("json", createReminderSchema), async (c) => {
  const { taskId, remindAt } = c.req.valid("json");
  const svc = new ProjectService(c.get("db"));
  return c.json({ reminder: await svc.createReminder(taskId, remindAt) }, 201);
});

apiRoutes.delete("/reminders/:id", async (c) => {
  const svc = new ProjectService(c.get("db"));
  await svc.deleteReminder(c.req.param("id"));
  return c.json({ ok: true });
});

apiRoutes.post("/push/subscribe", zValidator("json", pushSubscribeSchema), async (c) => {
  const body = c.req.valid("json");
  const svc = new ProjectService(c.get("db"));
  await svc.savePushSubscription({ ...body, userAgent: c.req.header("User-Agent") });
  return c.json({ ok: true }, 201);
});
