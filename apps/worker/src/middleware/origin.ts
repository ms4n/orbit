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
 * out): the request must come from our own pages. Modern browsers say so in
 * Sec-Fetch-Site, which pages can't set; otherwise Origin (sent on every
 * POST) must be this app. Behind a dev proxy the Host can differ from the
 * page's origin, which is why Sec-Fetch-Site is checked first.
 */
export const requireSameOrigin = createMiddleware<AppBindings>(async (c, next) => {
  const site = c.req.header("Sec-Fetch-Site");
  const origin = c.req.header("Origin");
  const ok = site
    ? site === "same-origin"
    : !!origin && isOwnOrigin(origin, c.req.header("Host"), c.env.APP_URL);
  if (!ok) return c.json({ error: "Forbidden origin" }, 403);
  return next();
});
