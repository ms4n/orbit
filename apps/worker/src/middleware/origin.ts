import { createMiddleware } from "hono/factory";
import type { Context } from "hono";
import type { AppBindings } from "../env";

/**
 * True when `origin` is this app: APP_URL's origin, or APP_URL's scheme on
 * the host the request came to. Scheme and host are compared together, so
 * http://orbit.example is not https://orbit.example.
 */
export function isOwnOrigin(origin: string, host: string | undefined, appUrl: string): boolean {
  try {
    const o = new URL(origin);
    const app = new URL(appUrl);
    if (o.origin === app.origin) return true;
    return !!host && o.origin === new URL(`${app.protocol}//${host}`).origin;
  } catch {
    return false;
  }
}

/**
 * True when the request comes from our own pages. Modern browsers say so in
 * Sec-Fetch-Site, which pages can't set; otherwise Origin (sent on every
 * POST) must be this app. Behind a dev proxy the Host can differ from the
 * page's origin, which is why Sec-Fetch-Site is checked first.
 */
export function isSameOriginRequest(c: Context<AppBindings>): boolean {
  const site = c.req.header("Sec-Fetch-Site");
  if (site) return site === "same-origin";
  const origin = c.req.header("Origin");
  return !!origin && isOwnOrigin(origin, c.req.header("Host"), c.env.APP_URL);
}

/** GET, HEAD and OPTIONS change nothing; every other method does. */
export function isUnsafeMethod(method: string): boolean {
  return method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
}

/**
 * CSRF guard for cookie-authenticated state changes: the request must come
 * from our own pages (see isSameOriginRequest). requireAuth applies it to
 * every write it signs in; routes that read the cookie themselves (session
 * switch, sign out) use this middleware directly.
 */
export const requireSameOrigin = createMiddleware<AppBindings>(async (c, next) => {
  if (!isSameOriginRequest(c)) return c.json({ error: "Forbidden origin" }, 403);
  return next();
});
