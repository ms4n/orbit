import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { sql } from "drizzle-orm";
import { OWNER_ACCOUNT_ID } from "../accounts";
import type { Db } from "../db/client";
import { aiUsage } from "../db/schema";
import type { AppBindings } from "../env";

/**
 * Limits on the in-app AI features, per account. Each feature has a short
 * burst limit (in memory, per minute) and a daily cap (counted in Postgres,
 * so a restart doesn't reset it; days are UTC). The Orbit owner gets a much
 * higher tier. Members also share one daily cap per feature, so a handful of
 * accounts can't add up to a runaway bill. API tokens count against the
 * account that made them: the owner's get the token tier, a member's the
 * member tier.
 */
export type AiFeature = "assistant" | "live" | "compose" | "transcribe" | "categories" | "autosort" | "similar";
export type AiTier = "member" | "owner" | "token";

export interface AiLimit {
  perMinute: number;
  perDay: number;
}

interface FeatureLimits {
  /** Shown in the limit message: "today's limit for <label>". */
  label: string;
  member: AiLimit;
  owner: AiLimit;
  /** Only for features API tokens can reach. */
  token?: AiLimit;
  /** All members together, per UTC day. The owner and tokens don't count toward it. */
  membersPerDay: number;
  /** Live sessions open at once (live only). */
  concurrent?: { member: number; owner: number };
}

export const AI_LIMITS: Record<AiFeature, FeatureLimits> = {
  assistant: {
    label: "the assistant",
    member: { perMinute: 6, perDay: 100 },
    owner: { perMinute: 30, perDay: 1000 },
    membersPerDay: 800,
  },
  live: {
    label: "live voice",
    member: { perMinute: 3, perDay: 60 },
    owner: { perMinute: 10, perDay: 500 },
    membersPerDay: 400,
    concurrent: { member: 1, owner: 2 },
  },
  compose: {
    label: "AI write-ups",
    member: { perMinute: 6, perDay: 60 },
    owner: { perMinute: 30, perDay: 600 },
    membersPerDay: 500,
  },
  transcribe: {
    label: "voice to text",
    member: { perMinute: 6, perDay: 60 },
    owner: { perMinute: 30, perDay: 600 },
    membersPerDay: 500,
  },
  categories: {
    label: "AI sorting",
    member: { perMinute: 2, perDay: 10 },
    owner: { perMinute: 10, perDay: 100 },
    membersPerDay: 60,
  },
  autosort: {
    // The background category pick on each new task. Over the limit, the task is still saved, just not sorted.
    label: "auto-sorting new tasks",
    member: { perMinute: 20, perDay: 300 },
    owner: { perMinute: 60, perDay: 3000 },
    membersPerDay: 2000,
  },
  similar: {
    label: "similar report search",
    member: { perMinute: 20, perDay: 300 },
    owner: { perMinute: 60, perDay: 3000 },
    token: { perMinute: 60, perDay: 3000 },
    membersPerDay: 3000,
  },
};

/** The account row that holds every member's usage added together. */
export const MEMBERS_KEY = "*members";

export class AiLimitError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds: number
  ) {
    super(message);
  }
}

/** Counts one use per (key, feature, UTC day) and returns the new total. */
export interface AiUsageStore {
  increment(key: string, feature: AiFeature, day: string): Promise<number>;
}

export function pgUsageStore(db: Db): AiUsageStore {
  return {
    async increment(key, feature, day) {
      const [row] = await db
        .insert(aiUsage)
        .values({ accountId: key, feature, day, count: 1 })
        .onConflictDoUpdate({
          target: [aiUsage.accountId, aiUsage.feature, aiUsage.day],
          set: { count: sql`${aiUsage.count} + 1` },
        })
        .returning({ count: aiUsage.count });
      return row?.count ?? 1;
    },
  };
}

/** Counts in memory only (tests, and local runs without a database). */
export function memoryUsageStore(): AiUsageStore & { counts: Map<string, number> } {
  const counts = new Map<string, number>();
  return {
    counts,
    async increment(key, feature, day) {
      const k = `${key}|${feature}|${day}`;
      const next = (counts.get(k) ?? 0) + 1;
      counts.set(k, next);
      return next;
    },
  };
}

/** In-memory token buckets: `perMinute` at once, refilled at `perMinute` a minute. */
class MinuteBuckets {
  readonly #buckets = new Map<string, { tokens: number; at: number }>();
  constructor(readonly maxKeys = 10_000) {}

  /** null when allowed, else seconds until one more is allowed. */
  take(key: string, perMinute: number, now: number): number | null {
    const refillPerMs = perMinute / 60_000;
    const bucket = this.#buckets.get(key) ?? { tokens: perMinute, at: now };
    bucket.tokens = Math.min(perMinute, bucket.tokens + (now - bucket.at) * refillPerMs);
    bucket.at = now;
    this.#buckets.delete(key);
    this.#buckets.set(key, bucket);
    if (this.#buckets.size > this.maxKeys) this.#buckets.delete(this.#buckets.keys().next().value!);
    if (bucket.tokens < 1) return Math.max(1, Math.ceil((1 - bucket.tokens) / refillPerMs / 1000));
    bucket.tokens -= 1;
    return null;
  }
}

export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function secondsToUtcMidnight(now: number): number {
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now) / 1000));
}

function inAbout(seconds: number): string {
  if (seconds < 90) return `${seconds} seconds`;
  if (seconds < 90 * 60) return `${Math.round(seconds / 60)} minutes`;
  const hours = Math.round(seconds / 3600);
  return hours === 1 ? "about an hour" : `about ${hours} hours`;
}

