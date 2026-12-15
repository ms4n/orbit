import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, asc, eq, lt } from "drizzle-orm";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { Passkey } from "@orbit/shared";
import type { Env, SessionUser } from "../env";
import type { Db } from "../db/client";
import { passkeys, webauthnChallenges } from "../db/schema";
import { isAllowedEmail } from "../accounts";
import { HttpError } from "./task-service";

/**
 * Passkeys (WebAuthn) for allowlisted accounts. A passkey belongs to exactly
 * one account email. Challenges live in webauthn_challenges: single use
 * (deleted when checked), 5 minutes, bound to the flow and, for register, to
 * the account; the browser holds only the row id (an HttpOnly cookie).
 *
 * Errors are HttpErrors with short messages that never say whether an
 * account or a credential exists. Credential material is never logged.
 */

export type PasskeyFlow = "login" | "register";

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const CEREMONY_TIMEOUT_MS = 60_000;
const RP_NAME = "Orbit";
/** Plenty for one person; stops a runaway script filling the table. */
const MAX_PASSKEYS_PER_ACCOUNT = 20;

const LOGIN_FAILED = "That passkey didn't work. Try again, or sign in with Google.";
const EXPIRED = "That took too long. Please try again.";

type PasskeyRow = typeof passkeys.$inferSelect;

const B64URL = /^[A-Za-z0-9_-]+$/;
const TRANSPORTS = new Set(["ble", "cable", "hybrid", "internal", "nfc", "smart-card", "usb"]);

function toPasskey(row: PasskeyRow): Passkey {
  return {
    id: row.id,
    name: row.name,
    deviceType: row.deviceType,
    backedUp: row.backedUp === 1,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  };
}

/** Constant-time string equality (lengths are not secret). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** "Mac, Safari", "iPhone, Safari", "Windows, Chrome"; "Passkey" when unknown. */
export function passkeyNameFromUserAgent(ua: string | undefined): string {
  if (!ua) return "Passkey";
  const device = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /CrOS/.test(ua)
          ? "Chromebook"
          : /Macintosh|Mac OS X/.test(ua)
            ? "Mac"
            : /Windows/.test(ua)
              ? "Windows"
              : /Linux/.test(ua)
                ? "Linux"
                : null;
  const browser = /EdgA?\/|EdgiOS\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /SamsungBrowser\//.test(ua)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS\//.test(ua)
          ? "Firefox"
          : /Chrome\/|CriOS\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : null;
  const parts = [device, browser].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "Passkey";
}

export class PasskeyService {
  readonly #db: Db;
  readonly #env: Pick<Env, "APP_URL" | "PASSKEY_RP_ID" | "OWNER_EMAIL" | "ALLOWED_EMAILS" | "SESSION_SECRET">;
  readonly #now: () => number;

  constructor(
    db: Db,
    env: Pick<Env, "APP_URL" | "PASSKEY_RP_ID" | "OWNER_EMAIL" | "ALLOWED_EMAILS" | "SESSION_SECRET">,
    now: () => number = Date.now
  ) {
    this.#db = db;
    this.#env = env;
    this.#now = now;
  }

  get enabled(): boolean {
    return Boolean(this.#env.PASSKEY_RP_ID);
  }

  get #rpID(): string {
    const id = this.#env.PASSKEY_RP_ID;
    if (!id) throw new HttpError(404, "Passkeys are off on this server.");
    return id;
  }

  /** The browser's origin must be the app's own. */
  get #origin(): string {
    return new URL(this.#env.APP_URL).origin;
  }

  // Challenges

