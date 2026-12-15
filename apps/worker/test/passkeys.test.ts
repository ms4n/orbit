/**
 * Passkey flows end to end through the app, against a real Postgres, with a
 * software authenticator (node:crypto, P-256) that makes valid attestations
 * and assertions.
 *
 *   TEST_DATABASE_URL=postgres://...@localhost:5491/orbit_test pnpm --filter @orbit/worker test
 *
 * The database is migrated and its passkey tables emptied: never point this
 * at real data.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { sql } from "drizzle-orm";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { createApp } from "../src/app";
import { createDb, createPool } from "../src/db/client";
import type { Env } from "../src/env";
import { runMigrations } from "../src/migrate";
import { signSessionToken, verifySessionToken } from "../src/middleware/auth";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://orbit.test";
const RP_ID = "orbit.test";
const OWNER = "owner@example.com";
const SECOND = "second@example.com";
const MAC_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

const b64url = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

/** A platform authenticator in software: one P-256 credential. */
class SoftAuthenticator {
  readonly credentialId = randomBytes(16);
  readonly #key: { publicKey: KeyObject; privateKey: KeyObject } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  userHandle = "";
  counter = 0;
  constructor(readonly origin = ORIGIN, readonly rpId = RP_ID) {}

  #coseKey(): Uint8Array {
    const jwk = this.#key.publicKey.export({ format: "jwk" });
    return isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, Buffer.from(jwk.x!, "base64url")],
        [-3, Buffer.from(jwk.y!, "base64url")],
      ])
    );
  }

  #authData(withCredential: boolean): Buffer {
    // UP | UV | BE | BS, plus AT when the credential is attached.
    const flags = 0x01 | 0x04 | 0x08 | 0x10 | (withCredential ? 0x40 : 0);
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const parts = [sha256(this.rpId), Buffer.from([flags]), counter];
    if (withCredential) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(this.credentialId.length);
      parts.push(Buffer.alloc(16), len, this.credentialId, Buffer.from(this.#coseKey()));
    }
    return Buffer.concat(parts);
  }

  register(options: PublicKeyCredentialCreationOptionsJSON): RegistrationResponseJSON {
    this.userHandle = options.user.id;
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin: this.origin, crossOrigin: false })
    );
    const attestationObject = isoCBOR.encode(
      new Map<string, unknown>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", this.#authData(true)],
      ]) as never
    );
    return {
      id: b64url(this.credentialId),
      rawId: b64url(this.credentialId),
      type: "public-key",
      response: {
        clientDataJSON: b64url(clientDataJSON),
        attestationObject: b64url(attestationObject),
        transports: ["internal", "hybrid"],
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }

  /** Signs an assertion; `challenge` overrides the one in the options. */
  login(options: PublicKeyCredentialRequestOptionsJSON, opts: { challenge?: string; bump?: number } = {}): AuthenticationResponseJSON {
    this.counter += opts.bump ?? 1;
    const authData = this.#authData(false);
    const clientDataJSON = Buffer.from(
      JSON.stringify({ type: "webauthn.get", challenge: opts.challenge ?? options.challenge, origin: this.origin, crossOrigin: false })
    );
    const signature = sign("sha256", Buffer.concat([authData, sha256(clientDataJSON)]), this.#key.privateKey);
    return {
      id: b64url(this.credentialId),
      rawId: b64url(this.credentialId),
      type: "public-key",
      response: {
        clientDataJSON: b64url(clientDataJSON),
        authenticatorData: b64url(authData),
        signature: b64url(signature),
        userHandle: this.userHandle,
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }
}

const skip = !DATABASE_URL && "TEST_DATABASE_URL is not set";

describe("passkeys", { skip }, () => {
  const pool = createPool(DATABASE_URL ?? "postgres://unused");
  const db = createDb(pool);
  const app = createApp();
  let env: Env;
  let ipCounter = 0;

  const baseEnv = (): Env => ({
    DB: db,
    APP_URL: ORIGIN,
    OWNER_EMAIL: OWNER,
    ALLOWED_EMAILS: SECOND,
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    SESSION_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
    PASSKEY_RP_ID: RP_ID,
  });

  /** One request: JSON body, cookies in, Set-Cookie values out. A fresh client IP each time unless given. */
  async function call(
    method: string,
    path: string,
    opts: { body?: unknown; cookies?: Record<string, string>; headers?: Record<string, string>; ip?: string; envOverride?: Env } = {}
  ) {
    const headers: Record<string, string> = {
      Origin: ORIGIN,
      "Content-Type": "application/json",
      "X-Forwarded-For": opts.ip ?? `203.0.113.${++ipCounter % 250}`,
      ...opts.headers,
    };
    const cookie = Object.entries(opts.cookies ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    if (cookie) headers.Cookie = cookie;
    const res = await app.request(
      path,
      { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
      opts.envOverride ?? env
    );
    const setCookies: Record<string, string> = {};
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const i = pair!.indexOf("=");
      setCookies[pair!.slice(0, i)] = pair!.slice(i + 1);
    }
    const text = await res.text();
    const json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    return { status: res.status, json, setCookies, headers: res.headers };
  }

  const session = async (email: string, name = "Test Person") => ({
    orbit_session: await signSessionToken({ accounts: [{ email, name }], active: email }, env.SESSION_SECRET),
  });

  async function registerPasskey(email: string, auth = new SoftAuthenticator()) {
    const cookies = await session(email);
    const opts = await call("POST", "/api/v1/passkeys/register/options", { cookies });
    assert.equal(opts.status, 200, JSON.stringify(opts.json));
    const challenge = opts.setCookies.orbit_passkey_register!;
    const verify = await call("POST", "/api/v1/passkeys/register/verify", {
      cookies: { ...cookies, orbit_passkey_register: challenge },
      body: { response: auth.register(opts.json!.options as PublicKeyCredentialCreationOptionsJSON) },
      headers: { "User-Agent": MAC_SAFARI },
    });
    return { auth, opts, verify, cookies };
  }

  async function loginOptions(ip?: string) {
    const res = await call("POST", "/auth/passkey/login/options", { ip });
    assert.equal(res.status, 200);
    return { options: res.json!.options as PublicKeyCredentialRequestOptionsJSON, cookie: res.setCookies.orbit_passkey_login! };
  }

  const loginVerify = (cookie: string | undefined, response: unknown, envOverride?: Env) =>
    call("POST", "/auth/passkey/login/verify", {
      cookies: cookie ? { orbit_passkey_login: cookie } : {},
      body: { response },
      envOverride,
    });

  before(async () => {
    await runMigrations(DATABASE_URL!, undefined, () => {});
    await db.execute(sql`TRUNCATE passkeys, webauthn_challenges`);
    env = baseEnv();
  });

  after(async () => {
    await pool.end();
  });

  test("config says passkeys are on only with PASSKEY_RP_ID", async () => {
    assert.deepEqual((await call("GET", "/auth/config")).json, { passkeys: true });
    const off = await call("GET", "/auth/config", { envOverride: { ...env, PASSKEY_RP_ID: undefined } });
    assert.deepEqual(off.json, { passkeys: false });
  });

  test("register, list, then sign in with the passkey", async () => {
    const { auth, opts, verify } = await registerPasskey(OWNER);
    const options = opts.json!.options as PublicKeyCredentialCreationOptionsJSON;
    assert.equal(options.rp.id, RP_ID);
    assert.equal(options.user.name, OWNER);
    assert.equal(options.user.displayName, "Test Person");
    assert.equal(options.authenticatorSelection?.residentKey, "required");
    assert.equal(options.authenticatorSelection?.userVerification, "required");
    assert.equal(verify.status, 201, JSON.stringify(verify.json));
    const passkey = verify.json!.passkey as { id: string; name: string; deviceType: string; backedUp: boolean };
    assert.equal(passkey.name, "Mac, Safari");
    assert.equal(passkey.deviceType, "multiDevice");
    assert.equal(passkey.backedUp, true);

    const list = await call("GET", "/api/v1/passkeys", { cookies: await session(OWNER) });
    assert.equal((list.json!.passkeys as unknown[]).length, 1);

    // The second registration excludes the first credential.
    const again = await call("POST", "/api/v1/passkeys/register/options", { cookies: await session(OWNER) });
    const excluded = (again.json!.options as PublicKeyCredentialCreationOptionsJSON).excludeCredentials ?? [];
    assert.deepEqual(excluded.map((c) => c.id), [b64url(auth.credentialId)]);

    const { options: loginOpts, cookie } = await loginOptions();
    assert.deepEqual(loginOpts.allowCredentials ?? [], []);
    assert.equal(loginOpts.userVerification, "required");
    assert.equal(loginOpts.timeout, 60_000);
    const res = await loginVerify(cookie, auth.login(loginOpts));
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.deepEqual(res.json, { ok: true });
    const signed = await verifySessionToken(res.setCookies.orbit_session!, env.SESSION_SECRET);
    assert.equal(signed?.active, OWNER);
    assert.equal(signed?.accounts[0]?.name, "Test Person");
    assert.equal(signed?.accounts.length, 1);

    const [row] = (await db.execute(sql`SELECT counter, last_used_at FROM passkeys WHERE account_email = ${OWNER}`)).rows as {
      counter: string;
      last_used_at: string | null;
    }[];
    assert.equal(Number(row!.counter), 1);
    assert.ok(row!.last_used_at);
  });

  test("a replayed challenge is refused", async () => {
    const { auth } = await registerPasskey(OWNER);
    const { options, cookie } = await loginOptions();
    assert.equal((await loginVerify(cookie, auth.login(options))).status, 200);
    // Same challenge cookie again, freshly signed (higher counter): the challenge is gone.
    const replay = await loginVerify(cookie, auth.login(options));
    assert.equal(replay.status, 400);
    assert.match(String(replay.json!.error), /took too long/);
    assert.equal(replay.setCookies.orbit_session, undefined);
  });

  test("a wrong challenge is refused, and burns the issued one", async () => {
    const { auth } = await registerPasskey(OWNER);
    const { options, cookie } = await loginOptions();
    const wrong = await loginVerify(cookie, auth.login(options, { challenge: b64url(randomBytes(32)) }));
    assert.equal(wrong.status, 400);
    assert.match(String(wrong.json!.error), /didn't work/);
    assert.equal(wrong.setCookies.orbit_session, undefined);
    assert.equal((await loginVerify(cookie, auth.login(options))).status, 400);
    // No challenge cookie at all.
    assert.equal((await loginVerify(undefined, auth.login(options))).status, 400);
  });

  test("an expired challenge is refused", async () => {
    const { auth } = await registerPasskey(OWNER);
    const { options, cookie } = await loginOptions();
    await db.execute(sql`UPDATE webauthn_challenges SET expires_at = ${new Date(Date.now() - 1000).toISOString()}`);
    const res = await loginVerify(cookie, auth.login(options));
    assert.equal(res.status, 400);
    assert.match(String(res.json!.error), /took too long/);
    assert.equal(res.setCookies.orbit_session, undefined);
  });

  test("a register challenge can't be used to sign in, nor by another account", async () => {
    const auth = new SoftAuthenticator();
    const opts = await call("POST", "/api/v1/passkeys/register/options", { cookies: await session(OWNER) });
    const regCookie = opts.setCookies.orbit_passkey_register!;
    // Another signed-in account posts the owner's challenge.
    const stolen = await call("POST", "/api/v1/passkeys/register/verify", {
      cookies: { ...(await session(SECOND)), orbit_passkey_register: regCookie },
      body: { response: auth.register(opts.json!.options as PublicKeyCredentialCreationOptionsJSON) },
    });
    assert.equal(stolen.status, 400);
    assert.match(String(stolen.json!.error), /took too long/);
    // A register challenge in the login flow.
    const opts2 = await call("POST", "/api/v1/passkeys/register/options", { cookies: await session(OWNER) });
    const cross = await loginVerify(opts2.setCookies.orbit_passkey_register, auth.login(opts2.json!.options as never));
    assert.equal(cross.status, 400);
  });

  test("a counter that goes backwards is refused", async () => {
    const { auth } = await registerPasskey(OWNER);
    const first = await loginOptions();
    auth.counter = 10;
    assert.equal((await loginVerify(first.cookie, auth.login(first.options))).status, 200);
    const second = await loginOptions();
    auth.counter = 3;
    const backwards = await loginVerify(second.cookie, auth.login(second.options));
    assert.equal(backwards.status, 400);
    assert.match(String(backwards.json!.error), /didn't work/);
  });

  test("an account taken off the allowlist can't sign in with its passkey", async () => {
    const { auth, verify } = await registerPasskey(SECOND);
    assert.equal(verify.status, 201);
    const { options, cookie } = await loginOptions();
    const removed = { ...env, ALLOWED_EMAILS: "" };
    const res = await loginVerify(cookie, auth.login(options), removed);
    assert.equal(res.status, 403);
    assert.match(String(res.json!.error), /can't use Orbit/);
    assert.equal(res.setCookies.orbit_session, undefined);
    // Still on the list: the same passkey works.
    const again = await loginOptions();
    assert.equal((await loginVerify(again.cookie, auth.login(again.options))).status, 200);
  });

  test("an unknown credential is refused without saying more", async () => {
    const { options, cookie } = await loginOptions();
    const res = await loginVerify(cookie, new SoftAuthenticator().login(options));
    assert.equal(res.status, 400);
    assert.match(String(res.json!.error), /didn't work/);
  });

  test("another account's passkey can't be renamed or deleted", async () => {
    const { verify } = await registerPasskey(OWNER);
    const id = (verify.json!.passkey as { id: string }).id;
    const other = await session(SECOND);
    assert.equal((await call("DELETE", `/api/v1/passkeys/${id}`, { cookies: other })).status, 404);
    assert.equal((await call("PATCH", `/api/v1/passkeys/${id}`, { cookies: other, body: { name: "Mine now" } })).status, 404);
    const owner = await session(OWNER);
    const renamed = await call("PATCH", `/api/v1/passkeys/${id}`, { cookies: owner, body: { name: "  Work laptop " } });
    assert.equal((renamed.json!.passkey as { name: string }).name, "Work laptop");
    assert.equal((await call("DELETE", `/api/v1/passkeys/${id}`, { cookies: owner })).status, 204);
    assert.equal((await call("DELETE", `/api/v1/passkeys/${id}`, { cookies: owner })).status, 404);
  });

  test("API tokens can't manage passkeys", async () => {
    const created = await call("POST", "/api/v1/tokens", {
      cookies: await session(OWNER),
      body: { name: "test", scopes: "tasks:read reports:read reports:write" },
    });
    assert.equal(created.status, 201);
    const bearer = { Authorization: `Bearer ${created.json!.plaintext as string}` };
    assert.equal((await call("GET", "/api/v1/passkeys", { headers: bearer })).status, 401);
    assert.equal((await call("POST", "/api/v1/passkeys/register/options", { headers: bearer })).status, 401);
    assert.equal((await call("DELETE", "/api/v1/passkeys/anything", { headers: bearer })).status, 401);
  });

  test("state changes from another origin are refused", async () => {
    const evil = { Origin: "https://evil.example" };
    assert.equal((await call("POST", "/auth/passkey/login/options", { headers: evil })).status, 403);
    assert.equal((await call("POST", "/auth/passkey/login/verify", { headers: evil, body: { response: {} } })).status, 403);
    const cookies = await session(OWNER);
    assert.equal((await call("POST", "/api/v1/passkeys/register/options", { cookies, headers: evil })).status, 403);
    assert.equal((await call("DELETE", "/api/v1/passkeys/x", { cookies, headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  });

  test("sign-in options are rate limited per IP", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await call("POST", "/auth/passkey/login/options", { ip: "198.51.100.7" })).status);
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(200));
    assert.equal(statuses[10], 429);
    // Another IP is unaffected.
    assert.equal((await call("POST", "/auth/passkey/login/options", { ip: "198.51.100.8" })).status, 200);
  });

  test("passkeys off: sign-in answers 404", async () => {
    const off = { ...env, PASSKEY_RP_ID: undefined };
    assert.equal((await call("POST", "/auth/passkey/login/options", { envOverride: off })).status, 404);
  });
});