export interface AiCaller {
  /** Usage key: the account id, or "token:<id>" for an API token. */
  key: string;
  tier: AiTier;
}

/** Who is calling: an API token, the owner, or another signed-in member. */
export function aiCaller(c: Context<AppBindings>): AiCaller {
  if (c.get("apiTokenId")) {
    // All of an account's tokens share one bucket, so minting more tokens gets no more.
    // The owner's tokens (integrations such as the product MCP) get the token tier;
    // a member's tokens get member limits and count toward the members' shared cap.
    const owner = c.get("apiTokenAccountId") ?? "unknown";
    return { key: `tokens:${owner}`, tier: owner === OWNER_ACCOUNT_ID ? "token" : "member" };
  }
  const accountId = c.get("accountId");
  return { key: accountId, tier: accountId === OWNER_ACCOUNT_ID ? "owner" : "member" };
}

export interface AiLimiterOptions {
  store: AiUsageStore;
  now?: () => number;
}

/**
 * Checks and counts one use of `feature` by `caller`. Throws AiLimitError
 * when the burst limit, the caller's daily cap or the members' shared daily
 * cap is used up. The burst check comes first, so a flood never reaches the
 * database.
 */
export class AiLimiter {
  readonly #minute = new MinuteBuckets();
  readonly #live = new Map<string, number>();
  readonly #now: () => number;

  constructor(readonly opts: AiLimiterOptions) {
    this.#now = opts.now ?? Date.now;
  }

  limitFor(feature: AiFeature, tier: AiTier): AiLimit {
    const f = AI_LIMITS[feature];
    // A tier a feature doesn't name gets the member limits (never more).
    return (tier === "owner" ? f.owner : tier === "token" ? f.token : undefined) ?? f.member;
  }

  async check(feature: AiFeature, caller: AiCaller): Promise<void> {
    const f = AI_LIMITS[feature];
    const limit = this.limitFor(feature, caller.tier);
    const now = this.#now();

    const wait = this.#minute.take(`${caller.key}|${feature}`, limit.perMinute, now);
    if (wait !== null) {
      throw new AiLimitError(`That's a lot in a row. Try ${f.label} again in ${inAbout(wait)}.`, wait);
    }

    const day = utcDay(now);
    const used = await this.opts.store.increment(caller.key, feature, day);
    if (used > limit.perDay) {
      const reset = secondsToUtcMidnight(now);
      throw new AiLimitError(
        `You've used today's limit for ${f.label} (${limit.perDay}). It resets in ${inAbout(reset)}.`,
        reset
      );
    }
    if (caller.tier === "member") {
      const everyone = await this.opts.store.increment(MEMBERS_KEY, feature, day);
      if (everyone > f.membersPerDay) {
        const reset = secondsToUtcMidnight(now);
        throw new AiLimitError(
          `The team has used today's shared limit for ${f.label}. It resets in ${inAbout(reset)}.`,
          reset
        );
      }
    }
  }

  /**
   * Reserves a live voice slot. Returns a release function (safe to call more
   * than once), or throws AiLimitError when the caller already has the most
   * sessions open that their tier allows.
   */
  acquireLive(caller: AiCaller): () => void {
    const max = AI_LIMITS.live.concurrent![caller.tier === "owner" ? "owner" : "member"];
    const open = this.#live.get(caller.key) ?? 0;
    if (open >= max) {
      throw new AiLimitError(
        max === 1 ? "Live voice is already open in another tab or window. Close it first." : "Too many live voice sessions open. Close one first.",
        5
      );
    }
    this.#live.set(caller.key, open + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.#live.get(caller.key) ?? 1) - 1;
      if (left <= 0) this.#live.delete(caller.key);
      else this.#live.set(caller.key, left);
    };
  }
}

/** One limiter per process (Orbit runs as one process; see rate-limit.ts). */
let shared: AiLimiter | undefined;
export function sharedAiLimiter(db: Db): AiLimiter {
  shared ??= new AiLimiter({ store: pgUsageStore(db) });
  return shared;
}

/** For tests: drop the shared limiter so the next request makes a fresh one. */
export function resetSharedAiLimiter(limiter?: AiLimiter): void {
  shared = limiter;
}

export function aiLimitResponse(c: Context, err: AiLimitError): Response {
  return c.json({ error: err.message, code: "ai_limit" }, 429, { "Retry-After": String(err.retryAfterSeconds) });
}

/** Counts one use of `feature`; a 429 response when a limit is used up, else null. */
export async function checkAiLimit(c: Context<AppBindings>, feature: AiFeature): Promise<Response | null> {
  try {
    await sharedAiLimiter(c.env.DB).check(feature, aiCaller(c));
    return null;
  } catch (err) {
    if (err instanceof AiLimitError) return aiLimitResponse(c, err);
    throw err;
  }
}

/** Counts one use of `feature`; false (and no error) when a limit is used up. For background AI work that can simply be skipped. */
export async function tryAiLimit(c: Context<AppBindings>, feature: AiFeature): Promise<boolean> {
  try {
    await sharedAiLimiter(c.env.DB).check(feature, aiCaller(c));
    return true;
  } catch (err) {
    if (err instanceof AiLimitError) return false;
    throw err;
  }
}

/** Middleware: counts one use of `feature` before the route runs. Put it after auth and idempotency, so a replay isn't counted. */
export function aiLimit(feature: AiFeature) {
  return createMiddleware<AppBindings>(async (c, next) => (await checkAiLimit(c, feature)) ?? next());
}
