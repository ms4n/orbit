import type { Env, SessionUser } from "../env";

/**
 * Google's callback stays on the Worker. The browser only carries an opaque
 * code back to a short-lived listener on the user's own computer. The desktop
 * proves possession of a separate 256-bit verifier before receiving a cookie.
 */
const HEX = /^[0-9a-f]{64}$/;
const NONCE = /^[0-9a-f]{32}$/;
export const isProof = (s: unknown): s is string => typeof s === "string" && HEX.test(s);

interface DesktopFlow {
  port: number;
  nonce: string;
  challenge: string;
}

// Don't accept arbitrary redirect URLs. Include these fields in the OAuth
// state so they are verified by the existing same-browser state cookie.
export function desktopFlow(port: string, nonce: string, challenge: string): DesktopFlow | null {
  if (!/^\d{4,5}$/.test(port) || +port < 1024 || +port > 65535) return null;
  if (!NONCE.test(nonce) || !isProof(challenge)) return null;
  return { port: +port, nonce, challenge };
}

export function desktopFromState(state: string): DesktopFlow | null {
  const [, tag, port, nonce, challenge] = state.split(".");
  return tag === "native" ? desktopFlow(port ?? "", nonce ?? "", challenge ?? "") : null;
}

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
}

export async function desktopCallback(
  db: Env["DB"],
  flow: DesktopFlow,
  user: SessionUser
): Promise<string> {
  const code = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
  const now = Date.now();
  await db.batch([
    db.prepare("DELETE FROM desktop_login_codes WHERE expires_at <= ?").bind(now),
    db.prepare("INSERT INTO desktop_login_codes(code_hash,challenge,profile,expires_at) VALUES(?,?,?,?)")
      .bind(await digest(code), flow.challenge, JSON.stringify(user), now + 90_000),
  ]);
  return `http://127.0.0.1:${flow.port}/orbit/callback?state=${flow.nonce}&code=${code}`;
}

export async function redeemDesktopCode(
  db: Env["DB"],
  code: string,
  verifier: string
): Promise<SessionUser | null> {
  if (!isProof(code) || !isProof(verifier)) return null;
  // One atomic consume: a failed proof cannot burn a valid code, and two
  // concurrent redemptions cannot both receive a session.
  const row = await db.prepare(
    "DELETE FROM desktop_login_codes WHERE code_hash=? AND challenge=? AND expires_at>? RETURNING profile"
  ).bind(await digest(code), await digest(verifier), Date.now()).first<{ profile: string }>();
  return row ? (JSON.parse(row.profile) as SessionUser) : null;
}
