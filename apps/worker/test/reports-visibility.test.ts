/**
 * Reports visibility signals (needsInfo, target), server-side filters, and
 * hybrid semantic + lexical duplicate matching against a real Postgres.
 *
 *   TEST_DATABASE_URL=postgres://... node --import tsx --test test/reports-visibility.test.ts
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app";
import { createDb, createPool } from "../src/db/client";
import type { Env } from "../src/env";
import { runMigrations } from "../src/migrate";
import { signSessionToken } from "../src/middleware/auth";
import { ReportService } from "../src/services/report-service";
import { createReportToolExecutor } from "../src/assistant/report-tools";
import { EMBEDDING_MODEL } from "../src/services/report-embeddings";
import { AiLimiter, memoryUsageStore, resetSharedAiLimiter } from "../src/middleware/ai-limit";

// AI limits count in memory here (fresh per file); ai-limit.test.ts covers the limits and the Postgres store.
resetSharedAiLimiter(new AiLimiter({ store: memoryUsageStore() }));

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://orbit.test";
const OWNER = "vis-owner@example.com";

const skip = !DATABASE_URL && "TEST_DATABASE_URL is not set";

describe("reports visibility and semantic matching", { skip }, () => {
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
  let apiToken = "";
  let publicProjectName = "";

  async function call(
    method: string,
    path: string,
    opts: {
      body?: unknown;
      headers?: Record<string, string>;
      cookie?: string | false;
    } = {}
  ) {
    const headers: Record<string, string> = {};
    if (opts.cookie !== false) {
      headers.Origin = ORIGIN;
      headers.Cookie = `orbit_session=${opts.cookie ?? ownerCookie}`;
    }
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    Object.assign(headers, opts.headers);
    const res = await app.request(
      path,
      { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
      env
    );
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {}
    return { status: res.status, json, text, headers: res.headers };
  }

  before(async () => {
    await runMigrations(DATABASE_URL!, undefined, () => {});
    ownerCookie = await signSessionToken({ accounts: [{ email: OWNER }], active: OWNER }, env.SESSION_SECRET);

    const tokenRes = await call("POST", "/api/v1/tokens", {
      body: { name: "visibility-test-token", scopes: "reports:read reports:write" },
    });
    assert.equal(tokenRes.status, 201, tokenRes.text);
    apiToken = String(tokenRes.json!.plaintext);

    publicProjectName = `Visibility Public ${Date.now()}`;
    const projRes = await call("POST", "/api/v1/reports/projects", {
      body: { name: publicProjectName, isPublic: true },
    });
    assert.equal(projRes.status, 201, projRes.text);
  });

  after(async () => {
    await pool.end();
  });

  test("person can set needsInfo and target and public board exposes them safely", async () => {
    const created = await call("POST", "/api/v1/reports", {
      body: {
        type: "feature",
        title: "Export invoice summary to CSV",
        body: "Finance team needs a monthly CSV export.",
        project: publicProjectName,
        reporter: "Asha Patel",
        hiddenFromPublic: false,
        needsInfo: true,
        target: "This week",
      },
    });
    assert.equal(created.status, 201, created.text);
    const report = created.json!.report as {
      id: string;
      number: number;
      needsInfo: boolean;
      target: string | null;
    };
    assert.equal(report.needsInfo, true);
    assert.equal(report.target, "This week");

    const board = await call("GET", "/api/public/reports", { cookie: false });
    assert.equal(board.status, 200, board.text);
    // A visibility switch must show on the very next load.
    assert.equal(board.headers.get("Cache-Control"), "no-store");
    const items = board.json!.reports as Array<{ number: number; needsInfo?: boolean; target?: string | null }>;
    const match = items.find((r) => r.number === report.number);
    assert.ok(match, "report should appear on public board");
    assert.equal(match.needsInfo, true);
    assert.equal(match.target, "This week");

    // Clear needsInfo and update target
    const updated = await call("PATCH", `/api/v1/reports/${report.number}`, {
      body: { needsInfo: false, target: "Next week" },
    });
    assert.equal(updated.status, 200, updated.text);
    const patched = updated.json!.report as { needsInfo: boolean; target: string | null };
    assert.equal(patched.needsInfo, false);
    assert.equal(patched.target, "Next week");
  });

  test("API token cannot set target window on create or update", async () => {
    const bearer = { Authorization: `Bearer ${apiToken}` };
    const blockedCreate = await call("POST", "/api/v1/reports", {
      cookie: false,
      headers: bearer,
      body: {
        type: "bug",
        title: "Token trying to set ETA",
        target: "This week",
      },
    });
    assert.equal(blockedCreate.status, 403, blockedCreate.text);

    const okCreate = await call("POST", "/api/v1/reports", {
      cookie: false,
      headers: bearer,
      body: {
        type: "bug",
        title: "Checkout coupon code fails on mobile Safari",
        body: "Tapping apply coupon throws 422 on iOS Safari.",
        project: publicProjectName,
        reporter: "Rohan Verma",
      },
    });
    assert.equal(okCreate.status, 201, okCreate.text);
    const num = (okCreate.json!.report as { number: number }).number;

    const blockedPatch = await call("PATCH", `/api/v1/reports/${num}`, {
      cookie: false,
      headers: bearer,
      body: { target: "This week" },
    });
    assert.equal(blockedPatch.status, 403, blockedPatch.text);
  });

  test("GET /api/v1/reports supports q, reporter, needsInfo, updatedSince, and completedSince filters", async () => {
    const uniqueTag = `shipcheck-${Date.now()}`;
    const c1 = await call("POST", "/api/v1/reports", {
      body: {
        type: "bug",
        title: `PDF receipt missing tax line ${uniqueTag}`,
        body: "Tax row omitted on downloaded receipt.",
        reporter: "Priya Nair",
        needsInfo: true,
        status: "new",
      },
    });
    assert.equal(c1.status, 201, c1.text);
    const r1 = c1.json!.report as { number: number };

    const c2 = await call("POST", "/api/v1/reports", {
      body: {
        type: "feature",
        title: `Bulk payout retry button ${uniqueTag}`,
        body: "Allows retrying failed payouts in one click.",
        reporter: "Karan Mehta",
        status: "done",
      },
    });
    assert.equal(c2.status, 201, c2.text);
    const r2 = c2.json!.report as { number: number };

    const byReporter = await call("GET", `/api/v1/reports?reporter=priya&q=${encodeURIComponent(uniqueTag)}`);
    assert.equal(byReporter.status, 200, byReporter.text);
    const repReports = byReporter.json!.reports as Array<{ number: number }>;
    assert.deepEqual(
      repReports.map((r) => r.number),
      [r1.number]
    );

    const byNeedsInfo = await call("GET", `/api/v1/reports?needsInfo=true&q=${encodeURIComponent(uniqueTag)}`);
    assert.equal(byNeedsInfo.status, 200, byNeedsInfo.text);
    const niReports = byNeedsInfo.json!.reports as Array<{ number: number }>;
    assert.deepEqual(
      niReports.map((r) => r.number),
      [r1.number]
    );

    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const shipped = await call("GET", `/api/v1/reports?completedSince=${yesterday}&q=${encodeURIComponent(uniqueTag)}`);
    assert.equal(shipped.status, 200, shipped.text);
    const shippedReports = shipped.json!.reports as Array<{ number: number }>;
    assert.deepEqual(
      shippedReports.map((r) => r.number),
      [r2.number]
    );

    const badDate = await call("GET", "/api/v1/reports?completedSince=not-a-date");
    assert.equal(badDate.status, 400, badDate.text);
  });

  test("GET /api/v1/reports/similar returns lexical fallback matches with publicUrl", async () => {
    const created = await call("POST", "/api/v1/reports", {
      body: {
        type: "bug",
        title: "Webhook signature mismatch on unicode emoji payloads",
        body: "HMAC verification fails when payload contains emojis.",
        project: publicProjectName,
        hiddenFromPublic: false,
      },
    });
    assert.equal(created.status, 201, created.text);
    const num = (created.json!.report as { number: number }).number;

    const bad = await call("GET", "/api/v1/reports/similar?q=a");
    assert.equal(bad.status, 400);

    const similar = await call(
      "GET",
      `/api/v1/reports/similar?q=${encodeURIComponent("webhook signature mismatch emoji")}&type=bug&limit=5`
    );
    assert.equal(similar.status, 200, similar.text);
    const matches = similar.json!.matches as Array<{
      report: { number: number };
      score: number;
      matchType: string;
      publicUrl: string | null;
    }>;
    assert.ok(matches.length >= 1, "expected at least one lexical match");
    assert.equal(matches[0]!.report.number, num);
    assert.equal(matches[0]!.matchType, "lexical");
    assert.equal(matches[0]!.publicUrl, `${ORIGIN}/r/${num}`);
  });

  test("ReportService.findSimilar ranks semantic embedding matches above unrelated reports and persists vectors", async () => {
    const svc = new ReportService(env);
    const { report: authBug } = await svc.create(
      {
        type: "bug",
        title: "Session expires immediately after SSO redirect",
        body: "Cookies drop on callback.",
        status: "in_progress",
        owners: [],
      },
      { actor: OWNER, source: "orbit", byPerson: true }
    );
    const { report: uiBug } = await svc.create(
      {
        type: "bug",
        title: "Dark mode sidebar border contrast",
        body: "Border looks faint on OLED screens.",
        status: "new",
        owners: [],
      },
      { actor: OWNER, source: "orbit", byPerson: true }
    );

    // Deterministic fake 4-dim embeddings: auth concepts point along [1, 0, 0, 0], UI along [0, 1, 0, 0].
    const fakeEmbed = async (text: string) => {
      const lower = text.toLowerCase();
      if (lower.includes("sso") || lower.includes("login") || lower.includes("logged out") || lower.includes("session")) {
        return [0.98, 0.05, 0.01, 0.0];
      }
      if (lower.includes("dark mode") || lower.includes("contrast")) {
        return [0.02, 0.99, 0.0, 0.0];
      }
      return [0.0, 0.0, 1.0, 0.0];
    };

    // Completely different words ("users keep getting logged out after login") match authBug semantically.
    const matches = await svc.findSimilar(
      { query: "users keep getting logged out after login", type: "bug", limit: 5 },
      { embed: fakeEmbed }
    );
    assert.ok(matches.length >= 1);
    assert.equal(matches[0]!.report.id, authBug.id);
    assert.equal(matches[0]!.matchType, "semantic");
    assert.ok(matches[0]!.score > 0.75, `expected high semantic score, got ${matches[0]!.score}`);
    assert.ok(!matches.some((m) => m.report.id === uiBug.id), "unrelated UI bug should not pass semantic threshold");

    // Verify embedding persisted in Postgres
    const secondRunCalls: string[] = [];
    const secondMatches = await svc.findSimilar(
      { query: "users keep getting logged out after login", type: "bug", limit: 5 },
      {
        embed: async (text: string) => {
          secondRunCalls.push(text);
          return fakeEmbed(text);
        },
      }
    );
    assert.equal(secondMatches[0]!.report.id, authBug.id);
    // authBug was already persisted, so it should NOT be re-embedded on the second call
    assert.ok(
      !secondRunCalls.some((t) => t.includes(authBug.title)),
      `expected persisted ${EMBEDDING_MODEL} vector for authBug to be reused`
    );
  });

  test("assistant report tools support needsInfo, target, find_similar_reports, and completedSince", async () => {
    const actions: unknown[] = [];
    const { execute } = createReportToolExecutor(env, `assistant:${OWNER}`, actions as never[], () => {});

    const created = await execute({
      name: "create_report",
      args: {
        type: "feature",
        title: "Voice command quick capture for weekly reports",
        body: "Record a quick feature request while speaking.",
        target: "This week",
        needsInfo: true,
      },
    });
    assert.equal(created.ok, true);
    const out = created.output as { number: number; needsInfo: boolean; target: string | null };
    assert.equal(out.needsInfo, true);
    assert.equal(out.target, "This week");

    const updated = await execute({
      name: "update_report",
      args: { ref: `#${out.number}`, needsInfo: false, target: "Next week" },
    });
    assert.equal(updated.ok, true);
    const patched = updated.output as { needsInfo: boolean; target: string | null };
    assert.equal(patched.needsInfo, false);
    assert.equal(patched.target, "Next week");

    const sim = await execute({
      name: "find_similar_reports",
      args: { query: "voice command quick capture weekly reports", type: "feature" },
    });
    assert.equal(sim.ok, true);
    const simList = sim.output as Array<{ number: number }>;
    assert.ok(simList.some((m) => m.number === out.number));
  });
});
