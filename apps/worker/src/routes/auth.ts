import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AuthConfig } from "@orbit/shared";
import { devBypassAccounts, isAllowedEmail, isDevBypass } from "../accounts";
import { desktopLoginCodes } from "../db/schema";
import type { AppBindings, SessionUser } from "../env";
import {
  MAX_ACCOUNTS,
  activeUser,
  allowedOnly,
  clearSessionCookie,
  consumeOAuthStateCookie,
  hasSessionHeader,
  readSession,
  requireAuth,
  setOAuthStateCookie,
  signIn,
  signSessionToken,
  writeSession,
  type Session,
} from "../middleware/auth";
import {
  desktopCallback,
  desktopFlow,
  desktopFromState,
  isProof,
  mobileFlow,
  nativeCancelUrl,
  nativeRetryHref,
  redeemDesktopCode,
} from "./desktop-login";
import { isSameOriginRequest, requireSameOrigin } from "../middleware/origin";
import { passkeyLoginRoutes } from "./passkeys";

export const authRoutes = new Hono<AppBindings>();

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** A small, readable page for sign-in problems (plain text gets downloaded as a file on iOS). */
function authErrorPage(title: string, message: string, retryHref = "/auth/google") {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark"><title>${escapeHtml(title)} · Orbit</title>
<style>
  :root{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;color-scheme:light dark}
  body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#F5F5F7;color:#1d1d1f}
  @media (prefers-color-scheme:dark){body{background:#000;color:#f5f5f7}.card{background:#1c1c1e!important}p{color:#a1a1a6!important}}
  .card{width:min(360px,calc(100vw - 40px));padding:32px 28px;border-radius:20px;background:#fff;text-align:center;box-shadow:0 1px 2px rgba(0,0,0,.04),0 12px 32px rgba(0,0,0,.08)}
  img{width:48px;height:48px}
  h1{font-size:19px;font-weight:600;letter-spacing:-.01em;margin:16px 0 8px}
  p{font-size:14px;line-height:1.45;color:#6e6e73;margin:0 0 24px}
  a{display:block;height:44px;line-height:44px;border-radius:12px;background:#1d1d1f;color:#fff;text-decoration:none;font-size:15px;font-weight:500}
  @media (prefers-color-scheme:dark){a{background:#f5f5f7;color:#000}}
</style></head><body><main class="card">
<img src="/icons/orbit-logo-128.png" alt="">
<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>
<a href="${escapeHtml(retryHref)}">Try another account</a>
</main></body></html>`;
}

/** The session and account list the web app needs, without anything secret. */
function sessionBody(session: Session) {
  return { user: activeUser(session), accounts: session.accounts };
}

/** Public: whether the sign-in screen offers passkeys (the server needs PASSKEY_RP_ID). */
authRoutes.get("/config", (c) => {
  const config: AuthConfig = { passkeys: Boolean(c.env.PASSKEY_RP_ID) };
  return c.json(config, 200, { "Cache-Control": "no-store" });
});

authRoutes.route("/passkey", passkeyLoginRoutes);

/**
 * Starts Google sign-in. `?add=1` adds another account to this browser
 * instead of replacing the session; the flag rides in the OAuth state cookie.
 */
authRoutes.get("/google", (c) => {
  let state: string = crypto.randomUUID();
  const port = c.req.query("desktop_port");
  const mobile = c.req.query("mobile");
  if (port !== undefined) {
    const flow = desktopFlow(port, c.req.query("nonce") ?? "", c.req.query("challenge") ?? "");
    if (!flow) return c.json({ error: "Invalid desktop sign-in." }, 400);
    state += `.native.${flow.port}.${flow.nonce}.${flow.challenge}`;
  } else if (mobile === "1") {
    const flow = mobileFlow(c.req.query("nonce") ?? "", c.req.query("challenge") ?? "");
    if (!flow) return c.json({ error: "Invalid mobile sign-in." }, 400);
    state += `.mobile.${flow.nonce}.${flow.challenge}`;
  }
  setOAuthStateCookie(c, state, port === undefined && mobile !== "1" && c.req.query("add") === "1");

  const redirectUri = `${c.env.APP_URL}/auth/callback`;
  const params = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });

  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

authRoutes.get("/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const expected = consumeOAuthStateCookie(c);

  const flow = state && state === expected?.state ? desktopFromState(state) : null;
  if (flow && c.req.query("error") === "access_denied") {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    return c.redirect(nativeCancelUrl(flow));
  }

  if (!code || !state || !expected || state !== expected.state) {
    return c.html(authErrorPage("Sign-in expired", "That sign-in took too long or was opened twice. Please try again."), 400);
  }
  const adding = expected.add;
  const retryHref = flow ? nativeRetryHref(flow) : adding ? "/auth/google?add=1" : "/auth/google";

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: c.env.GOOGLE_CLIENT_ID,
      client_secret: c.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${c.env.APP_URL}/auth/callback`,
      grant_type: "authorization_code",
    }),
  });

  if (!tokenRes.ok) {
    return c.html(authErrorPage("Google didn't respond", "We couldn't finish signing you in with Google. Please try again."), 502);
  }

  const tokens = (await tokenRes.json()) as { access_token?: string };
  if (!tokens.access_token) {
    return c.html(authErrorPage("Google didn't respond", "We couldn't finish signing you in with Google. Please try again."), 502);
  }

  const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!profileRes.ok) {
    return c.html(authErrorPage("Google didn't respond", "We couldn't read your Google profile. Please try again."), 502);
  }

  const profile = (await profileRes.json()) as {
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };

  if (flow) {
    if (!profile.email || !profile.email_verified || !isAllowedEmail(c.env, profile.email)) {
      return c.html(
        authErrorPage(
          "This account can't use Orbit",
          `${profile.email ?? "This Google account"} isn't on this Orbit's list of allowed accounts.`,
          retryHref
        ),
        403
      );
    }
    const user: SessionUser = {
      email: profile.email.toLowerCase(),
      name: profile.name,
      picture: profile.picture,
    };
    // Preserve the browser's independent Orbit session.
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    return c.redirect(await desktopCallback(c.env.DB, flow, user));
  }

  const result =
    profile.email && profile.email_verified
      ? await signIn(c, { email: profile.email, name: profile.name, picture: profile.picture }, { adding })
      : "not_allowed";
  if (result === "not_allowed") {
    return c.html(
      authErrorPage(
        "This account can't use Orbit",
        `${profile.email ?? "This Google account"} isn't on this Orbit's list of allowed accounts.`,
        retryHref
      ),
      403
    );
  }
  if (result === "too_many") {
    return c.html(
      authErrorPage(
        "Too many accounts",
        `You can stay signed in to up to ${MAX_ACCOUNTS} accounts. Sign out of one, then add this one.`,
        "/"
      ),
      400
    );
  }

  return c.redirect("/");
});

/** Prevent a desktop client waiting for a callback from an unconfigured server. */
authRoutes.get("/desktop", async (c) => {
  c.header("Cache-Control", "no-store");
  try {
    await c.env.DB.select({ ok: sql<number>`1` }).from(desktopLoginCodes).limit(1);
    return c.json({ protocol: 1 });
  } catch {
    return c.json({ error: "Desktop sign-in unavailable." }, 503);
  }
});

/** The native client receives its own session over HTTPS, never in a URL. */
authRoutes.post("/desktop", requireSameOrigin, async (c) => {
  c.header("Cache-Control", "no-store");
  const body = await c.req.json<{ code?: unknown; verifier?: unknown }>().catch(() => null);
  if (!isProof(body?.code) || !isProof(body?.verifier)) return c.json({ error: "Invalid desktop sign-in." }, 400);
  const user = await redeemDesktopCode(c.env.DB, body.code, body.verifier);
  if (!user || !isAllowedEmail(c.env, user.email)) return c.json({ error: "Sign-in expired. Try again." }, 401);
  const session = await readSession(c);
  const others = (session ? allowedOnly(c, session)?.accounts ?? [] : []).filter((a) => a.email !== user.email);
  if (others.length >= MAX_ACCOUNTS) return c.json({ error: "Sign out of one account before adding another." }, 400);
  const next = { accounts: [...others, user], active: user.email };
  await writeSession(c, next);
  return c.json({ ok: true, ...sessionBody(next) });
});

/** Mobile client capability check (same PKCE table as desktop, deep-link callback). */
authRoutes.get("/mobile", async (c) => {
  c.header("Cache-Control", "no-store");
  try {
    await c.env.DB.select({ ok: sql<number>`1` }).from(desktopLoginCodes).limit(1);
    return c.json({ protocol: 1, scheme: "orbit", devBypass: isDevBypass(c.env) });
  } catch {
    return c.json({ error: "Mobile sign-in unavailable." }, 503);
  }
});

/** Exchanges the one-time mobile PKCE code for a signed X-Orbit-Session token. */
authRoutes.post("/mobile", async (c) => {
  c.header("Cache-Control", "no-store");
  const body = await c.req.json<{ code?: unknown; verifier?: unknown }>().catch(() => null);
  if (!isProof(body?.code) || !isProof(body?.verifier)) return c.json({ error: "Invalid mobile sign-in." }, 400);
  const user = await redeemDesktopCode(c.env.DB, body.code, body.verifier);
  if (!user || !isAllowedEmail(c.env, user.email)) return c.json({ error: "Sign-in expired. Try again." }, 401);
  const existing = hasSessionHeader(c) ? await readSession(c) : null;
  const others = (existing ? allowedOnly(c, existing)?.accounts ?? [] : []).filter((a) => a.email !== user.email);
  if (others.length >= MAX_ACCOUNTS) return c.json({ error: "Sign out of one account before adding another." }, 400);
  const next: Session = { accounts: [...others, user], active: user.email };
  const token = await signSessionToken(next, c.env.SESSION_SECRET);
  return c.json({ ok: true, token, ...sessionBody(next) });
});

/** Local-only dev bypass sign-in for Expo simulators without Google OAuth credentials. */
authRoutes.post("/mobile/dev", async (c) => {
  c.header("Cache-Control", "no-store");
  if (!isDevBypass(c.env)) return c.json({ error: "Not found" }, 404);
  const accounts = devBypassAccounts(c.env);
  const next: Session = { accounts, active: accounts[0]!.email };
  const token = await signSessionToken(next, c.env.SESSION_SECRET);
  return c.json({ ok: true, token, ...sessionBody(next) });
});

/** Makes another account that is already signed in on this browser/device the active one. */
const switchSchema = z.object({ email: z.string().trim().min(3).max(320) });

authRoutes.post("/switch", async (c) => {
  const viaHeader = hasSessionHeader(c);
  if (!viaHeader && !isSameOriginRequest(c)) return c.json({ error: "Forbidden origin" }, 403);
  const parsed = switchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Send the email of the account to switch to." }, 400);
  const email = parsed.data.email.toLowerCase();

  const session = await readSession(c);
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  const allowed = allowedOnly(c, session);
  // Only an account in this signed session that is still allowed: anything else is refused.
  if (!allowed || !allowed.accounts.some((a) => a.email === email)) {
    if (!allowed && !viaHeader) clearSessionCookie(c);
    else if (allowed && allowed.accounts.length !== session.accounts.length) await writeSession(c, allowed);
    return c.json({ error: "That account isn't signed in on this device." }, 403);
  }

  const next: Session = { accounts: allowed.accounts, active: email };
  const token = await writeSession(c, next);
  return c.json({ ok: true, ...(viaHeader ? { token } : {}), ...sessionBody(next) });
});

/**
 * Signs out of the active account; the next signed-in account (if any)
 * becomes active. `{ "all": true }` (or ?all=1) signs out of every account.
 */
authRoutes.post("/logout", async (c) => {
  const viaHeader = hasSessionHeader(c);
  if (!viaHeader && !isSameOriginRequest(c)) return c.json({ error: "Forbidden origin" }, 403);
  const body = (await c.req.json().catch(() => null)) as { all?: unknown } | null;
  const all = body?.all === true || c.req.query("all") === "1";
  const session = await readSession(c);
  const allowed = session ? allowedOnly(c, session) : null;

  // The active account was already dropped (taken off the allowlist): that is the sign-out.
  if (!all && session && allowed && allowed.active !== session.active) {
    const token = await writeSession(c, allowed);
    return c.json({ ok: true, ...(viaHeader ? { token } : {}), ...sessionBody(allowed) });
  }

  if (all || !allowed || allowed.accounts.length <= 1) {
    if (!viaHeader) clearSessionCookie(c);
    return c.json({ ok: true, ...(viaHeader ? { token: null } : {}), user: null, accounts: [] });
  }

  const index = allowed.accounts.findIndex((a) => a.email === allowed.active);
  const accounts = allowed.accounts.filter((a) => a.email !== allowed.active);
  const next: Session = { accounts, active: accounts[index % accounts.length]!.email };
  const token = await writeSession(c, next);
  return c.json({ ok: true, ...(viaHeader ? { token } : {}), ...sessionBody(next) });
});

/** The active account and every account signed in on this browser (no secrets). */
authRoutes.get("/me", requireAuth, (c) => {
  return c.json({ user: c.get("user"), accounts: c.get("accounts") });
});

