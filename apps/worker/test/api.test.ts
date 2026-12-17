/**
 * The main API through the app, against a real Postgres: same-origin checks
 * on cookie-signed writes, idempotency replay, report updates.
 *
 *   TEST_DATABASE_URL=postgres://...@localhost:5491/orbit_test pnpm --filter @orbit/worker test
 *
 * The database is migrated and rows are added to it: never point this at real data.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { createApp } from "../src/app";
import { createDb, createPool } from "../src/db/client";
import type { Env } from "../src/env";
import { runMigrations } from "../src/migrate";
import { signSessionToken } from "../src/middleware/auth";
import { AiLimiter, memoryUsageStore, resetSharedAiLimiter } from "../src/middleware/ai-limit";

// AI limits count in memory here (fresh per file); ai-limit.test.ts covers the limits and the Postgres store.
resetSharedAiLimiter(new AiLimiter({ store: memoryUsageStore() }));

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://orbit.test";
const OWNER = "api-owner@example.com";
const SECOND = "api-second@example.com";

const skip = !DATABASE_URL && "TEST_DATABASE_URL is not set";

describe("api", { skip }, () => {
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

  /**
   * One request. `origin: true` (the default) sends Origin: APP_URL like the
   * web app; false sends none. `cookie: false` sends no session.
   */
  async function call(
    method: string,
    path: string,
    opts: {
      body?: unknown;
      raw?: BodyInit;
      headers?: Record<string, string>;
      origin?: boolean | string;
      cookie?: string | false;
      envOverride?: Env;
    } = {}
  ) {
    const headers: Record<string, string> = {};
    const origin = opts.origin ?? true;
    if (origin) headers.Origin = origin === true ? ORIGIN : origin;
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    const cookie = opts.cookie ?? ownerCookie;
    if (cookie) headers.Cookie = `orbit_session=${cookie}`;
    Object.assign(headers, opts.headers);
    const body = opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body));
    const res = await app.request(path, { method, headers, body }, opts.envOverride ?? env);
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {}
    return { status: res.status, json, text, headers: res.headers };
  }

  async function newTask(title = "Task") {
    const res = await call("POST", "/api/v1/tasks", { body: { title, categoryId: null } });
    assert.equal(res.status, 201, res.text);
    return (res.json!.task as { id: string }).id;
  }

  before(async () => {
    await runMigrations(DATABASE_URL!, undefined, () => {});
    ownerCookie = await signSessionToken({ accounts: [{ email: OWNER }], active: OWNER }, env.SESSION_SECRET);
  });

  after(async () => {
    await pool.end();
  });

  describe("same-origin checks on cookie-signed writes", () => {
    test("a write needs our Origin or Sec-Fetch-Site: same-origin", async () => {
      assert.equal((await call("POST", "/api/v1/tasks", { body: { title: "a" }, origin: false })).status, 403);
      assert.equal((await call("POST", "/api/v1/tasks", { body: { title: "a", categoryId: null } })).status, 201);
      const sameOrigin = await call("POST", "/api/v1/tasks", {
        body: { title: "b", categoryId: null },
        origin: false,
        headers: { "Sec-Fetch-Site": "same-origin" },
      });
      assert.equal(sameOrigin.status, 201);
    });

    test("a sibling subdomain, another scheme or another port is refused", async () => {
      for (const origin of ["https://evil.orbit.test", "http://orbit.test", "https://orbit.test:8443", "null"]) {
        const res = await call("POST", "/api/v1/tasks", { body: { title: "x" }, origin });
        assert.equal(res.status, 403, origin);
      }
      const sameSite = await call("POST", "/api/v1/tasks", {
        body: { title: "x" },
        headers: { "Sec-Fetch-Site": "same-site" },
      });
      assert.equal(sameSite.status, 403);
      // The Host is matched with APP_URL's scheme: http on an https app is someone else.
      const host = await call("POST", "/api/v1/tasks", {
        body: { title: "x" },
        origin: "http://orbit.internal",
        headers: { Host: "orbit.internal" },
      });
      assert.equal(host.status, 403);
      const hostOk = await call("POST", "/api/v1/tasks", {
        body: { title: "x", categoryId: null },
        origin: "https://orbit.internal",
        headers: { Host: "orbit.internal" },
      });
      assert.equal(hostOk.status, 201);
    });

    test("report files accept any type; only images and PDFs are shown inline", async () => {
      const store = new Map<string, { bytes: Uint8Array; contentType: string }>();
      const FILES = {
        async put(key: string, bytes: Uint8Array, o: { contentType: string }) {
          store.set(key, { bytes, contentType: o.contentType });
        },
        async get(key: string) {
          const f = store.get(key);
          if (!f) return null;
          return { body: new Response(f.bytes as Uint8Array<ArrayBuffer>).body!, size: f.bytes.length, contentType: f.contentType };
        },
      };
      const withFiles = { ...env, FILES } as Env;
      const upload = async (name: string, type: string, bytes: Uint8Array<ArrayBuffer> | string) => {
        const form = new FormData();
        form.set("file", new File([bytes], name, { type }));
        return call("POST", "/api/v1/reports/files", { raw: form, envOverride: withFiles });
      };
      const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

      const sheet = await upload("stock.xlsx", xlsxType, new Uint8Array([0x50, 0x4b, 3, 4, 1, 2]));
      assert.equal(sheet.status, 201, sheet.text);
      assert.equal(sheet.json!.contentType, xlsxType);
      assert.match(String(sheet.json!.markdown), /^\[stock\.xlsx\]\(/); // a link, not an image
      const got = await call("GET", String(sheet.json!.url), { envOverride: withFiles });
      assert.equal(got.status, 200);
      assert.match(got.headers.get("Content-Disposition") ?? "", /^attachment;/);

      // HTML is stored but only ever downloaded, sandboxed.
      const html = await upload("page.html", "text/html", "<script>alert(1)</script>");
      assert.equal(html.status, 201, html.text);
      const page = await call("GET", String(html.json!.url), { envOverride: withFiles });
      assert.match(page.headers.get("Content-Disposition") ?? "", /^attachment;/);
      assert.match(page.headers.get("Content-Security-Policy") ?? "", /sandbox/);
      assert.equal(page.headers.get("X-Content-Type-Options"), "nosniff");

      // A type the browser left empty becomes a plain download.
      const blank = await upload("notes.bin", "", "data");
      assert.equal(blank.status, 201, blank.text);
      assert.equal(blank.json!.contentType, "application/octet-stream");

      // Inline types must really be what they claim.
      assert.equal((await upload("fake.png", "image/png", "not a png")).status, 415);
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
      const shot = await upload("shot.png", "image/png", png);
      assert.equal(shot.status, 201, shot.text);
      assert.match(String(shot.json!.markdown), /^!\[shot\.png\]\(/);
      const img = await call("GET", String(shot.json!.url), { envOverride: withFiles });
      assert.match(img.headers.get("Content-Disposition") ?? "", /^inline;/);

      assert.equal((await upload("empty.csv", "text/csv", "")).status, 400);
    });

    test("simple cross-site requests are refused on every cookie route", async () => {
      const id = await newTask();
      const evil = "https://evil.example";
      // Bodyless POST.
      assert.equal((await call("POST", `/api/v1/tasks/${id}/complete`, { origin: evil })).status, 403);
      assert.equal((await call("DELETE", `/api/v1/tasks/${id}`, { origin: false })).status, 403);
      // text/plain JSON to the assistant.
      const plain = await call("POST", "/api/v1/assistant/command", {
        origin: evil,
        raw: JSON.stringify({ text: "add milk", today: "2026-01-01" }),
        headers: { "Content-Type": "text/plain" },
      });
      assert.equal(plain.status, 403);
      // Multipart to attachments and reports.
      const form = new FormData();
      form.set("file", new File(["hi"], "a.txt", { type: "text/plain" }));
      assert.equal((await call("POST", "/api/v1/attachments", { origin: evil, raw: form })).status, 403);
      const form2 = new FormData();
      form2.set("file", new File(["hi"], "a.png", { type: "image/png" }));
      assert.equal((await call("POST", "/api/v1/reports/files", { origin: evil, raw: form2 })).status, 403);
      // Untouched by any of it.
      const completedIds = async () => {
        const res = await call("GET", "/api/v1/tasks?view=completed&limit=200", { origin: false });
        assert.equal(res.status, 200);
        return (res.json!.tasks as { id: string }[]).map((t) => t.id);
      };
      assert.ok(!(await completedIds()).includes(id));
      // And from our own page the bodyless POST works.
      assert.equal((await call("POST", `/api/v1/tasks/${id}/complete`)).status, 200);
      assert.ok((await completedIds()).includes(id));
    });

    test("reads need no Origin", async () => {
      assert.equal((await call("GET", "/api/v1/tasks", { origin: false })).status, 200);
      assert.equal((await call("GET", "/auth/me", { origin: false })).status, 200);
    });

    test("the dev bypass still needs our origin for writes", async () => {
      const dev = { ...env, APP_URL: "http://localhost:5999", DEV_BYPASS_AUTH: "true" };
      const opts = { envOverride: dev, cookie: false as const };
      assert.equal((await call("POST", "/api/v1/tasks", { ...opts, body: { title: "d" }, origin: false })).status, 403);
      const ok = await call("POST", "/api/v1/tasks", {
        ...opts,
        body: { title: "d", categoryId: null },
        origin: "http://localhost:5999",
      });
      assert.equal(ok.status, 201, ok.text);
    });

    test("API tokens on the reports API need no Origin", async () => {
      const created = await call("POST", "/api/v1/tokens", { body: { name: "ci", scopes: "reports:read reports:write" } });
      assert.equal(created.status, 201, created.text);
      const token = created.json!.plaintext as string;
      const res = await call("POST", "/api/v1/reports", {
        origin: false,
        cookie: false,
        body: { type: "bug", title: "From a token" },
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 201, res.text);
      // The cookie path on the same route is checked.
      assert.equal((await call("POST", "/api/v1/reports", { origin: false, body: { type: "bug", title: "x" } })).status, 403);
    });

    test("sign out and switch keep their own check", async () => {
      assert.equal((await call("POST", "/auth/switch", { origin: false, body: { email: OWNER } })).status, 403);
      assert.equal((await call("POST", "/auth/logout", { origin: "https://evil.example" })).status, 403);
      assert.equal((await call("POST", "/auth/switch", { body: { email: OWNER } })).status, 200);
    });
  });

  describe("idempotency", () => {
    async function newReport(title = "Report") {
      const res = await call("POST", "/api/v1/reports", { body: { type: "bug", title } });
      assert.equal(res.status, 201, res.text);
      return (res.json!.report as { id: string }).id;
    }

    test("a stored 204 replays as an empty 204", async () => {
      const id = await newReport();
      const key = `del-${crypto.randomUUID()}`;
      const first = await call("DELETE", `/api/v1/reports/${id}`, { headers: { "X-Idempotency-Key": key } });
      assert.equal(first.status, 204, first.text);
      const again = await call("DELETE", `/api/v1/reports/${id}`, { headers: { "X-Idempotency-Key": key } });
      assert.equal(again.status, 204, again.text);
      assert.equal(again.text, "");
      assert.equal(again.headers.get("X-Idempotency-Replayed"), "true");
      assert.equal(again.headers.get("Content-Type"), null);
    });

    test("a stored 201 replays with its body", async () => {
      const key = `create-${crypto.randomUUID()}`;
      const headers = { "X-Idempotency-Key": key };
      const first = await call("POST", "/api/v1/tasks", { body: { title: "once", categoryId: null }, headers });
      assert.equal(first.status, 201);
      const again = await call("POST", "/api/v1/tasks", { body: { title: "once", categoryId: null }, headers });
      assert.equal(again.status, 201);
      assert.equal(again.headers.get("X-Idempotency-Replayed"), "true");
      assert.deepEqual(again.json, first.json);
    });

    test("a key reused on another request is refused, not replayed", async () => {
      const key = `reuse-${crypto.randomUUID()}`;
      const headers = { "X-Idempotency-Key": key };
      const created = await call("POST", "/api/v1/tasks", { body: { title: "first", categoryId: null }, headers });
      assert.equal(created.status, 201);
      const id = (created.json!.task as { id: string }).id;
      const otherPath = await call("POST", `/api/v1/tasks/${id}/complete`, { headers });
      assert.equal(otherPath.status, 409);
      assert.deepEqual(otherPath.json, { error: "This X-Idempotency-Key was already used for a different request." });
      const otherMethod = await call("PATCH", "/api/v1/tasks", { body: { title: "x" }, headers });
      assert.equal(otherMethod.status, 409);
    });

    test("API tokens and browser sessions keep separate keys", async () => {
      const token = async (name: string) => {
        const res = await call("POST", "/api/v1/tokens", { body: { name, scopes: "reports:read reports:write" } });
        assert.equal(res.status, 201, res.text);
        return res.json!.plaintext as string;
      };
      const [a, b] = [await token("a"), await token("b")];
      const key = `shared-${crypto.randomUUID()}`;
      const create = (title: string, auth?: string) =>
        call("POST", "/api/v1/reports", {
          body: { type: "bug", title },
          headers: { "X-Idempotency-Key": key, ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
          ...(auth ? { cookie: false as const, origin: false } : {}),
        });
      const bySession = await create("session");
      const byA = await create("token a", a);
      const byB = await create("token b", b);
      for (const res of [bySession, byA, byB]) {
        assert.equal(res.status, 201, res.text);
        assert.equal(res.headers.get("X-Idempotency-Replayed"), null);
      }
      const titles = [bySession, byA, byB].map((r) => (r.json!.report as { title: string }).title);
      assert.deepEqual(titles, ["session", "token a", "token b"]);
      // Each caller's retry gets its own answer back.
      const retryA = await create("token a again", a);
      assert.equal(retryA.headers.get("X-Idempotency-Replayed"), "true");
      assert.equal((retryA.json!.report as { title: string }).title, "token a");
      const retrySession = await create("session again");
      assert.equal(retrySession.headers.get("X-Idempotency-Replayed"), "true");
      assert.equal((retrySession.json!.report as { title: string }).title, "session");
      // A session can't name a token's stored key.
      const sneaky = await call("POST", "/api/v1/reports", {
        body: { type: "bug", title: "x" },
        headers: { "X-Idempotency-Key": `token:whatever:${key}` },
      });
      assert.equal(sneaky.status, 400);
    });
  });

  describe("report updates", () => {
    async function newReport(title = "Report") {
      const res = await call("POST", "/api/v1/reports", { body: { type: "bug", title } });
      assert.equal(res.status, 201, res.text);
      return res.json!.report as { id: string; number: number };
    }

    test("parallel status changes put one event on the timeline", async () => {
      const { id } = await newReport("Race");
      const results = await Promise.all(
        Array.from({ length: 10 }, () => call("PATCH", `/api/v1/reports/${id}`, { body: { status: "in_progress" } }))
      );
      for (const r of results) assert.equal(r.status, 200, r.text);
      const { rows } = await db.execute(
        sql`SELECT status FROM report_status_events WHERE report_id = ${id} ORDER BY at, seq`
      );
      assert.deepEqual(
        (rows as { status: string }[]).map((r) => r.status),
        ["new", "in_progress"]
      );
    });

    test("a pinned page that isn't one of the report's is a 400", async () => {
      const a = await newReport("A");
      const b = await newReport("B");
      const page = await call("POST", `/api/v1/reports/${b.id}/pages`, { body: { title: "Proof" } });
      assert.equal(page.status, 201, page.text);
      const pageId = (page.json!.page as { id: string }).id;
      const res = await call("PATCH", `/api/v1/reports/${a.id}`, { body: { pinnedPageId: pageId } });
      assert.equal(res.status, 400, res.text);
      const ok = await call("PATCH", `/api/v1/reports/${b.id}`, { body: { pinnedPageId: "proof" } });
      assert.equal(ok.status, 200, ok.text);
      assert.equal((ok.json!.report as { pinnedPageId: string }).pinnedPageId, pageId);
    });

    test("an API token can't show a hidden report, and a move into a public project arrives hidden", async () => {
      const created = await call("POST", "/api/v1/tokens", { body: { name: "vis", scopes: "reports:read reports:write" } });
      const token = created.json!.plaintext as string;
      const asToken = (method: string, path: string, body?: unknown) =>
        call(method, path, { body, cookie: false, origin: false, headers: { Authorization: `Bearer ${token}` } });

      const project = await call("POST", "/api/v1/reports/projects", { body: { name: `Public ${crypto.randomUUID()}`, isPublic: true } });
      assert.equal(project.status, 201, project.text);
      const projectId = (project.json!.project as { id: string }).id;

      const hidden = await newReport("Hidden");
      const refused = await asToken("PATCH", `/api/v1/reports/${hidden.id}`, { hiddenFromPublic: false });
      assert.equal(refused.status, 403, refused.text);

      const made = await asToken("POST", "/api/v1/reports", { type: "bug", title: "Visible", hiddenFromPublic: false });
      assert.equal(made.status, 201, made.text);
      const visibleId = (made.json!.report as { id: string }).id;
      const moved = await asToken("PATCH", `/api/v1/reports/${visibleId}`, { project: projectId, hiddenFromPublic: false });
      assert.equal(moved.status, 200, moved.text);
      assert.equal((moved.json!.report as { hiddenFromPublic: boolean }).hiddenFromPublic, true);

      // A person can.
      const shown = await call("PATCH", `/api/v1/reports/${hidden.id}`, { body: { hiddenFromPublic: false } });
      assert.equal(shown.status, 200, shown.text);
      assert.equal((shown.json!.report as { hiddenFromPublic: boolean }).hiddenFromPublic, false);
    });
  });

  describe("NUL characters", () => {
    test("are stripped from JSON strings", async () => {
      const res = await call("POST", "/api/v1/tasks", {
        raw: '{"title":"mi\\u0000lk","categoryId":null}',
        headers: { "Content-Type": "application/json" },
      });
      assert.equal(res.status, 201, res.text);
      assert.equal((res.json!.task as { title: string }).title, "milk");
    });

    test("are stripped from JSON sent as text/plain or with no Content-Type", async () => {
      const body = `{"email":"${OWNER.replace("@", "\\u0000@")}"}`;
      const plain = await call("POST", "/auth/switch", { raw: body, headers: { "Content-Type": "text/plain" } });
      assert.equal(plain.status, 200, plain.text);
      // A byte body gets no Content-Type from fetch.
      const untyped = await call("POST", "/auth/switch", { raw: new TextEncoder().encode(body) });
      assert.equal(untyped.status, 200, untyped.text);
    });

    test("in a key, the request is refused", async () => {
      const res = await call("POST", "/api/v1/tasks", {
        raw: '{"title":"x","a\\u0000b":1}',
        headers: { "Content-Type": "application/json" },
      });
      assert.equal(res.status, 400);
      assert.deepEqual(res.json, { error: "The request contains a NUL character." });
    });

    test("invalid JSON still gets the route's own 400", async () => {
      const res = await call("POST", "/auth/switch", {
        raw: '{"email":"x\\u0000"',
        headers: { "Content-Type": "application/json" },
      });
      assert.equal(res.status, 400);
      assert.deepEqual(res.json, { error: "Send the email of the account to switch to." });
    });

    test("the workspace import (over 1 MB) is cleaned after sign-in", async () => {
      const name = `Imported ${crypto.randomUUID().slice(0, 8)}`;
      const raw = JSON.stringify({ dryRun: false, projects: [{ name: name.replace(" ", "\u0000 ") }] });
      const res = await call("POST", "/api/v1/import", { raw, headers: { "Content-Type": "application/json" } });
      assert.equal(res.status, 200, res.text);
      const projects = await call("GET", "/api/v1/projects", { origin: false });
      assert.ok((projects.json!.projects as { name: string }[]).some((p) => p.name === name));
      const key = await call("POST", "/api/v1/import", {
        raw: '{"dryRun":true,"a\\u0000":1}',
        headers: { "Content-Type": "application/json" },
      });
      assert.equal(key.status, 400);
    });
  });
});
