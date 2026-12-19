import { and, eq, gt, lte } from "drizzle-orm";
import type { Db } from "../db/client";
import { desktopLoginCodes } from "../db/schema";
import type { SessionUser } from "../env";

/**
 * Google's callback stays on the server. The browser only carries an opaque
 * code back to a short-lived listener on the user's own computer. The desktop
 * proves possession of a separate 256-bit verifier before receiving a cookie.
 */
const HEX = /^[0-9a-f]{64}$/;
const NONCE = /^[0-9a-f]{32}$/;
export const isProof = (s: unknown): s is string => typeof s === "string" && HEX.test(s);

export interface DesktopFlow {
  kind: "desktop";
  port: number;
  nonce: string;
  challenge: string;
}

export interface MobileFlow {
  kind: "mobile";
  nonce: string;
  challenge: string;
}

export type NativeFlow = DesktopFlow | MobileFlow;

export const MOBILE_CALLBACK_URL = "orbit://auth/callback";

// Don't accept arbitrary redirect URLs. Include these fields in the OAuth
// state so they are verified by the existing same-browser state cookie.
export function desktopFlow(port: string, nonce: string, challenge: string): DesktopFlow | null {
  if (!/^\d{4,5}$/.test(port) || +port < 1024 || +port > 65535) return null;
  if (!NONCE.test(nonce) || !isProof(challenge)) return null;
  return { kind: "desktop", port: +port, nonce, challenge };
}

export function mobileFlow(nonce: string, challenge: string): MobileFlow | null {
  if (!NONCE.test(nonce) || !isProof(challenge)) return null;
  return { kind: "mobile", nonce, challenge };
}

export function desktopFromState(state: string): NativeFlow | null {
  const [, tag, a, b, c] = state.split(".");
  if (tag === "native") return desktopFlow(a ?? "", b ?? "", c ?? "");
  if (tag === "mobile") return mobileFlow(a ?? "", b ?? "");
  return null;
}

export function nativeCancelUrl(flow: NativeFlow): string {
  const base = flow.kind === "mobile" ? MOBILE_CALLBACK_URL : `http://127.0.0.1:${flow.port}/orbit/callback`;
  return `${base}?state=${flow.nonce}&error=cancelled`;
}

export function nativeRetryHref(flow: NativeFlow): string {
  return flow.kind === "mobile"
    ? `/auth/google?mobile=1&nonce=${flow.nonce}&challenge=${flow.challenge}`
    : `/auth/google?desktop_port=${flow.port}&nonce=${flow.nonce}&challenge=${flow.challenge}`;
}

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
}

export async function desktopCallback(db: Db, flow: NativeFlow, user: SessionUser): Promise<string> {
  const code = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "");
  const codeHash = await digest(code);
  const now = Date.now();
  await db.transaction(async (tx) => {
    await tx.delete(desktopLoginCodes).where(lte(desktopLoginCodes.expiresAt, now));
    await tx.insert(desktopLoginCodes).values({
      codeHash,
      challenge: flow.challenge,
      profile: JSON.stringify(user),
      expiresAt: now + 90_000,
    });
  });
  const base = flow.kind === "mobile" ? MOBILE_CALLBACK_URL : `http://127.0.0.1:${flow.port}/orbit/callback`;
  return `${base}?state=${flow.nonce}&code=${code}`;
}

export async function redeemDesktopCode(db: Db, code: string, verifier: string): Promise<SessionUser | null> {
  if (!isProof(code) || !isProof(verifier)) return null;
  // One atomic consume: a failed proof cannot burn a valid code, and two
  // concurrent redemptions cannot both receive a session.
  const [row] = await db
    .delete(desktopLoginCodes)
    .where(
      and(
        eq(desktopLoginCodes.codeHash, await digest(code)),
        eq(desktopLoginCodes.challenge, await digest(verifier)),
        gt(desktopLoginCodes.expiresAt, Date.now())
      )
    )
    .returning({ profile: desktopLoginCodes.profile });
  return row ? (JSON.parse(row.profile) as SessionUser) : null;
}
