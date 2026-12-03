import { Hono } from "hono";
import type { AppBindings } from "../env";
import {
  clearSessionCookie,
  consumeOAuthStateCookie,
  requireAuth,
  setOAuthStateCookie,
  setSessionCookie,
} from "../middleware/auth";

export const authRoutes = new Hono<AppBindings>();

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
    return c.text("Invalid OAuth state. Please try signing in again.", 400);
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
    return c.text("Google token exchange failed.", 502);
  }

  const tokens = (await tokenRes.json()) as { access_token?: string };
  if (!tokens.access_token) {
    return c.text("Missing access token from Google.", 502);
  }

  const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!profileRes.ok) {
    return c.text("Failed to fetch Google user profile.", 502);
  }

  const profile = (await profileRes.json()) as {
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };

  if (
    !profile.email ||
    !profile.email_verified ||
    profile.email.toLowerCase() !== c.env.OWNER_EMAIL.toLowerCase()
  ) {
    return c.text("403 Forbidden: This Orbit instance is restricted to its owner.", 403);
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
