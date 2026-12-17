/**
 * Smart report writing: POST /api/v1/reports/compose and /transcribe, and
 * the compose guard. Fake providers only, no network.
 *
 *   node --import tsx --test test/report-writing.test.ts
 *
 * Needs no database (nothing here reads or writes one); TEST_DATABASE_URL
 * is used when set, so it also runs in the Postgres suite.
 */
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { ComposeReportInput } from "@orbit/shared";
import { createApp } from "../src/app";
import { createDb, createPool } from "../src/db/client";
import type { Env } from "../src/env";
import { signSessionToken } from "../src/middleware/auth";
import { bodyLimitFor } from "../src/middleware/request-limits";
import { MAX_AUDIO_BYTES } from "../src/routes/assistant";
import { composeReport, parseComposeOutput } from "../src/assistant/compose";
import { AssistantError, type ChatProvider, type CompleteInput } from "../src/assistant/types";
import { AiLimiter, memoryUsageStore, resetSharedAiLimiter } from "../src/middleware/ai-limit";

// AI limits count in memory here (fresh per file); ai-limit.test.ts covers the limits and the Postgres store.
resetSharedAiLimiter(new AiLimiter({ store: memoryUsageStore() }));

const ORIGIN = "https://orbit.test";
const OWNER = "writer@example.com";

/** A chat provider that answers with the given text (or runs the given function). */
function fakeChat(answer: string | ((input: CompleteInput) => Promise<string>)): ChatProvider & { calls: CompleteInput[] } {
  const calls: CompleteInput[] = [];
  return {
    id: "fake",
    model: "fake",
    calls,
    runToolLoop: async () => ({ reply: "" }),
    complete: async (input) => {
      calls.push(input);
      return typeof answer === "string" ? answer : answer(input);
    },
  };
}

const bug = (text: string, title?: string): ComposeReportInput => ({ kind: "report", type: "bug", text, ...(title ? { title } : {}) });

