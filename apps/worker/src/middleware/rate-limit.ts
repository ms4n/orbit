import { isIP } from "node:net";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { AppBindings } from "../env";

/** Loopback and private networks: a reverse proxy on this host or the Docker bridge. */
function isPrivate(ip: string): boolean {
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split(".").map(Number) as [number, number];
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  const lower = ip.toLowerCase();
  return lower === "::1" || lower.startsWith("fc") || lower.startsWith("fd");
}

/**
 * The client's IP. Straight from the socket, unless the socket is a proxy on
 * this host or network (Caddy/nginx in front, see docker-compose.example.yml):
 * then the last X-Forwarded-For entry, the one that proxy appended. Earlier
 * entries are whatever the client sent, so they are never trusted.
 */
export function clientIp(c: Context<AppBindings>): string {
  let remote: string | undefined;
  try {
    remote = getConnInfo(c).remote.address;
  } catch {
    remote = undefined;
  }
  if (!remote || isPrivate(remote)) {
    const forwarded = c.req.header("X-Forwarded-For")?.split(",").at(-1)?.trim();
    if (forwarded && isIP(forwarded)) return forwarded;
  }
  return remote ?? "unknown";
}

/**
 * In-memory token bucket per client IP (one process serves Orbit, so memory
 * is enough). `burst` requests at once, refilled at `perMinute`.
 */
export function rateLimit(opts: { burst: number; perMinute: number; maxKeys?: number }) {
  const buckets = new Map<string, { tokens: number; at: number }>();
  const maxKeys = opts.maxKeys ?? 10_000;
  const refillPerMs = opts.perMinute / 60_000;

  return createMiddleware<AppBindings>(async (c, next) => {
    const now = Date.now();
    const key = clientIp(c);
    const bucket = buckets.get(key) ?? { tokens: opts.burst, at: now };
    bucket.tokens = Math.min(opts.burst, bucket.tokens + (now - bucket.at) * refillPerMs);
    bucket.at = now;
    // Re-insert so the Map's order is least recently seen first.
    buckets.delete(key);
    buckets.set(key, bucket);
    if (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value!);

    if (bucket.tokens < 1) {
      const wait = Math.ceil((1 - bucket.tokens) / refillPerMs / 1000);
      return c.json({ error: "Too many attempts. Wait a moment and try again." }, 429, { "Retry-After": String(wait) });
    }
    bucket.tokens -= 1;
    return next();
  });
}
