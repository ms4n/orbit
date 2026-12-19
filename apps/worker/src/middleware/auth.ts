import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { Context } from "hono";
import type { AppBindings, SessionUser } from "../env";
import { accountIdFor, devBypassAccounts, isAllowedAccount, isAllowedEmail, isDevBypass } from "../accounts";
import { AccountDb } from "../db/account-db";
import { isSameOriginRequest, isUnsafeMethod } from "./origin";

export { allowedEmails, isAllowedEmail } from "../accounts";

const SESSION_COOKIE = "orbit_session";
const OAUTH_STATE_COOKIE = "orbit_oauth_state";
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const SLIDING_RENEWAL_THRESHOLD_SECONDS = 7 * 24 * 60 * 60; // Refresh if older than 7 days
/** Accounts one browser can stay signed in to (keeps the cookie well under 4 KB). */
export const MAX_ACCOUNTS = 5;
/** Sent by the web app with the account it is showing; a mismatch is refused (see requireAuth). */
export const ACCOUNT_HEADER = "X-Orbit-Account";
/** Sent by native mobile clients instead of the httpOnly browser cookie (never collides with Bearer API tokens). */
export const SESSION_HEADER = "X-Orbit-Session";
/** Returned when a header-authenticated session is renewed or switched. */
export const SESSION_RENEW_HEADER = "X-Orbit-Session-Renew";

export function hasSessionHeader(c: Context<AppBindings>): boolean {
  return Boolean(c.req.header(SESSION_HEADER)?.trim());
}

/**
 * A browser's sign-in: every account signed in here, and which one is active.
 * Stored as one HMAC-signed, httpOnly cookie.
 */
export interface Session {
  accounts: SessionUser[];
  /** Lowercased email of the active account; always one of `accounts`. */
  active: string;
}

interface SessionPayloadV2 extends Session {
  v: 2;
  iat: number;
  exp: number;
}