describe("composeReport", () => {
  test("returns the model's title and body, marked changed", async () => {
    const chat = fakeChat(JSON.stringify({ title: "Export button does nothing", body: "- Clicking **Export** does nothing." }));
    const result = await composeReport(chat, bug("um so the export button like does nothing when i click it"));
    assert.deepEqual(result, { title: "Export button does nothing", body: "- Clicking **Export** does nothing.", changed: true });
    assert.ok(chat.calls[0]!.system.includes("Never:"), "sends the system prompt");
    assert.equal(chat.calls[0]!.jsonSchema?.name, "report");
    assert.ok(chat.calls[0]!.userText.includes("a new bug report"));
  });

  test("parses JSON wrapped in a code fence or other text", async () => {
    const fenced = await composeReport(fakeChat('```json\n{"title":"Crash on save","body":"Crashes on save."}\n```'), bug("crash on save"));
    assert.equal(fenced.title, "Crash on save");
    assert.equal(fenced.body, "Crashes on save.");
    const chatty = await composeReport(fakeChat('Here you go: {"title":"A","body":"B"} hope that helps'), bug("a b"));
    assert.equal(chatty.body, "B");
  });

  test("an answer that isn't JSON gives the input back unchanged", async () => {
    const text = "the sidebar flickers on resize";
    const result = await composeReport(fakeChat("Sure! The sidebar flickers."), bug(text));
    assert.deepEqual(result, { title: "the sidebar flickers on resize", body: text, changed: false });
    assert.equal(parseComposeOutput("not json"), null);
  });

  test("an empty body gives the input back unchanged, keeping a given title", async () => {
    const result = await composeReport(fakeChat('{"title":"X","body":"  "}'), bug("some notes", "My title"));
    assert.deepEqual(result, { title: "My title", body: "some notes", changed: false });
  });

  test("shrink guard: a long input that comes back under 40% is refused", async () => {
    const text = "The upload dialog freezes when the file is larger than 2 GB on Safari 18.1. ".repeat(6);
    const short = await composeReport(fakeChat(JSON.stringify({ title: "Upload freezes", body: "Upload freezes on big files." })), bug(text));
    assert.equal(short.changed, false);
    assert.equal(short.body, text);

    // 40% or more of a long input passes.
    const kept = text.slice(0, Math.ceil(text.length * 0.5));
    const ok = await composeReport(fakeChat(JSON.stringify({ title: "Upload freezes", body: kept })), bug(text));
    assert.equal(ok.changed, true);

    // Short inputs may shrink as much as they like.
    const tiny = await composeReport(fakeChat(JSON.stringify({ title: "Typo", body: "Typo on login." })), bug("so like there's a typo um on the login page thing"));
    assert.equal(tiny.changed, true);
  });

  test("titles are clipped: 120 characters for a report, 60 for a tab", async () => {
    const long = "word ".repeat(60);
    const report = await composeReport(fakeChat(JSON.stringify({ title: long, body: "x" })), bug("x"));
    assert.ok(report.title.length <= 120);
    const page = await composeReport(fakeChat(JSON.stringify({ title: long, body: "x" })), { kind: "page", text: "x" });
    assert.ok(page.title.length <= 60);
  });

  test("a provider error passes through as 502; a slow one is a 504", async () => {
    await assert.rejects(
      composeReport(fakeChat(async () => { throw new AssistantError("AI provider error (500)", 502); }), bug("x")),
      (err: unknown) => err instanceof AssistantError && err.status === 502
    );
    await assert.rejects(
      composeReport(fakeChat(async () => { throw new Error("socket hang up"); }), bug("x")),
      (err: unknown) => err instanceof AssistantError && err.status === 502
    );
    const never = fakeChat(() => new Promise<string>(() => {}));
    await assert.rejects(
      composeReport(never, bug("x"), { timeoutMs: 30 }),
      (err: unknown) => err instanceof AssistantError && err.status === 504
    );
    assert.equal(never.calls[0]!.signal?.aborted, true, "the request is aborted");
  });

  test("a cancelled client request aborts the provider call", async () => {
    const never = fakeChat(() => new Promise<string>(() => {}));
    const client = new AbortController();
    const pending = composeReport(never, bug("x"), { signal: client.signal });
    client.abort();
    await assert.rejects(pending, (err: unknown) => err instanceof AssistantError && err.status !== 504);
    assert.equal(never.calls[0]!.signal?.aborted, true);
  });
});

