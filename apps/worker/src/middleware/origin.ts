import { createMiddleware } from "hono/factory";
import type { AppBindings } from "../env";

/** True when `origin` is this app: the host the request came to, or APP_URL. */
export function isOwnOrigin(origin: string, host: string | undefined, appUrl: string): boolean {
  try {
    const o = new URL(origin);
    return o.host === host || o.origin === new URL(appUrl).origin;
  } catch {
    return false;
  }
}

/**
 * CSRF guard for cookie-authenticated state changes (session switch, sign
 * out): the request must come from our own pages. Browsers send Origin on
 * every POST; without one, Sec-Fetch-Site must say same-origin.
 */
export const requireSameOrigin = createMiddleware<AppBindings>(async (c, next) => {
  const origin = c.req.header("Origin");
  const ok = origin
    ? isOwnOrigin(origin, c.req.header("Host"), c.env.APP_URL)
    : c.req.header("Sec-Fetch-Site") === "same-origin";
  if (!ok) return c.json({ error: "Forbidden origin" }, 403);
  return next();
});
