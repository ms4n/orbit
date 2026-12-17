/**
 * Limits on the in-app AI features (src/middleware/ai-limit.ts): burst and
 * daily caps per account, the owner's higher tier, the members' shared cap,
 * API tokens, live sessions at once, and the 429 the routes answer with.
 * The Postgres store test runs when TEST_DATABASE_URL is set.
 *
 *   node --import tsx --test test/ai-limit.test.ts
 */
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import {
  AI_LIMITS,
  AiLimitError,
  AiLimiter,
  MEMBERS_KEY,
  memoryUsageStore,
  pgUsageStore,
  aiCaller,
  resetSharedAiLimiter,
  tryAiLimit,
  utcDay,
  type AiCaller,
} from "../src/middleware/ai-limit";
import { capList } from "../src/assistant/prompt";
import type { Context } from "hono";
import type { AppBindings } from "../src/env";
import { createApp } from "../src/app";
import { createDb, createPool } from "../src/db/client";
import { runMigrations } from "../src/migrate";
import type { Env } from "../src/env";
import { signSessionToken } from "../src/middleware/auth";

const member = (n = 1): AiCaller => ({ key: `member${n}@example.com`, tier: "member" });
const owner: AiCaller = { key: "owner", tier: "owner" };

/** A limiter on a fake clock that starts at noon UTC. */
function setup(start = Date.UTC(2026, 11, 17, 12, 0, 0)) {
  let now = start;
  const store = memoryUsageStore();
  const limiter = new AiLimiter({ store, now: () => now });
  return {
    limiter,
    store,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

async function blocked(p: Promise<void>, match: RegExp): Promise<AiLimitError> {
  let caught: unknown;
  await p.catch((err: unknown) => {
    caught = err;
  });
  assert.ok(caught instanceof AiLimitError, "expected an AiLimitError");
  assert.match(caught.message, match);
  assert.ok(caught.retryAfterSeconds >= 1);
  return caught;
}

describe("AiLimiter", () => {
  test("a member gets the burst limit, then has to wait", async () => {
    const { limiter, advance } = setup();
    const { perMinute } = AI_LIMITS.assistant.member;
    for (let i = 0; i < perMinute; i++) await limiter.check("assistant", member());
    const err = await blocked(limiter.check("assistant", member()), /a lot in a row\. Try the assistant again in \d+ seconds/);
    assert.ok(err.retryAfterSeconds <= 60);
    advance(60_000 / perMinute + 1);
    await limiter.check("assistant", member());
  });

  test("a member's daily cap holds across the day and resets at UTC midnight", async () => {
    const { limiter, advance } = setup();
    const { perDay } = AI_LIMITS.categories.member;
    for (let i = 0; i < perDay; i++) {
      await limiter.check("categories", member());
      advance(60_000);
    }
    const err = await blocked(limiter.check("categories", member()), /today's limit for AI sorting \(10\)/);
    assert.ok(err.retryAfterSeconds > 3600, "resets at the next UTC midnight, hours away");
    advance(12 * 3600_000);
    await limiter.check("categories", member());
  });

  test("the owner gets a higher tier than a member", async () => {
    const { limiter } = setup();
    const m = AI_LIMITS.compose.member.perMinute;
    const o = AI_LIMITS.compose.owner.perMinute;
    assert.ok(o > m && AI_LIMITS.compose.owner.perDay > AI_LIMITS.compose.member.perDay);
    for (let i = 0; i < o; i++) await limiter.check("compose", owner);
    await blocked(limiter.check("compose", owner), /in a row/);
    for (let i = 0; i < m; i++) await limiter.check("compose", member());
    await blocked(limiter.check("compose", member()), /in a row/);
  });

  test("limits are per account and per feature", async () => {
    const { limiter } = setup();
    const { perMinute } = AI_LIMITS.transcribe.member;
    for (let i = 0; i < perMinute; i++) await limiter.check("transcribe", member(1));
    await blocked(limiter.check("transcribe", member(1)), /in a row/);
    await limiter.check("transcribe", member(2));
    await limiter.check("compose", member(1));
  });

  test("members share one daily cap per feature; the owner doesn't count toward it", async () => {
    const { limiter, store, advance } = setup();
    const { perDay } = AI_LIMITS.categories.member;
    const shared = AI_LIMITS.categories.membersPerDay;
    const people = Math.ceil(shared / perDay);
    for (let p = 1; p <= people; p++) {
      for (let i = 0; i < perDay && (p - 1) * perDay + i < shared; i++) {
        await limiter.check("categories", member(p));
        advance(60_000);
      }
    }
    await blocked(limiter.check("categories", member(people + 1)), /team has used today's shared limit/);
    await limiter.check("categories", owner);
    const day = utcDay(Date.UTC(2026, 11, 17, 12));
    assert.equal(store.counts.get(`owner|categories|${day}`), 1);
    assert.ok((store.counts.get(`${MEMBERS_KEY}|categories|${day}`) ?? 0) > shared);
  });

  test("an API token gets the token tier where a feature has one, else member limits", async () => {
    const { limiter } = setup();
    const token: AiCaller = { key: "token:t1", tier: "token" };
    assert.deepEqual(limiter.limitFor("similar", "token"), AI_LIMITS.similar.token);
    assert.deepEqual(limiter.limitFor("compose", "token"), AI_LIMITS.compose.member);
    for (let i = 0; i < AI_LIMITS.similar.token!.perMinute; i++) await limiter.check("similar", token);
    await blocked(limiter.check("similar", token), /in a row/);
  });

  test("live voice: one session at a time for a member, two for the owner; release is idempotent", () => {
    const { limiter } = setup();
    const release = limiter.acquireLive(member());
    assert.throws(() => limiter.acquireLive(member()), AiLimitError);
    release();
    release();
    const again = limiter.acquireLive(member());
    assert.throws(() => limiter.acquireLive(member()), AiLimitError);
    again();

    const a = limiter.acquireLive(owner);
    const b = limiter.acquireLive(owner);
    assert.throws(() => limiter.acquireLive(owner), AiLimitError);
    a();
    b();
  });
});

/** Just enough of a Hono context for aiCaller and tryAiLimit. */
function fakeContext(vars: Record<string, string | undefined>): Context<AppBindings> {
  return { get: (k: string) => vars[k], env: { DB: null } } as unknown as Context<AppBindings>;
}

describe("who an AI request counts against", () => {
  test("a session counts against its account; the owner gets the owner tier", () => {
    assert.deepEqual(aiCaller(fakeContext({ accountId: "a@example.com" })), { key: "a@example.com", tier: "member" });
    assert.deepEqual(aiCaller(fakeContext({ accountId: "owner" })), { key: "owner", tier: "owner" });
  });

  test("API tokens count against the account that made them, all its tokens in one bucket", () => {
    const t1 = aiCaller(fakeContext({ apiTokenId: "t1", apiTokenAccountId: "a@example.com" }));
    const t2 = aiCaller(fakeContext({ apiTokenId: "t2", apiTokenAccountId: "a@example.com" }));
    assert.deepEqual(t1, { key: "tokens:a@example.com", tier: "member" });
    assert.deepEqual(t2, t1, "minting another token gets no fresh bucket");
    assert.deepEqual(aiCaller(fakeContext({ apiTokenId: "t3", apiTokenAccountId: "owner" })), { key: "tokens:owner", tier: "token" });
    assert.equal(aiCaller(fakeContext({ apiTokenId: "t4" })).tier, "member", "a token with no known account never gets more");
  });

  test("tryAiLimit says false instead of throwing once background auto-sort is used up", async () => {
    resetSharedAiLimiter(new AiLimiter({ store: memoryUsageStore() }));
    const c = fakeContext({ accountId: "a@example.com" });
    const { perMinute } = AI_LIMITS.autosort.member;
    for (let i = 0; i < perMinute; i++) assert.equal(await tryAiLimit(c, "autosort"), true);
    assert.equal(await tryAiLimit(c, "autosort"), false);
    resetSharedAiLimiter(undefined);
  });
});

describe("prompt lists are bounded", () => {
  test("capList shows at most 60 names, each cut to 60 characters, then how many more", () => {
    const names = Array.from({ length: 5000 }, (_, i) => `category ${i} ${"x".repeat(200)}`);
    const out = capList(names);
    assert.ok(out.endsWith(", and 4940 more"));
    assert.ok(out.length < 60 * 64 + 40, `bounded, got ${out.length} chars`);
    assert.equal(capList(["a", "b"]), "a, b");
  });
});

describe("AI limit routes", () => {
  const ORIGIN = "https://orbit.test";
  const OWNER = "owner@example.com";
  const MEMBER = "member@example.com";
  const app = createApp();
  const env: Env = {
    DB: null as unknown as Env["DB"],
    APP_URL: ORIGIN,
    OWNER_EMAIL: OWNER,
    ALLOWED_EMAILS: MEMBER,
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    SESSION_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
    AI_PROVIDER: "openai",
    OPENAI_API_KEY: "sk-test-fake",
  };
  const realFetch = globalThis.fetch;
  after(() => {
    globalThis.fetch = realFetch;
    resetSharedAiLimiter(undefined);
  });

  async function compose(email: string) {
    const token = await signSessionToken({ accounts: [{ email }], active: email }, env.SESSION_SECRET);
    return app.request(
      "/api/v1/reports/compose",
      {
        method: "POST",
        headers: { Origin: ORIGIN, Cookie: `orbit_session=${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "report", type: "bug", text: "the export button does nothing" }),
      },
      env
    );
  }

  test("a member who goes over gets a 429 with a clear message and Retry-After; the owner keeps going", async () => {
    resetSharedAiLimiter(new AiLimiter({ store: memoryUsageStore() }));
    let providerCalls = 0;
    globalThis.fetch = (async () => {
      providerCalls++;
      const out = JSON.stringify({ title: "Export does nothing", body: "Clicking Export does nothing." });
      return new Response(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: out }] }], output_text: out }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const { perMinute } = AI_LIMITS.compose.member;
    for (let i = 0; i < perMinute; i++) assert.notEqual((await compose(MEMBER)).status, 429);
    const callsBefore = providerCalls;
    const res = await compose(MEMBER);
    assert.equal(res.status, 429);
    const body = (await res.json()) as { error: string; code: string };
    assert.equal(body.code, "ai_limit");
    assert.match(body.error, /in a row/);
    assert.ok(Number(res.headers.get("Retry-After")) >= 1);
    assert.equal(providerCalls, callsBefore, "a refused request never reaches the AI provider");

    assert.notEqual((await compose(OWNER)).status, 429);
  });
});

describe("Postgres usage store", { skip: !process.env.TEST_DATABASE_URL && "TEST_DATABASE_URL is not set" }, () => {
  const pool = process.env.TEST_DATABASE_URL ? createPool(process.env.TEST_DATABASE_URL) : null;
  after(async () => {
    await pool?.end();
  });

  test("counts atomically per key, feature and day", async () => {
    await runMigrations(process.env.TEST_DATABASE_URL!, undefined, () => {});
    const db = createDb(pool!);
    const key = `test-${crypto.randomUUID()}`;
    const store = pgUsageStore(db);
    const counts = await Promise.all(Array.from({ length: 10 }, () => store.increment(key, "assistant", "2026-12-17")));
    assert.deepEqual([...counts].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.equal(await store.increment(key, "assistant", "2026-12-18"), 1);
    assert.equal(await store.increment(key, "compose", "2026-12-17"), 1);
    await db.execute(sql`DELETE FROM ai_usage WHERE account_id = ${key}`);
  });
});