  async #issueChallenge(flow: PasskeyFlow, challenge: string, accountEmail: string | null): Promise<string> {
    const now = this.#now();
    const id = randomBytes(32).toString("base64url");
    // Housekeeping: abandoned ceremonies never pile up.
    await this.#db.delete(webauthnChallenges).where(lt(webauthnChallenges.expiresAt, new Date(now).toISOString()));
    await this.#db.insert(webauthnChallenges).values({
      id,
      flow,
      challenge,
      accountEmail,
      expiresAt: new Date(now + CHALLENGE_TTL_MS).toISOString(),
      createdAt: new Date(now).toISOString(),
    });
    return id;
  }

  /**
   * Takes the challenge out of the table (so it can never be used twice) and
   * checks it is unexpired and was issued for this flow and account.
   */
  async #consumeChallenge(id: string | undefined, flow: PasskeyFlow, accountEmail: string | null): Promise<string> {
    if (!id || id.length > 100 || !B64URL.test(id)) throw new HttpError(400, EXPIRED);
    const [row] = await this.#db
      .delete(webauthnChallenges)
      .where(and(eq(webauthnChallenges.id, id), eq(webauthnChallenges.flow, flow)))
      .returning();
    if (!row) throw new HttpError(400, EXPIRED);
    if (Date.parse(row.expiresAt) <= this.#now()) throw new HttpError(400, EXPIRED);
    if (flow === "register" && (!accountEmail || !row.accountEmail || !safeEqual(row.accountEmail, accountEmail))) {
      throw new HttpError(400, EXPIRED);
    }
    return row.challenge;
  }

  // Sign in (public)

  /** Discoverable credentials: the browser offers every passkey it has for this site, so nothing here names an account. */
  async loginOptions(): Promise<{ options: PublicKeyCredentialRequestOptionsJSON; challengeId: string }> {
    const options = await generateAuthenticationOptions({
      rpID: this.#rpID,
      allowCredentials: [],
      userVerification: "required",
      timeout: CEREMONY_TIMEOUT_MS,
    });
    const challengeId = await this.#issueChallenge("login", options.challenge, null);
    return { options, challengeId };
  }

  /**
   * Verifies a sign-in and returns the account to sign in. The signature,
   * challenge and counter are checked first; the allowlist after, so only
   * someone holding the passkey learns that an account was removed.
   */
  async verifyLogin(challengeId: string | undefined, response: unknown): Promise<SessionUser> {
    const rpID = this.#rpID;
    const challenge = await this.#consumeChallenge(challengeId, "login", null);
    const assertion = response as AuthenticationResponseJSON | null;
    const credentialId = assertion?.id;
    if (typeof credentialId !== "string" || credentialId.length > 1400 || !B64URL.test(credentialId)) {
      throw new HttpError(400, LOGIN_FAILED);
    }
    const [row] = await this.#db.select().from(passkeys).where(eq(passkeys.credentialId, credentialId)).limit(1);
    if (!row) throw new HttpError(400, LOGIN_FAILED);

    let info;
    try {
      const result = await verifyAuthenticationResponse({
        response: assertion as AuthenticationResponseJSON,
        expectedChallenge: (c) => safeEqual(c, challenge),
        expectedOrigin: this.#origin,
        expectedRPID: rpID,
        credential: {
          id: row.credentialId,
          publicKey: Buffer.from(row.publicKey, "base64url"),
          counter: row.counter,
          transports: splitTransports(row.transports),
        },
        requireUserVerification: true,
      });
      if (!result.verified) throw new Error("not verified");
      info = result.authenticationInfo;
    } catch {
      // The library's message can quote response fields: never log or return it.
      throw new HttpError(400, LOGIN_FAILED);
    }

    // Signature counters only move forward (0 forever: the authenticator doesn't count).
    if ((info.newCounter > 0 || row.counter > 0) && info.newCounter <= row.counter) {
      throw new HttpError(400, LOGIN_FAILED);
    }
    if (!isAllowedEmail(this.#env, row.accountEmail)) {
      throw new HttpError(403, "This account can't use Orbit any more.");
    }

    // Compare-and-set on the counter: two uses of one assertion can't both pass.
    const updated = await this.#db
      .update(passkeys)
      .set({
        counter: info.newCounter,
        lastUsedAt: new Date(this.#now()).toISOString(),
        backedUp: info.credentialBackedUp ? 1 : 0,
        deviceType: info.credentialDeviceType,
      })
      .where(and(eq(passkeys.id, row.id), eq(passkeys.counter, row.counter)))
      .returning({ id: passkeys.id });
    if (updated.length === 0) throw new HttpError(400, LOGIN_FAILED);

    return {
      email: row.accountEmail,
      ...(row.accountName ? { name: row.accountName } : {}),
      ...(row.accountPicture ? { picture: row.accountPicture } : {}),
    };
  }

  // Management (signed in)

  async list(email: string): Promise<Passkey[]> {
    const rows = await this.#db
      .select()
      .from(passkeys)
      .where(eq(passkeys.accountEmail, norm(email)))
      .orderBy(asc(passkeys.createdAt));
    return rows.map(toPasskey);
  }

  async registerOptions(user: SessionUser): Promise<{ options: PublicKeyCredentialCreationOptionsJSON; challengeId: string }> {
    const rpID = this.#rpID;
    const email = norm(user.email);
    const existing = await this.#db
      .select({ credentialId: passkeys.credentialId, transports: passkeys.transports })
      .from(passkeys)
      .where(eq(passkeys.accountEmail, email));
    if (existing.length >= MAX_PASSKEYS_PER_ACCOUNT) {
      throw new HttpError(400, `You can have up to ${MAX_PASSKEYS_PER_ACCOUNT} passkeys. Remove one first.`);
    }
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID,
      userName: email,
      userDisplayName: user.name?.trim() || email,
      userID: this.#userHandle(email),
      attestationType: "none",
      timeout: CEREMONY_TIMEOUT_MS,
      excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: splitTransports(p.transports) })),
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
    });
    const challengeId = await this.#issueChallenge("register", options.challenge, email);
    return { options, challengeId };
  }

  async verifyRegistration(
    challengeId: string | undefined,
    user: SessionUser,
    response: unknown,
    userAgent: string | undefined
  ): Promise<Passkey> {
    const rpID = this.#rpID;
    const email = norm(user.email);
    const challenge = await this.#consumeChallenge(challengeId, "register", email);
    let info;
    try {
      const result = await verifyRegistrationResponse({
        response: response as RegistrationResponseJSON,
        expectedChallenge: (c) => safeEqual(c, challenge),
        expectedOrigin: this.#origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
      if (!result.verified) throw new Error("not verified");
      info = result.registrationInfo;
    } catch {
      throw new HttpError(400, "Couldn't add the passkey. Please try again.");
    }

    const { credential } = info;
    const now = new Date(this.#now()).toISOString();
    const row: PasskeyRow = {
      id: randomUUID(),
      accountEmail: email,
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString("base64url"),
      counter: credential.counter,
      transports: (credential.transports ?? []).filter((t) => TRANSPORTS.has(t)).join(","),
      deviceType: info.credentialDeviceType,
      backedUp: info.credentialBackedUp ? 1 : 0,
      name: passkeyNameFromUserAgent(userAgent),
      accountName: user.name?.slice(0, 120) ?? null,
      accountPicture: user.picture?.startsWith("https://") ? user.picture.slice(0, 500) : null,
      createdAt: now,
      lastUsedAt: null,
    };
    const inserted = await this.#db
      .insert(passkeys)
      .values(row)
      .onConflictDoNothing({ target: passkeys.credentialId })
      .returning({ id: passkeys.id });
    if (inserted.length === 0) throw new HttpError(409, "This passkey is already saved.");
    return toPasskey(row);
  }

  async rename(email: string, id: string, name: string): Promise<Passkey> {
    const [row] = await this.#db
      .update(passkeys)
      .set({ name })
      .where(and(eq(passkeys.id, id), eq(passkeys.accountEmail, norm(email))))
      .returning();
    if (!row) throw new HttpError(404, "Passkey not found");
    return toPasskey(row);
  }

  async remove(email: string, id: string): Promise<void> {
    const deleted = await this.#db
      .delete(passkeys)
      .where(and(eq(passkeys.id, id), eq(passkeys.accountEmail, norm(email))))
      .returning({ id: passkeys.id });
    if (deleted.length === 0) throw new HttpError(404, "Passkey not found");
  }

  /**
   * The WebAuthn user handle: stable per account (so a second registration on
   * the same device replaces rather than duplicates), and not the email.
   */
  #userHandle(email: string): Uint8Array<ArrayBuffer> {
    const mac = createHmac("sha256", this.#env.SESSION_SECRET).update(`orbit-passkey-user:${email}`).digest();
    return new Uint8Array(mac.buffer.slice(mac.byteOffset, mac.byteOffset + 32)) as Uint8Array<ArrayBuffer>;
  }
}

const norm = (email: string) => email.trim().toLowerCase();

function splitTransports(value: string): AuthenticatorTransport[] {
  return value
    .split(",")
    .filter((t) => TRANSPORTS.has(t)) as AuthenticatorTransport[];
}

