/**
 * Task pages (extra Markdown tabs after a task's notes) through the app,
 * against a real Postgres: CRUD, limits, account isolation, cascade on
 * delete, version bumps, bootstrap, idempotency, export and MCP.
 *
 *   TEST_DATABASE_URL=postgres://...@localhost:5491/orbit_test pnpm --filter @orbit/worker test
 *
 * The database is migrated and rows are added to it: never point this at real data.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import type { Task, TaskDetail, TaskPage } from "@orbit/shared";
import { createApp } from "../src/app";
import { createDb, createPool } from "../src/db/client";
import type { Env } from "../src/env";
import { runMigrations } from "../src/migrate";
import { signSessionToken } from "../src/middleware/auth";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://orbit.test";
const OWNER = "pages-owner@example.com";
const SECOND = "pages-second@example.com";

const skip = !DATABASE_URL && "TEST_DATABASE_URL is not set";

describe("task pages", { skip }, () => {
  const pool = createPool(DATABASE_URL ?? "postgres://unused");
  const db = createDb(pool);
  const app = createApp();
  const env: Env = {
    DB: db,
    APP_URL: ORIGIN,
    OWNER_EMAIL: OWNER,
    ALLOWED_EMAILS: SECOND,
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    SESSION_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
  };
  let ownerCookie = "";
  let secondCookie = "";

  async function call(
    method: string,
    path: string,
    opts: { body?: unknown; headers?: Record<string, string>; cookie?: string | false } = {}
  ) {
    const headers: Record<string, string> = { Origin: ORIGIN };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    const cookie = opts.cookie ?? ownerCookie;
    if (cookie) headers.Cookie = `orbit_session=${cookie}`;
    Object.assign(headers, opts.headers);
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const res = await app.request(path, { method, headers, body }, env);
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {}
    return { status: res.status, json, text, headers: res.headers };
  }

  async function newTask(title = "Task", cookie?: string): Promise<Task> {
    const res = await call("POST", "/api/v1/tasks", { body: { title, categoryId: null }, cookie });
    assert.equal(res.status, 201, res.text);
    return res.json!.task as Task;
  }

  async function getTask(id: string, cookie?: string): Promise<Task | undefined> {
    const res = await call("GET", "/api/v1/bootstrap", { cookie });
    assert.equal(res.status, 200, res.text);
    return (res.json!.tasks as Task[]).find((t) => t.id === id);
  }

  /** GET /tasks/:id: the one read that carries tab text. */
  async function getDetail(id: string, cookie?: string): Promise<{ status: number; task?: TaskDetail }> {
    const res = await call("GET", `/api/v1/tasks/${id}`, { cookie });
    return { status: res.status, task: res.json?.task as TaskDetail | undefined };
  }

  async function addPage(taskId: string, body: Record<string, unknown>, cookie?: string) {
    return call("POST", `/api/v1/tasks/${taskId}/pages`, { body, cookie });
  }

  before(async () => {
    await runMigrations(DATABASE_URL!, undefined, () => {});
    ownerCookie = await signSessionToken({ accounts: [{ email: OWNER }], active: OWNER }, env.SESSION_SECRET);
    secondCookie = await signSessionToken({ accounts: [{ email: SECOND }], active: SECOND }, env.SESSION_SECRET);
  });

  after(async () => {
    await pool.end();
  });

  test("a new task has no pages; create, update and delete one", async () => {
    const task = await newTask("Plan the trip");
    assert.deepEqual(task.pages, []);

    const created = await addPage(task.id, { title: "  Research  ", body: "# Flights\n\n- one" });
    assert.equal(created.status, 201, created.text);
    const page = created.json!.page as TaskPage;
    assert.equal(page.title, "Research");
    assert.equal(page.body, "# Flights\n\n- one");
    assert.equal(page.sortOrder, 0);
    assert.ok(page.createdAt && page.updatedAt);
    assert.deepEqual(Object.keys(page).sort(), ["body", "createdAt", "id", "sortOrder", "title", "updatedAt"]);

    // Body is optional.
    const second = await addPage(task.id, { title: "Packing" });
    assert.equal(second.status, 201, second.text);
    assert.equal((second.json!.page as TaskPage).body, "");
    assert.equal((second.json!.page as TaskPage).sortOrder, 1);

    const patched = await call("PATCH", `/api/v1/tasks/${task.id}/pages/${page.id}`, { body: { body: "changed" } });
    assert.equal(patched.status, 200, patched.text);
    assert.equal((patched.json!.page as TaskPage).body, "changed");
    assert.equal((patched.json!.page as TaskPage).title, "Research");

    const renamed = await call("PATCH", `/api/v1/tasks/${task.id}/pages/${page.id}`, { body: { title: "Ideas" } });
    assert.equal(renamed.status, 200);
    assert.equal((renamed.json!.page as TaskPage).title, "Ideas");
    assert.equal((renamed.json!.page as TaskPage).body, "changed");

    // Reorder: move Ideas after Packing.
    const moved = await call("PATCH", `/api/v1/tasks/${task.id}/pages/${page.id}`, { body: { sortOrder: 5 } });
    assert.equal(moved.status, 200);
    let current = await getTask(task.id);
    assert.deepEqual(current!.pages.map((p) => p.title), ["Packing", "Ideas"]);

    const deleted = await call("DELETE", `/api/v1/tasks/${task.id}/pages/${page.id}`);
    assert.equal(deleted.status, 204);
    assert.equal(deleted.text, "");
    current = await getTask(task.id);
    assert.deepEqual(current!.pages.map((p) => p.title), ["Packing"]);

    // Gone: 404.
    assert.equal((await call("DELETE", `/api/v1/tasks/${task.id}/pages/${page.id}`)).status, 404);
    assert.equal((await call("PATCH", `/api/v1/tasks/${task.id}/pages/${page.id}`, { body: { body: "x" } })).status, 404);
  });

  test("unknown task or page is a 404; bad input is a 400", async () => {
    assert.equal((await addPage("no-such-task", { title: "X" })).status, 404);
    const task = await newTask();
    assert.equal((await call("PATCH", `/api/v1/tasks/${task.id}/pages/nope`, { body: { body: "x" } })).status, 404);
    assert.equal((await call("DELETE", `/api/v1/tasks/${task.id}/pages/nope`)).status, 404);
    // A page id from another task of the same account.
    const other = await newTask();
    const page = (await addPage(other.id, { title: "Mine" })).json!.page as TaskPage;
    assert.equal((await call("PATCH", `/api/v1/tasks/${task.id}/pages/${page.id}`, { body: { body: "x" } })).status, 404);
    assert.equal((await call("DELETE", `/api/v1/tasks/${task.id}/pages/${page.id}`)).status, 404);

    assert.equal((await addPage(task.id, { title: "   " })).status, 400);
    assert.equal((await addPage(task.id, { title: "x".repeat(61) })).status, 400);
    assert.equal((await addPage(task.id, { title: "Big", body: "x".repeat(50_001) })).status, 400);
    assert.equal((await addPage(task.id, { title: "Ok", body: "x".repeat(50_000) })).status, 201);
    const okPage = (await getTask(task.id))!.pages[0]!;
    const frac = await call("PATCH", `/api/v1/tasks/${task.id}/pages/${okPage.id}`, { body: { sortOrder: 1.5 } });
    assert.equal(frac.status, 400);
  });

  test("duplicate titles (any case) are a 400, on create and rename", async () => {
    const task = await newTask();
    assert.equal((await addPage(task.id, { title: "Notes 2" })).status, 201);
    const dup = await addPage(task.id, { title: "NOTES 2" });
    assert.equal(dup.status, 400, dup.text);
    assert.match(String(dup.json!.error), /already has a tab/);

    const other = (await addPage(task.id, { title: "Other" })).json!.page as TaskPage;
    const rename = await call("PATCH", `/api/v1/tasks/${task.id}/pages/${other.id}`, { body: { title: "notes 2" } });
    assert.equal(rename.status, 400);
    // Renaming a page to its own title in another case is fine.
    const self = await call("PATCH", `/api/v1/tasks/${task.id}/pages/${other.id}`, { body: { title: "OTHER" } });
    assert.equal(self.status, 200, self.text);

    // Case folds ASCII only, like lower() on COLLATE "C": "Über" and "über" are two tabs,
    // and "ÜBER" is the same as "Über".
    assert.equal((await addPage(task.id, { title: "Über" })).status, 201);
    assert.equal((await addPage(task.id, { title: "über" })).status, 201);
    assert.equal((await addPage(task.id, { title: "ÜBER" })).status, 400);

    // The same title on another task is fine.
    const task2 = await newTask();
    assert.equal((await addPage(task2.id, { title: "Notes 2" })).status, 201);
  });

  test("a task takes 20 tabs; the 21st is a 400", async () => {
    const task = await newTask();
    for (let i = 1; i <= 20; i++) {
      const res = await addPage(task.id, { title: `Tab ${i}` });
      assert.equal(res.status, 201, res.text);
    }
    const res = await addPage(task.id, { title: "Tab 21" });
    assert.equal(res.status, 400);
    assert.match(String(res.json!.error), /at most 20/);
    const current = await getTask(task.id);
    assert.equal(current!.pages.length, 20);
    assert.deepEqual(
      current!.pages.map((p) => p.title),
      Array.from({ length: 20 }, (_, i) => `Tab ${i + 1}`)
    );
  });

  test("another account gets 404 and never sees the pages", async () => {
    const task = await newTask("Owner only");
    const page = (await addPage(task.id, { title: "Secret", body: "hidden" })).json!.page as TaskPage;

    assert.equal((await addPage(task.id, { title: "Intruder" }, secondCookie)).status, 404);
    const patch = await call("PATCH", `/api/v1/tasks/${task.id}/pages/${page.id}`, {
      body: { body: "pwned" },
      cookie: secondCookie,
    });
    assert.equal(patch.status, 404);
    assert.equal((await call("DELETE", `/api/v1/tasks/${task.id}/pages/${page.id}`, { cookie: secondCookie })).status, 404);

    // The second account's own task can't reach the owner's page either.
    const theirs = await newTask("Theirs", secondCookie);
    assert.equal(
      (await call("PATCH", `/api/v1/tasks/${theirs.id}/pages/${page.id}`, { body: { body: "x" }, cookie: secondCookie }))
        .status,
      404
    );
    assert.equal(await getTask(task.id, secondCookie), undefined);

    assert.equal((await getDetail(task.id, secondCookie)).status, 404);
    const mine = (await getDetail(task.id)).task;
    assert.equal(mine!.pages[0]!.body, "hidden");
    assert.equal(mine!.pages.length, 1);
  });

  test("page changes touch updatedAt but leave the task's version alone", async () => {
    const task = await newTask();
    assert.equal(task.version, 1);
    const page = (await addPage(task.id, { title: "A" })).json!.page as TaskPage;
    let t = (await getTask(task.id))!;
    assert.equal(t.version, 1);
    assert.ok(t.updatedAt > task.updatedAt);

    const touched = t.updatedAt;
    await call("PATCH", `/api/v1/tasks/${task.id}/pages/${page.id}`, { body: { body: "b" } });
    t = (await getTask(task.id))!;
    assert.equal(t.version, 1);
    assert.ok(t.updatedAt > touched);
    await call("DELETE", `/api/v1/tasks/${task.id}/pages/${page.id}`);
    assert.equal((await getTask(task.id))!.version, 1);
  });

  test("a task edit with the version read before a tab edit still saves", async () => {
    const task = await newTask("Edit after tab");
    const page = (await addPage(task.id, { title: "Draft" })).json!.page as TaskPage;
    const before = (await getTask(task.id))!.version;
    const edit = await call("PATCH", `/api/v1/tasks/${task.id}/pages/${page.id}`, { body: { body: "typed" } });
    assert.equal(edit.status, 200);
    const res = await call("PATCH", `/api/v1/tasks/${task.id}`, { body: { priority: 2, version: before } });
    assert.equal(res.status, 200, res.text);
    assert.equal((res.json!.task as Task).priority, 2);
    // A real conflict is still one.
    const stale = await call("PATCH", `/api/v1/tasks/${task.id}`, { body: { priority: 1, version: before } });
    assert.equal(stale.status, 409);
  });

  test("lists carry tab titles without text; GET /tasks/:id carries the text", async () => {
    const task = await newTask("Hydrated pages task");
    await addPage(task.id, { title: "One", body: "1" });
    await addPage(task.id, { title: "Two", body: "2" });
    const summaryKeys = ["createdAt", "id", "sortOrder", "title", "updatedAt"];
    const assertSummaries = (t: Task | undefined, where: string) => {
      assert.ok(t, where);
      assert.deepEqual(t.pages.map((p) => p.title), ["One", "Two"], where);
      for (const p of t.pages) assert.deepEqual(Object.keys(p).sort(), summaryKeys, where);
    };

    assertSummaries(await getTask(task.id), "bootstrap");
    const list = await call("GET", "/api/v1/tasks?limit=200");
    assertSummaries((list.json!.tasks as Task[]).find((t) => t.id === task.id), "list");
    const updated = await call("PATCH", `/api/v1/tasks/${task.id}`, { body: { title: "Hydrated pages task 2" } });
    assertSummaries(updated.json!.task as Task, "update");
    const search = await call("GET", "/api/v1/search?q=Hydrated%20pages");
    assertSummaries((search.json!.tasks as Task[]).find((t) => t.id === task.id), "search");

    const detail = await getDetail(task.id);
    assert.equal(detail.status, 200);
    assert.deepEqual(detail.task!.pages.map((p) => [p.title, p.body]), [["One", "1"], ["Two", "2"]]);
    assert.equal(detail.task!.title, "Hydrated pages task 2");
    assert.equal((await getDetail("no-such-task")).status, 404);

    const done = await call("POST", `/api/v1/tasks/${task.id}/complete`);
    assertSummaries(done.json!.task as Task, "complete");
  });

  test("trash keeps pages, restore brings them back, purge and delete cascade", async () => {
    const task = await newTask();
    await addPage(task.id, { title: "Keep me" });

    assert.equal((await call("DELETE", `/api/v1/tasks/${task.id}`)).status, 200);
    // In Trash: no page changes.
    assert.equal((await addPage(task.id, { title: "While trashed" })).status, 404);
    const trash = await call("GET", "/api/v1/tasks?view=trash&limit=200");
    assert.equal((trash.json!.tasks as Task[]).find((t) => t.id === task.id)!.pages.length, 1);

    const restored = await call("POST", `/api/v1/tasks/${task.id}/restore`);
    assert.deepEqual((restored.json!.task as Task).pages.map((p) => p.title), ["Keep me"]);

    assert.equal((await call("DELETE", `/api/v1/tasks/${task.id}/permanent`)).status, 200);
    const left = await db.execute(sql`SELECT count(*)::int AS n FROM task_pages WHERE task_id = ${task.id}`);
    assert.equal((left.rows[0] as { n: number }).n, 0);

    // A subtask's pages go with its parent.
    const parent = await newTask("Parent");
    const child = await call("POST", "/api/v1/tasks", { body: { title: "Child", parentTaskId: parent.id, categoryId: null } });
    const childId = (child.json!.task as Task).id;
    await addPage(childId, { title: "Child tab" });
    await call("DELETE", `/api/v1/tasks/${parent.id}/permanent`);
    const childLeft = await db.execute(sql`SELECT count(*)::int AS n FROM task_pages WHERE task_id = ${childId}`);
    assert.equal((childLeft.rows[0] as { n: number }).n, 0);
  });

  test("a recurring task's next copy keeps the tabs", async () => {
    const res = await call("POST", "/api/v1/tasks", {
      body: {
        title: "Weekly review",
        categoryId: null,
        scheduledDate: "2026-01-05",
        recurrenceRule: JSON.stringify({ freq: "weekly", interval: 1, mode: "scheduled" }),
      },
    });
    const task = res.json!.task as Task;
    await addPage(task.id, { title: "Checklist", body: "- [ ] inbox zero" });
    const done = await call("POST", `/api/v1/tasks/${task.id}/complete?today=2026-01-05`);
    const next = done.json!.nextOccurrence as Task;
    assert.ok(next);
    const nextDetail = (await getDetail(next.id)).task!;
    assert.deepEqual(nextDetail.pages.map((p) => [p.title, p.body]), [["Checklist", "- [ ] inbox zero"]]);
    // Copies, not the same rows.
    assert.notEqual(next.pages[0]!.id, (done.json!.task as Task).pages[0]!.id);
  });

  test("page writes replay with an idempotency key", async () => {
    const task = await newTask();
    const key = `page-${crypto.randomUUID()}`;
    const first = await call("POST", `/api/v1/tasks/${task.id}/pages`, {
      body: { title: "Once" },
      headers: { "X-Idempotency-Key": key },
    });
    assert.equal(first.status, 201);
    const again = await call("POST", `/api/v1/tasks/${task.id}/pages`, {
      body: { title: "Once" },
      headers: { "X-Idempotency-Key": key },
    });
    assert.equal(again.status, 201);
    assert.equal(again.headers.get("X-Idempotency-Replayed"), "true");
    assert.deepEqual(again.json, first.json);
    assert.equal((await getTask(task.id))!.pages.length, 1);

    const page = first.json!.page as TaskPage;
    const delKey = `page-del-${crypto.randomUUID()}`;
    const del = await call("DELETE", `/api/v1/tasks/${task.id}/pages/${page.id}`, { headers: { "X-Idempotency-Key": delKey } });
    assert.equal(del.status, 204);
    const delAgain = await call("DELETE", `/api/v1/tasks/${task.id}/pages/${page.id}`, {
      headers: { "X-Idempotency-Key": delKey },
    });
    assert.equal(delAgain.status, 204);
    assert.equal(delAgain.headers.get("X-Idempotency-Replayed"), "true");
  });

  test("export carries pages and import brings them back", async () => {
    const task = await newTask("Exported with tabs");
    await addPage(task.id, { title: "Spec", body: "## Spec" });
    const exported = await call("GET", "/api/v1/export");
    const data = JSON.parse(exported.text) as { tasks: (Task & { userId?: string })[] };
    const row = data.tasks.find((t) => t.id === task.id)!;
    assert.deepEqual(row.pages.map((p) => p.title), ["Spec"]);

    // Into the second account (no such title there yet).
    const res = await call("POST", "/api/v1/import", {
      cookie: secondCookie,
      body: { dryRun: false, tasks: [{ title: row.title, pages: row.pages }] },
    });
    assert.equal(res.status, 200, res.text);
    const boot = await call("GET", "/api/v1/bootstrap", { cookie: secondCookie });
    const imported = (boot.json!.tasks as Task[]).find((t) => t.title === "Exported with tabs");
    const importedDetail = (await getDetail(imported!.id, secondCookie)).task!;
    assert.deepEqual(importedDetail.pages.map((p) => [p.title, p.body]), [["Spec", "## Spec"]]);
  });

  test("MCP: get_task returns pages; add_task_page and update_task_page", async () => {
    const created = await call("POST", "/api/v1/tokens", { body: { name: "pages", scopes: "tasks:read tasks:write" } });
    assert.equal(created.status, 201, created.text);
    const token = created.json!.plaintext as string;
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const res = await app.request(
        "/mcp",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        },
        env
      );
      const json = (await res.json()) as { result?: { isError?: boolean; content: { text: string }[] } };
      return { isError: !!json.result?.isError, text: json.result?.content[0]?.text ?? "" };
    };

    const task = await newTask("MCP task");
    const add = await rpc("add_task_page", { task: task.id, title: "Plan", body: "# Plan" });
    assert.equal(add.isError, false, add.text);
    const upd = await rpc("update_task_page", { task: task.id, page: "plan", body: "# Plan v2" });
    assert.equal(upd.isError, false, upd.text);
    assert.equal((JSON.parse(upd.text) as TaskPage).body, "# Plan v2");

    const got = await rpc("get_task", { id: task.id });
    assert.equal(got.isError, false, got.text);
    const t = JSON.parse(got.text) as TaskDetail;
    assert.deepEqual(t.pages.map((p) => [p.title, p.body]), [["Plan", "# Plan v2"]]);

    const dup = await rpc("add_task_page", { task: task.id, title: "PLAN", body: "x" });
    assert.equal(dup.isError, true);
    // Found by title the way the index compares them (ASCII case only).
    await rpc("add_task_page", { task: task.id, title: "Über", body: "upper" });
    await rpc("add_task_page", { task: task.id, title: "über", body: "lower" });
    const byFold = await rpc("update_task_page", { task: task.id, page: "ÜBER", body: "upper 2" });
    assert.equal(byFold.isError, false, byFold.text);
    assert.equal((JSON.parse(byFold.text) as TaskPage).title, "Über");
    const exact = await rpc("update_task_page", { task: task.id, page: "über", body: "lower 2" });
    assert.equal((JSON.parse(exact.text) as TaskPage).title, "über");

    const missing = await rpc("update_task_page", { task: task.id, page: "nope", body: "x" });
    assert.equal(missing.isError, true);
  });
});
