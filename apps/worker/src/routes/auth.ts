import { Hono } from "hono";
import { z } from "zod";
import type { AuthConfig } from "@orbit/shared";
import type { AppBindings } from "../env";
import {
  MAX_ACCOUNTS,
  activeUser,
  allowedOnly,
  clearSessionCookie,
  consumeOAuthStateCookie,
  readSession,
  requireAuth,
  setOAuthStateCookie,
  signIn,
  writeSession,
  type Session,
} from "../middleware/auth";
import { requireSameOrigin } from "../middleware/origin";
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
  const state = crypto.randomUUID();
  setOAuthStateCookie(c, state, c.req.query("add") === "1");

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

  if (!code || !state || !expected || state !== expected.state) {
    return c.html(authErrorPage("Sign-in expired", "That sign-in took too long or was opened twice. Please try again."), 400);
  }
  const adding = expected.add;
  const retryHref = adding ? "/auth/google?add=1" : "/auth/google";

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

/** Makes another account that is already signed in on this browser the active one. */
const switchSchema = z.object({ email: z.string().trim().min(3).max(320) });

authRoutes.post("/switch", requireSameOrigin, async (c) => {
  const parsed = switchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Send the email of the account to switch to." }, 400);
  const email = parsed.data.email.toLowerCase();

  const session = await readSession(c);
  if (!session) return c.json({ error: "Unauthorized" }, 401);
  const allowed = allowedOnly(c, session);
  // Only an account in this signed cookie that is still allowed: anything else is refused.
  if (!allowed || !allowed.accounts.some((a) => a.email === email)) {
    if (!allowed) clearSessionCookie(c);
    else if (allowed.accounts.length !== session.accounts.length) await writeSession(c, allowed);
    return c.json({ error: "That account isn't signed in on this browser." }, 403);
  }

  const next: Session = { accounts: allowed.accounts, active: email };
  await writeSession(c, next);
  return c.json({ ok: true, ...sessionBody(next) });
});

/**
 * Signs out of the active account; the next signed-in account (if any)
 * becomes active. `{ "all": true }` (or ?all=1) signs out of every account.
 */
authRoutes.post("/logout", requireSameOrigin, async (c) => {
  const body = (await c.req.json().catch(() => null)) as { all?: unknown } | null;
  const all = body?.all === true || c.req.query("all") === "1";
  const session = await readSession(c);
  const allowed = session ? allowedOnly(c, session) : null;

  // The active account was already dropped (taken off the allowlist): that is the sign-out.
  if (!all && session && allowed && allowed.active !== session.active) {
    await writeSession(c, allowed);
    return c.json({ ok: true, ...sessionBody(allowed) });
  }

  if (all || !allowed || allowed.accounts.length <= 1) {
    clearSessionCookie(c);
    return c.json({ ok: true, user: null, accounts: [] });
  }

  const index = allowed.accounts.findIndex((a) => a.email === allowed.active);
  const accounts = allowed.accounts.filter((a) => a.email !== allowed.active);
  const next: Session = { accounts, active: accounts[index % accounts.length]!.email };
  await writeSession(c, next);
  return c.json({ ok: true, ...sessionBody(next) });
});

/** The active account and every account signed in on this browser (no secrets). */
authRoutes.get("/me", requireAuth, (c) => {
  return c.json({ user: c.get("user"), accounts: c.get("accounts") });
});

