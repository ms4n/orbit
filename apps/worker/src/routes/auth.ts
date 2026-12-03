import { Hono } from "hono";
import type { AppBindings } from "../env";
import {
  clearSessionCookie,
  consumeOAuthStateCookie,
  isAllowedEmail,
  requireAuth,
  setOAuthStateCookie,
  setSessionCookie,
} from "../middleware/auth";

export const authRoutes = new Hono<AppBindings>();

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** A small, readable page for sign-in problems (plain text gets downloaded as a file on iOS). */
function authErrorPage(title: string, message: string) {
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
<a href="/auth/google">Try another account</a>
</main></body></html>`;
}

authRoutes.get("/google", (c) => {
  const state = crypto.randomUUID();
  setOAuthStateCookie(c, state);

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
  const expectedState = consumeOAuthStateCookie(c);

  if (!code || !state || !expectedState || state !== expectedState) {
    return c.html(authErrorPage("Sign-in expired", "That sign-in took too long or was opened twice. Please try again."), 400);
  }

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

  if (!profile.email || !profile.email_verified || !isAllowedEmail(c.env, profile.email)) {
    return c.html(
      authErrorPage(
        "This account can't use Orbit",
        `${profile.email ?? "This Google account"} isn't on this Orbit's list of allowed accounts.`
      ),
      403
    );
  }

  await setSessionCookie(c, {
    email: profile.email,
    name: profile.name,
    picture: profile.picture,
  });

  return c.redirect("/");
});

authRoutes.post("/logout", (c) => {
  clearSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.get("/me", requireAuth, (c) => {
  return c.json({ user: c.get("user") });
});
