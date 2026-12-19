import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app";
import type { Env } from "../src/env";
import { SESSION_HEADER, SESSION_RENEW_HEADER, signSessionToken } from "../src/middleware/auth";
import { AiLimiter, memoryUsageStore, resetSharedAiLimiter } from "../src/middleware/ai-limit";

resetSharedAiLimiter(new AiLimiter({ store: memoryUsageStore() }));
import {
  MOBILE_CALLBACK_URL,
  desktopFromState,
  mobileFlow,
  nativeCancelUrl,
  nativeRetryHref,
} from "../src/routes/desktop-login";

const ORIGIN = "https://orbit.test";
const OWNER = "owner@example.com";
const SECOND = "member@example.com";
const SECRET = "test-secret-0123456789abcdef0123456789abcdef";

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as Env["DB"],
    APP_URL: ORIGIN,
    OWNER_EMAIL: OWNER,
    ALLOWED_EMAILS: `${OWNER},${SECOND}`,
    GOOGLE_CLIENT_ID: "test-client-id",
    GOOGLE_CLIENT_SECRET: "test-client-secret",
    SESSION_SECRET: SECRET,
    ...overrides,
  };
}

describe("mobile auth flow helpers", () => {
  test("parses mobile state and builds orbit:// callback URLs", () => {
    const nonce = "a".repeat(32);
    const challenge = "b".repeat(64);
    const flow = mobileFlow(nonce, challenge);
    assert.ok(flow);
    assert.equal(flow.kind, "mobile");

    const parsed = desktopFromState(`uuid-123.mobile.${nonce}.${challenge}`);
    assert.deepEqual(parsed, flow);
    assert.equal(nativeCancelUrl(flow), `${MOBILE_CALLBACK_URL}?state=${nonce}&error=cancelled`);
    assert.equal(nativeRetryHref(flow), `/auth/google?mobile=1&nonce=${nonce}&challenge=${challenge}`);
  });

  test("rejects malformed mobile nonce or challenge", () => {
    assert.equal(mobileFlow("short", "b".repeat(64)), null);
    assert.equal(mobileFlow("a".repeat(32), "not-hex"), null);
  });
});

describe("mobile X-Orbit-Session authentication", () => {
  const app = createApp();

  test("GET /auth/google?mobile=1 sets OAuth state cookie and redirects to Google", async () => {
    const nonce = "c".repeat(32);
    const challenge = "d".repeat(64);
    const res = await app.request(
      `/auth/google?mobile=1&nonce=${nonce}&challenge=${challenge}`,
      { method: "GET" },
      makeEnv()
    );
    assert.equal(res.status, 302);
    const location = res.headers.get("location") ?? "";
    assert.ok(location.startsWith("https://accounts.google.com/o/oauth2/v2/auth?"));
    assert.ok(location.includes(`.mobile.${nonce}.${challenge}`));
    assert.ok((res.headers.get("set-cookie") ?? "").includes("orbit_oauth_state="));

    const bad = await app.request("/auth/google?mobile=1&nonce=bad&challenge=bad", { method: "GET" }, makeEnv());
    assert.equal(bad.status, 400);
  });

  test("X-Orbit-Session authenticates /auth/me, /auth/switch, and /auth/logout without Origin header", async () => {
    const env = makeEnv();
    const token = await signSessionToken(
      {
        accounts: [
          { email: OWNER, name: "Owner" },
          { email: SECOND, name: "Member" },
        ],
        active: OWNER,
      },
      SECRET
    );

    const meRes = await app.request("/auth/me", { headers: { [SESSION_HEADER]: token } }, env);
    assert.equal(meRes.status, 200);
    const me = (await meRes.json()) as { user: { email: string }; accounts: Array<{ email: string }> };
    assert.equal(me.user.email, OWNER);
    assert.equal(me.accounts.length, 2);

    // Switch active account without Origin header
    const switchRes = await app.request(
      "/auth/switch",
      {
        method: "POST",
        headers: { [SESSION_HEADER]: token, "Content-Type": "application/json" },
        body: JSON.stringify({ email: SECOND }),
      },
      env
    );
    assert.equal(switchRes.status, 200);
    const switched = (await switchRes.json()) as { ok: boolean; token?: string; user: { email: string } };
    assert.equal(switched.ok, true);
    assert.equal(switched.user.email, SECOND);
    assert.ok(switched.token);
    assert.equal(switchRes.headers.get(SESSION_RENEW_HEADER), switched.token);

    // Logout removes only active account and returns a new token for the remaining one
    const logoutRes = await app.request(
      "/auth/logout",
      {
        method: "POST",
        headers: { [SESSION_HEADER]: switched.token!, "Content-Type": "application/json" },
        body: JSON.stringify({ all: false }),
      },
      env
    );
    assert.equal(logoutRes.status, 200);
    const afterLogout = (await logoutRes.json()) as {
      ok: boolean;
      token: string | null;
      user: { email: string } | null;
      accounts: Array<{ email: string }>;
    };
    assert.equal(afterLogout.user?.email, OWNER);
    assert.equal(afterLogout.accounts.length, 1);
    assert.ok(afterLogout.token);
  });

  test("X-Orbit-Session is rejected when tampered and never collides with Bearer API token routes", async () => {
    const env = makeEnv();
    const badRes = await app.request("/auth/me", { headers: { [SESSION_HEADER]: "tampered.token" } }, env);
    assert.equal(badRes.status, 401);

    // Valid X-Orbit-Session passes personOnly on /api/v1/reports/compose (fails on missing AI provider = 503, not 403/401)
    const token = await signSessionToken({ accounts: [{ email: OWNER }], active: OWNER }, SECRET);
    const composeRes = await app.request(
      "/api/v1/reports/compose",
      {
        method: "POST",
        headers: { [SESSION_HEADER]: token, "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "report", type: "bug", text: "Crash on tap" }),
      },
      env
    );
    assert.equal(composeRes.status, 503);
  });

  test("POST /auth/mobile/dev only works when DEV_BYPASS_AUTH is enabled", async () => {
    const prodRes = await app.request("/auth/mobile/dev", { method: "POST" }, makeEnv());
    assert.equal(prodRes.status, 404);

    const devRes = await app.request(
      "/auth/mobile/dev",
      { method: "POST" },
      makeEnv({ APP_URL: "http://localhost:8787", DEV_BYPASS_AUTH: "true" })
    );
    assert.equal(devRes.status, 200);
    const body = (await devRes.json()) as { ok: boolean; token: string; user: { email: string }; accounts: unknown[] };
    assert.equal(body.ok, true);
    assert.ok(body.token);
    assert.equal(body.accounts.length, 2);
  });
});