describe("report writing routes", () => {
  const pool = process.env.TEST_DATABASE_URL ? createPool(process.env.TEST_DATABASE_URL) : null;
  const app = createApp();
  const baseEnv: Env = {
    DB: pool ? createDb(pool) : (null as unknown as Env["DB"]),
    APP_URL: ORIGIN,
    OWNER_EMAIL: OWNER,
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    SESSION_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
  };
  const realFetch = globalThis.fetch;

  after(async () => {
    globalThis.fetch = realFetch;
    await pool?.end();
  });

  async function post(path: string, body: unknown, opts: { env?: Partial<Env>; headers?: Record<string, string>; cookie?: boolean } = {}) {
    const headers: Record<string, string> = { Origin: ORIGIN };
    if (opts.cookie !== false) {
      const token = await signSessionToken({ accounts: [{ email: OWNER }], active: OWNER }, baseEnv.SESSION_SECRET);
      headers.Cookie = `orbit_session=${token}`;
    }
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (typeof body === "string") {
      payload = body;
      headers["Content-Type"] = "application/json";
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      headers["Content-Type"] = "application/json";
    }
    Object.assign(headers, opts.headers);
    const res = await app.request(path, { method: "POST", headers, body: payload }, { ...baseEnv, ...opts.env });
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {}
    return { status: res.status, json, text };
  }

  const withAi: Partial<Env> = { AI_PROVIDER: "openai", OPENAI_API_KEY: "sk-test-fake" };

  test("body limits: compose 64 KB, transcribe like assistant voice", () => {
    assert.equal(bodyLimitFor("POST", "/api/v1/reports/compose"), 64 * 1024);
    assert.equal(bodyLimitFor("POST", "/api/v1/reports/transcribe"), bodyLimitFor("POST", "/api/v1/assistant/voice"));
    assert.ok(bodyLimitFor("POST", "/api/v1/reports/transcribe") > MAX_AUDIO_BYTES);
  });

  test("a Bearer token gets 403, for both endpoints", async () => {
    for (const path of ["/api/v1/reports/compose", "/api/v1/reports/transcribe"]) {
      const res = await post(path, { kind: "page", text: "x" }, { env: withAi, cookie: false, headers: { Authorization: "Bearer orbit_whatever" } });
      assert.equal(res.status, 403, res.text);
      assert.deepEqual(res.json, { error: "Only a person signed in to Orbit can use this." });
    }
  });

  test("no session is a 401", async () => {
    const res = await post("/api/v1/reports/compose", { kind: "page", text: "x" }, { env: withAi, cookie: false });
    assert.equal(res.status, 401, res.text);
  });

  test("compose validates the body", async () => {
    const cases: unknown[] = [
      "{not json",
      {},
      { kind: "report", text: "missing type" },
      { kind: "report", type: "idea", text: "x" },
      { kind: "page", text: "" },
      { kind: "page", text: "   " },
      { kind: "page", text: "x".repeat(20_001) },
      { kind: "page", title: "t".repeat(301), text: "x" },
      { kind: "note", text: "x" },
    ];
    for (const body of cases) {
      const res = await post("/api/v1/reports/compose", body, { env: withAi });
      assert.equal(res.status, 400, `${JSON.stringify(body).slice(0, 60)}: ${res.text}`);
      assert.equal(typeof res.json?.error, "string");
    }
  });

  test("compose without an AI provider is a 503", async () => {
    const res = await post("/api/v1/reports/compose", { kind: "report", type: "bug", text: "it broke" }, { env: { AI_PROVIDER: "openai", OPENAI_API_KEY: "" } });
    assert.equal(res.status, 503, res.text);
    assert.deepEqual(res.json, { error: "AI formatting isn't set up on this server." });
  });

  test("compose returns { title, body, changed } from the provider", async () => {
    let sent: Record<string, unknown> | null = null;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(url), "https://api.openai.com/v1/responses");
      sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({
        output: [{ type: "message", content: [{ type: "output_text", text: '{"title":"Search ignores accents","body":"- Searching *cafe* misses *café*."}' }] }],
      });
    }) as typeof fetch;
    try {
      const res = await post("/api/v1/reports/compose", { kind: "report", type: "bug", text: "search cafe doesnt find café" }, { env: withAi });
      assert.equal(res.status, 200, res.text);
      assert.deepEqual(res.json, { title: "Search ignores accents", body: "- Searching *cafe* misses *café*.", changed: true });
      const format = (sent!.text as { format: { type: string } }).format;
      assert.equal(format.type, "json_schema", "asks for structured output");
      assert.equal(sent!.tools, undefined, "no tools");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("a provider failure is a 502 with a readable error", async () => {
    globalThis.fetch = (async () => Response.json({ error: { message: "boom" } }, { status: 500 })) as typeof fetch;
    try {
      const res = await post("/api/v1/reports/compose", { kind: "page", text: "notes" }, { env: withAi });
      assert.equal(res.status, 502, res.text);
      assert.match(String(res.json?.error), /AI provider error/);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("transcribe without speech to text is a 503", async () => {
    const form = new FormData();
    form.append("audio", new File([new Uint8Array(2000)], "clip.mp4", { type: "audio/mp4" }));
    const res = await post("/api/v1/reports/transcribe", form, { env: { OPENAI_API_KEY: "" } });
    assert.equal(res.status, 503, res.text);
    assert.deepEqual(res.json, { error: "Speech to text isn't set up on this server." });
  });

  test("transcribe needs audio", async () => {
    const res = await post("/api/v1/reports/transcribe", new FormData(), { env: withAi });
    assert.equal(res.status, 400, res.text);
  });
});
