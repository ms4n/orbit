import { eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import { idempotencyKeys } from "../db/schema";
import type { AppBindings } from "../env";

/** Statuses whose responses never carry a body. */
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

/** Where an API token's keys live, apart from the browser's (which are stored as sent). */
const TOKEN_PREFIX = "token:";

/**
 * Supports offline mutation replay via X-Idempotency-Key header (Phase 4).
 * Runs after the caller is known and stores through its AccountDb, so keys
 * are per account, and within an account per caller: a browser session's
 * keys are stored as sent, an API token's as `token:<tokenId>:<key>`, so a
 * token never sees a session's stored answers or another token's.
 *
 * A key replays only for the same method and path; reused on a different
 * request it answers 409 rather than another request's stored response.
 */
export const idempotencyMiddleware = createMiddleware<AppBindings>(async (c, next) => {
  const sent = c.req.header("X-Idempotency-Key");
  if (!sent || !["POST", "PATCH", "DELETE"].includes(c.req.method)) {
    return next();
  }

  const tokenId = c.get("apiTokenId");
  if (!tokenId && sent.startsWith(TOKEN_PREFIX)) {
    return c.json({ error: `X-Idempotency-Key can't start with "${TOKEN_PREFIX}".` }, 400);
  }
  const key = tokenId ? `${TOKEN_PREFIX}${tokenId}:${sent}` : sent;
  const method = c.req.method;
  const path = new URL(c.req.url).pathname;

  const db = c.get("db");
  const [existing] = await db.select(idempotencyKeys, eq(idempotencyKeys.key, key)).limit(1);

  if (existing) {
    if (existing.method !== method || existing.path !== path) {
      return c.json({ error: "This X-Idempotency-Key was already used for a different request." }, 409);
    }
    // A 204 (or 205, 304) has no body: Node refuses to send one, even "".
    if (NULL_BODY_STATUSES.has(existing.statusCode)) {
      return c.body(null, existing.statusCode as 204, { "X-Idempotency-Replayed": "true" });
    }
    return c.body(existing.responseJson, existing.statusCode as 200 | 201, {
      "Content-Type": "application/json",
      "X-Idempotency-Replayed": "true",
    });
  }

  await next();

  if (c.res.status >= 200 && c.res.status < 300) {
    const cloned = c.res.clone();
    const text = await cloned.text();
    await db
      .insert(idempotencyKeys, {
        key,
        method,
        path,
        statusCode: c.res.status,
        responseJson: text,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoNothing();
  }
});
