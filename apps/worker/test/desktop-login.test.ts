/**
 * Native GPUI desktop sign-in (/auth/desktop) and task conflict/history checks
 * against Postgres.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app";
import { createDb, createPool } from "../src/db/client";
import type { Env } from "../src/env";
import { runMigrations } from "../src/migrate";
import { signSessionToken } from "../src/middleware/auth";
import { desktopCallback, desktopFlow } from "../src/routes/desktop-login";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://orbit.test";
const OWNER = "gpui-owner@example.com";

const skip = !DATABASE_URL && "TEST_DATABASE_URL is not set";

async function sha256Hex(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

describe("native desktop sign-in and task conflicts", { skip }, () => {
  const pool = createPool(DATABASE_URL ?? "postgres://unused");
  const db = createDb(pool);
  const app = createApp();
  const env: Env = {
    DB: db,
    APP_URL: ORIGIN,
    OWNER_EMAIL: OWNER,
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    SESSION_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
  };
  let ownerCookie = "";

  before(async () => {
    await runMigrations(DATABASE_URL!, undefined, () => {});
    ownerCookie = await signSessionToken({ accounts: [{ email: OWNER }], active: OWNER }, env.SESSION_SECRET);
  });

  after(async () => {
    await pool.end();
  });

  test("GET /auth/desktop reports protocol 1 after migration 0004", async () => {
    const res = await app.request("/auth/desktop", { method: "GET" }, env);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { protocol: 1 });
  });

  test("POST /auth/desktop verifies PKCE proof, does not burn on wrong verifier, and is single-use", async () => {
    const verifier = "a".repeat(64);
    const wrongVerifier = "b".repeat(64);
    const challenge = await sha256Hex(verifier);
    const nonce = "c".repeat(32);
    const flow = desktopFlow("43123", nonce, challenge);
    assert.ok(flow);

    const redirectUrl = await desktopCallback(db, flow, { email: OWNER, name: "Owner" });
    const parsed = new URL(redirectUrl);
    assert.equal(parsed.origin, "http://127.0.0.1:43123");
    assert.equal(parsed.searchParams.get("state"), nonce);
    const code = parsed.searchParams.get("code") ?? "";
    assert.equal(code.length, 64);

    // Wrong verifier fails with 401 and must not consume the code
    const bad = await app.request(
      "/auth/desktop",
      {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/json" },
        body: JSON.stringify({ code, verifier: wrongVerifier }),
      },
      env
    );
    assert.equal(bad.status, 401);

    // Correct verifier succeeds and returns session cookie
    const ok = await app.request(
      "/auth/desktop",
      {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/json" },
        body: JSON.stringify({ code, verifier }),
      },
      env
    );
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as { ok: boolean; user: { email: string } };
    assert.equal(body.ok, true);
    assert.equal(body.user.email, OWNER);
    assert.ok((ok.headers.get("set-cookie") ?? "").includes("orbit_session="));

    // Replay is rejected
    const replay = await app.request(
      "/auth/desktop",
      {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/json" },
        body: JSON.stringify({ code, verifier }),
      },
      env
    );
    assert.equal(replay.status, 401);
  });

  test("stale task version update fails with 409 and completed project filter returns only completed tasks", async () => {
    const headers = {
      Origin: ORIGIN,
      Cookie: `orbit_session=${ownerCookie}`,
      "Content-Type": "application/json",
    };
    const projRes = await app.request(
      "/api/v1/projects",
      { method: "POST", headers, body: JSON.stringify({ name: `GPUI Proj ${Date.now()}` }) },
      env
    );
    assert.equal(projRes.status, 201);
    const projectId = ((await projRes.json()) as { project: { id: string } }).project.id;

    const taskRes = await app.request(
      "/api/v1/tasks",
      { method: "POST", headers, body: JSON.stringify({ title: "GPUI sync note", projectId, categoryId: null }) },
      env
    );
    assert.equal(taskRes.status, 201);
    const task = ((await taskRes.json()) as { task: { id: string; version: number } }).task;

    // First update advances version to 2
    const u1 = await app.request(
      `/api/v1/tasks/${task.id}`,
      { method: "PATCH", headers, body: JSON.stringify({ description: "v2", version: task.version }) },
      env
    );
    assert.equal(u1.status, 200);

    // Stale version fails with 409
    const stale = await app.request(
      `/api/v1/tasks/${task.id}`,
      { method: "PATCH", headers, body: JSON.stringify({ description: "stale", version: task.version }) },
      env
    );
    assert.equal(stale.status, 409);

    // Completed view for project excludes open tasks, includes completed ones
    const beforeComplete = await app.request(
      `/api/v1/tasks?view=completed&projectId=${encodeURIComponent(projectId)}`,
      { method: "GET", headers },
      env
    );
    assert.equal(beforeComplete.status, 200);
    assert.equal(((await beforeComplete.json()) as { tasks: unknown[] }).tasks.length, 0);

    await app.request(`/api/v1/tasks/${task.id}/complete`, { method: "POST", headers }, env);
    const afterComplete = await app.request(
      `/api/v1/tasks?view=completed&projectId=${encodeURIComponent(projectId)}`,
      { method: "GET", headers },
      env
    );
    assert.equal(afterComplete.status, 200);
    assert.equal(((await afterComplete.json()) as { tasks: unknown[] }).tasks.length, 1);
  });
});
