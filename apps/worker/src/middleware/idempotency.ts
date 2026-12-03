import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { createMiddleware } from "hono/factory";
import { idempotencyKeys } from "../db/schema";
import type { AppBindings } from "../env";

/**
 * Supports offline mutation replay via X-Idempotency-Key header (Phase 4).
 */
export const idempotencyMiddleware = createMiddleware<AppBindings>(async (c, next) => {
  const key = c.req.header("X-Idempotency-Key");
  if (!key || !["POST", "PATCH", "DELETE"].includes(c.req.method)) {
    return next();
  }

  const db = drizzle(c.env.DB);
  const [existing] = await db
    .select()
    .from(idempotencyKeys)
    .where(eq(idempotencyKeys.key, key))
    .limit(1);

  if (existing) {
    return c.body(existing.responseJson, existing.statusCode as 200 | 201 | 400 | 409, {
      "Content-Type": "application/json",
      "X-Idempotency-Replayed": "true",
    });
  }

  await next();

  if (c.res.status >= 200 && c.res.status < 300) {
    const cloned = c.res.clone();
    const text = await cloned.text();
    await db
      .insert(idempotencyKeys)
      .values({
        key,
        method: c.req.method,
        path: new URL(c.req.url).pathname,
        statusCode: c.res.status,
        responseJson: text,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoNothing();
  }
});