/** The single-account cookie written before multi-account. Still accepted. */
interface LegacySessionPayload extends SessionUser {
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

const norm = (email: string) => email.trim().toLowerCase();

function cleanUser(u: SessionUser): SessionUser {
  return {
    email: norm(u.email),
    ...(typeof u.name === "string" && u.name ? { name: u.name.slice(0, 120) } : {}),
    ...(typeof u.picture === "string" && u.picture.startsWith("https://") ? { picture: u.picture.slice(0, 500) } : {}),
  };
}

export async function signSessionToken(session: Session, secret: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayloadV2 = {
    v: 2,
    accounts: session.accounts.map(cleanUser),
    active: norm(session.active),
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(sig))}`;
}

/** Verifies the signature and expiry; returns the session (either cookie format) and its issue time. */
export async function verifySessionToken(
  token: string,
  secret: string
): Promise<(Session & { iat: number }) | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sigB64] = parts as [string, string];
  try {
    const key = await importHmacKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      fromBase64Url(sigB64) as Uint8Array<ArrayBuffer>,
      encoder.encode(body)
    );
    if (!valid) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(body))) as SessionPayloadV2 | LegacySessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < now) return null;

    if ("v" in payload && payload.v === 2) {
      if (!Array.isArray(payload.accounts) || typeof payload.active !== "string") return null;
      const accounts = payload.accounts.filter((a) => a && typeof a.email === "string").map(cleanUser);
      const active = norm(payload.active);
      if (!accounts.some((a) => a.email === active)) return null;
      return { accounts, active, iat: payload.iat };
    }
    const legacy = payload as LegacySessionPayload;
    if (typeof legacy.email !== "string" || !legacy.email) return null;
    const user = cleanUser(legacy);
    return { accounts: [user], active: user.email, iat: legacy.iat };
  } catch {
    return null;
  }
}

function isSecureOrigin(c: Context<AppBindings>): boolean {
  return c.env.APP_URL.startsWith("https://");
}

/** Writes the session cookie (or returns a renewal header for mobile X-Orbit-Session clients). */
export async function writeSession(c: Context<AppBindings>, session: Session): Promise<string> {
  const token = await signSessionToken(session, c.env.SESSION_SECRET);
  if (hasSessionHeader(c)) {
    c.header(SESSION_RENEW_HEADER, token);
    return token;
  }
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isSecureOrigin(c),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return token;
}

/** The verified session from X-Orbit-Session or the browser cookie, or null. Does not check the allowlist. */
export async function readSession(c: Context<AppBindings>): Promise<(Session & { iat: number }) | null> {
  const headerToken = c.req.header(SESSION_HEADER)?.trim();
  if (headerToken) return verifySessionToken(headerToken, c.env.SESSION_SECRET);
  const raw = getCookie(c, SESSION_COOKIE);
  if (!raw) return null;
  return verifySessionToken(raw, c.env.SESSION_SECRET);
}

export function clearSessionCookie(c: Context<AppBindings>) {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

/** Drops accounts no longer allowed; returns null when none remain. */
export function allowedOnly(c: Context<AppBindings>, session: Session): Session | null {
  const accounts = session.accounts.filter((a) => isAllowedAccount(c.env, a.email));
  if (accounts.length === 0) return null;
  const active = accounts.some((a) => a.email === session.active) ? session.active : accounts[0]!.email;
  return { accounts, active };
}

/**
 * Signs a verified person in on this browser, after Google or a passkey has
 * proven who they are. Refuses an email off the allowlist. `adding` keeps the
 * accounts already signed in here (still allowed ones) and makes this one
 * active; otherwise it replaces the session.
 */
export async function signIn(
  c: Context<AppBindings>,
  user: SessionUser,
  opts: { adding: boolean }
): Promise<"ok" | "not_allowed" | "too_many"> {
  if (!isAllowedEmail(c.env, user.email)) return "not_allowed";
  const signedIn: SessionUser = { ...user, email: norm(user.email) };
  const current = opts.adding ? await readSession(c) : null;
  const kept = current ? allowedOnly(c, current) : null;
  const others = (kept?.accounts ?? []).filter((a) => a.email !== signedIn.email);
  if (others.length + 1 > MAX_ACCOUNTS) return "too_many";
  await writeSession(c, { accounts: [...others, signedIn], active: signedIn.email });
  return "ok";
}

export function activeUser(session: Session): SessionUser {
  return session.accounts.find((a) => a.email === session.active)!;
}

/**
 * OAuth state cookie. `add` marks an "add another account" sign-in, so the
 * flag travels in our own httpOnly cookie, not in the redirect URLs.
 */
export function setOAuthStateCookie(c: Context<AppBindings>, state: string, add: boolean) {
  setCookie(c, OAUTH_STATE_COOKIE, add ? `${state}.add` : state, {
    httpOnly: true,
    secure: isSecureOrigin(c),
    sameSite: "Lax",
    path: "/auth",
    maxAge: 600,
  });
}

export function consumeOAuthStateCookie(c: Context<AppBindings>): { state: string; add: boolean } | undefined {
  const raw = getCookie(c, OAUTH_STATE_COOKIE);
  deleteCookie(c, OAUTH_STATE_COOKIE, { path: "/auth" });
  if (!raw) return undefined;
  return raw.endsWith(".add") ? { state: raw.slice(0, -4), add: true } : { state: raw, add: false };
}

/**
 * Resolves the active account and binds the request to it: sets `user`,
 * `accounts`, `accountId` and `db` (an AccountDb for that account).
 *
 * Every request re-checks the allowlist. An account taken off it is dropped
 * from the cookie; if it was the active one the request is refused (the web
 * app reloads into the next account rather than silently changing data).
 *
 * When the web app sends X-Orbit-Account (the account it is showing) and the
 * cookie's active account differs, because another tab switched, the request
 * is refused with 412 so nothing lands in, or is read from, the wrong account.
 *
 * The cookie is SameSite=Lax, which still lets a sibling subdomain send it
 * on a simple POST (text/plain JSON, multipart, an empty body). So every
 * request that can change something (anything but GET, HEAD and OPTIONS)
 * must come from our own pages, dev bypass included; API tokens never come
 * through here and are unaffected.
 */
export const requireAuth = createMiddleware<AppBindings>(async (c, next) => {
  const viaHeader = hasSessionHeader(c);
  if (!viaHeader && isUnsafeMethod(c.req.method) && !isSameOriginRequest(c)) {
    return c.json({ error: "Forbidden origin" }, 403);
  }

  let session: (Session & { iat?: number }) | null = await readSession(c);

  // Local dev without Google: sign this browser in to two fake accounts.
  if (!session && !viaHeader && isDevBypass(c.env)) {
    const accounts = devBypassAccounts(c.env);
    session = { accounts, active: accounts[0]!.email };
    await writeSession(c, session);
  }

  if (!session) {
    if (viaHeader) {
      return c.json({ error: "Session expired" }, 401);
    }
    if (getCookie(c, SESSION_COOKIE)) {
      clearSessionCookie(c);
      return c.json({ error: "Session expired" }, 401);
    }
    return c.json({ error: "Unauthorized" }, 401);
  }

  const allowed = allowedOnly(c, session);
  if (!allowed) {
    if (!viaHeader) clearSessionCookie(c);
    return c.json({ error: "Forbidden: account not allowlisted" }, 403);
  }
  if (allowed.active !== session.active || allowed.accounts.length !== session.accounts.length) {
    await writeSession(c, allowed);
    if (allowed.active !== session.active) {
      return c.json({ error: "Forbidden: account not allowlisted", code: "account_removed" }, 403);
    }
  } else if (session.iat !== undefined && Math.floor(Date.now() / 1000) - session.iat > SLIDING_RENEWAL_THRESHOLD_SECONDS) {
    // Sliding 30-day renewal once the cookie is more than 7 days old.
    await writeSession(c, allowed);
  }

  const expected = c.req.header(ACCOUNT_HEADER);
  if (expected && norm(expected) !== allowed.active) {
    return c.json(
      { error: "This tab is showing a different account. Reload to continue.", code: "account_mismatch" },
      412
    );
  }

  const user = activeUser(allowed);
  const accountId = accountIdFor(c.env, user.email);
  c.set("user", user);
  c.set("accounts", allowed.accounts);
  c.set("accountId", accountId);
  c.set("db", new AccountDb(c.env.DB, accountId));
  return next();
});
