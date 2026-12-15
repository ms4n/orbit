import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { renamePasskeySchema } from "@orbit/shared";
import type { AppBindings } from "../env";
import { MAX_ACCOUNTS, requireAuth, signIn } from "../middleware/auth";
import { requireSameOrigin } from "../middleware/origin";
import { rateLimit } from "../middleware/rate-limit";
import { CHALLENGE_TTL_MS, PasskeyService } from "../services/passkey-service";
import { HttpError } from "../services/task-service";

/**
 * Passkeys. Sign-in (public) is mounted at /auth/passkey; managing an
 * account's passkeys (session cookie only, never API tokens: requireAuth
 * reads nothing but the cookie) at /api/v1/passkeys. Every state change
 * checks the origin. The challenge id rides in an HttpOnly, SameSite=Strict
 * cookie scoped to each flow's path.
 */

const LOGIN_COOKIE = "orbit_passkey_login";
const LOGIN_PATH = "/auth/passkey";
const REGISTER_COOKIE = "orbit_passkey_register";
const REGISTER_PATH = "/api/v1/passkeys";

/** A WebAuthn response is a few KB; anything far bigger is not one. */
const limitBody = bodyLimit({
  maxSize: 64 * 1024,
  onError: (c) => c.json({ error: "Request too large" }, 413),
});

function service(c: Context<AppBindings>) {
  return new PasskeyService(c.env.DB, c.env);
}

function setChallengeCookie(c: Context<AppBindings>, name: string, path: string, id: string) {
  setCookie(c, name, id, {
    httpOnly: true,
    secure: c.env.APP_URL.startsWith("https://"),
    sameSite: "Strict",
    path,
    maxAge: CHALLENGE_TTL_MS / 1000,
  });
}

/** Reads and clears the challenge cookie: one attempt per challenge, pass or fail. */
function takeChallengeCookie(c: Context<AppBindings>, name: string, path: string): string | undefined {
  const id = getCookie(c, name);
  deleteCookie(c, name, { path });
  return id;
}

async function responseField(c: Context<AppBindings>): Promise<unknown> {
  const body = (await c.req.json().catch(() => null)) as { response?: unknown } | null;
  if (!body || typeof body.response !== "object" || body.response === null) {
    throw new HttpError(400, "Send the passkey response.");
  }
  return body.response;
}

function onError(err: Error, c: Context<AppBindings>) {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status as 400 | 403 | 404 | 409);
  console.error("[Orbit Passkeys] request failed", err instanceof Error ? err.name : "error");
  return c.json({ error: "Internal Server Error" }, 500);
}

// Sign in: /auth/passkey

export const passkeyLoginRoutes = new Hono<AppBindings>();
passkeyLoginRoutes.onError(onError);
// Shared by both steps: 10 at once, then one every 6 seconds per IP.
const loginLimit = rateLimit({ burst: 10, perMinute: 10 });

passkeyLoginRoutes.post("/login/options", requireSameOrigin, loginLimit, async (c) => {
  const { options, challengeId } = await service(c).loginOptions();
  setChallengeCookie(c, LOGIN_COOKIE, LOGIN_PATH, challengeId);
  return c.json({ options }, 200, { "Cache-Control": "no-store" });
});

passkeyLoginRoutes.post("/login/verify", requireSameOrigin, loginLimit, limitBody, async (c) => {
  const challengeId = takeChallengeCookie(c, LOGIN_COOKIE, LOGIN_PATH);
  const response = await responseField(c);
  const user = await service(c).verifyLogin(challengeId, response);
  // The same sign-in as Google's: a fresh session for this account.
  const result = await signIn(c, user, { adding: false });
  if (result === "not_allowed") return c.json({ error: "This account can't use Orbit any more." }, 403);
  if (result === "too_many") {
    return c.json({ error: `You can stay signed in to up to ${MAX_ACCOUNTS} accounts.` }, 400);
  }
  return c.json({ ok: true }, 200, { "Cache-Control": "no-store" });
});

// Manage: /api/v1/passkeys

export const passkeyRoutes = new Hono<AppBindings>();
passkeyRoutes.onError(onError);
passkeyRoutes.use("*", requireAuth);

passkeyRoutes.get("/", async (c) => {
  return c.json({ passkeys: await service(c).list(c.get("user").email) }, 200, { "Cache-Control": "no-store" });
});

passkeyRoutes.post("/register/options", requireSameOrigin, async (c) => {
  const { options, challengeId } = await service(c).registerOptions(c.get("user"));
  setChallengeCookie(c, REGISTER_COOKIE, REGISTER_PATH, challengeId);
  return c.json({ options }, 200, { "Cache-Control": "no-store" });
});

passkeyRoutes.post("/register/verify", requireSameOrigin, limitBody, async (c) => {
  const challengeId = takeChallengeCookie(c, REGISTER_COOKIE, REGISTER_PATH);
  const response = await responseField(c);
  const passkey = await service(c).verifyRegistration(challengeId, c.get("user"), response, c.req.header("User-Agent"));
  return c.json({ passkey }, 201);
});

passkeyRoutes.patch("/:id", requireSameOrigin, limitBody, async (c) => {
  const parsed = renamePasskeySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Give the passkey a name (up to 60 characters)." }, 400);
  const passkey = await service(c).rename(c.get("user").email, c.req.param("id"), parsed.data.name);
  return c.json({ passkey });
});

passkeyRoutes.delete("/:id", requireSameOrigin, async (c) => {
  await service(c).remove(c.get("user").email, c.req.param("id"));
  return c.body(null, 204);
});
