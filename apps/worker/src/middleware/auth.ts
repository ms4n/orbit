import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { Context } from "hono";
import type { AppBindings, Env, SessionUser } from "../env";

/** OWNER_EMAIL plus ALLOWED_EMAILS, lowercased. */
export function allowedEmails(env: Pick<Env, "OWNER_EMAIL" | "ALLOWED_EMAILS">): Set<string> {
  return new Set(
    `${env.OWNER_EMAIL ?? ""},${env.ALLOWED_EMAILS ?? ""}`
      .split(/[\s,]+/)
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isAllowedEmail(env: Pick<Env, "OWNER_EMAIL" | "ALLOWED_EMAILS">, email: string): boolean {
  return allowedEmails(env).has(email.toLowerCase());
}

const SESSION_COOKIE = "orbit_session";
const OAUTH_STATE_COOKIE = "orbit_oauth_state";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const SLIDING_RENEWAL_THRESHOLD_SECONDS = 7 * 24 * 60 * 60; // Refresh if older than 7 days

interface SessionPayload extends SessionUser {
  iat: number;
  exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signSessionToken(user: SessionUser, secret: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    email: user.email,
    name: user.name,
    picture: user.picture,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function verifySessionToken(
  token: string,
  secret: string
): Promise<SessionPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sigB64] = parts as [string, string];
  try {
    const key = await importHmacKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      fromBase64Url(sigB64),
      encoder.encode(body)
    );
    if (!valid) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(body))) as SessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

function isSecureOrigin(c: Context<AppBindings>): boolean {
  return c.env.APP_URL.startsWith("https://");
}

export async function setSessionCookie(c: Context<AppBindings>, user: SessionUser) {
  const token = await signSessionToken(user, c.env.SESSION_SECRET);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isSecureOrigin(c),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(c: Context<AppBindings>) {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export function setOAuthStateCookie(c: Context<AppBindings>, state: string) {
  setCookie(c, OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: isSecureOrigin(c),
    sameSite: "Lax",
    path: "/auth",
    maxAge: 600,
  });
}

export function consumeOAuthStateCookie(c: Context<AppBindings>): string | undefined {
  const state = getCookie(c, OAUTH_STATE_COOKIE);
  deleteCookie(c, OAUTH_STATE_COOKIE, { path: "/auth" });
  return state;
}

export const requireAuth = createMiddleware<AppBindings>(async (c, next) => {
  // Optional local dev bypass when testing UI offline without Google OAuth credentials
  if (c.env.DEV_BYPASS_AUTH === "true" && c.env.APP_URL.startsWith("http://localhost")) {
    c.set("user", { email: c.env.OWNER_EMAIL, name: "Local Owner" });
    return next();
  }

  const rawToken = getCookie(c, SESSION_COOKIE);
  if (!rawToken) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const payload = await verifySessionToken(rawToken, c.env.SESSION_SECRET);
  if (!payload) {
    clearSessionCookie(c);
    return c.json({ error: "Session expired" }, 401);
  }

  if (!isAllowedEmail(c.env, payload.email)) {
    clearSessionCookie(c);
    return c.json({ error: "Forbidden: account not allowlisted" }, 403);
  }

  const user: SessionUser = {
    email: payload.email,
    name: payload.name,
    picture: payload.picture,
  };

  // Sliding 30-day renewal once cookie is >7 days old
  const now = Math.floor(Date.now() / 1000);
  if (now - payload.iat > SLIDING_RENEWAL_THRESHOLD_SECONDS) {
    await setSessionCookie(c, user);
  }

  c.set("user", user);
  return next();
});
