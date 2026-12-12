// pnpm --filter @orbit/shared exec vitest run --root ../../apps/worker tests/desktop-login.test.ts
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authRoutes } from "../src/routes/auth";
import { desktopFlow, desktopCallback, redeemDesktopCode } from "../src/routes/desktop-login";

function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../../../migrations/0004_desktop_login.sql", import.meta.url), "utf-8"));
  return {
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      return {
        first: () => stmt.get(),
        bind(...values: string[]) {
          return { run: () => stmt.run(...values), first: () => stmt.get(...values) };
        },
      };
    },
    batch: (queries: {run: () => unknown}[]) => queries.map(q => q.run()),
  } as unknown as D1Database;
}

const origin = "https://orbit.test";
const verifier = randomBytes(32).toString("hex");
const nonce = randomBytes(16).toString("hex");
const challenge = createHash("sha256").update(verifier).digest("hex");
const user = { email: "owner@orbit.test", name: "Test" };
const env = {
  APP_URL: origin,
  OWNER_EMAIL: user.email,
  GOOGLE_CLIENT_ID: "testing", GOOGLE_CLIENT_SECRET: "testing", SESSION_SECRET: "test-only",
  DB: database(),
};
const start = `/google?desktop_port=12345&nonce=${nonce}&challenge=${challenge}`;
const exchange = (code: string, proof = verifier) => authRoutes.request(origin + "/desktop", {
  method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
  body: JSON.stringify({ code, verifier: proof }),
}, env);

afterEach(() => vi.unstubAllGlobals());

describe("Orbit desktop sign-in", () => {
  it("rejects non-ephemeral ports and redirect injection before Google", async () => {
    for (const port of ["22", "0", "65536", "12345@elsewhere.test", "1234/../foo"]) {
      expect(desktopFlow(port, nonce, challenge)).toBeNull();
    }
    expect((await authRoutes.request(origin + "/google?desktop_port=1234", {}, env)).status).toBe(400);
  });

  it("checks protocol readiness and forwards a verified cancellation to the app", async () => {
    const ready = await authRoutes.request(origin + "/desktop", {}, env);
    expect(await ready.json()).toEqual({ protocol: 1 });
    const missing = await authRoutes.request(origin + "/desktop", {}, { ...env, DB: undefined });
    expect(missing.status).toBe(503);
    const login = await authRoutes.request(origin + start, {}, env);
    const state = new URL(login.headers.get("location")!).searchParams.get("state")!;
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const url = origin + "/callback?error=access_denied&state=" + state;
    expect((await authRoutes.request(url, {}, env)).status).toBe(400);
    const denied = await authRoutes.request(url, { headers: { cookie } }, env);
    expect(denied.headers.get("location")).toBe(`http://127.0.0.1:12345/orbit/callback?state=${nonce}&error=cancelled`);
  });

  it("preserves regular web sign-in", async () => {
    const response = await authRoutes.request(origin + "/google?add=1", {}, env);
    const state = new URL(response.headers.get("location")!).searchParams.get("state");
    expect(response.headers.get("set-cookie")).toContain(`=${state}.add;`);
    expect(state).not.toContain("native");
  });

  it("issues a cookie only after atomic code redemption with a valid proof", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ access_token: "fake" }))
      .mockResolvedValueOnce(Response.json({ ...user, email_verified: true })));
    const login = await authRoutes.request(origin + start, {}, env);
    const state = new URL(login.headers.get("location")!).searchParams.get("state")!;
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const callback = await authRoutes.request(origin + "/callback?code=fake&state=" + state, {
      headers: { cookie },
    }, env);
    const dest = new URL(callback.headers.get("location")!);
    expect(dest.origin).toBe("http://127.0.0.1:12345");
    expect(dest.pathname).toBe("/orbit/callback");
    expect(dest.searchParams.get("state")).toBe(nonce);
    expect(callback.headers.get("set-cookie")).not.toContain("orbit_session");
    const code = dest.searchParams.get("code")!;
    expect((await exchange(code, "0".repeat(64))).status).toBe(401);
    const results = await Promise.all([exchange(code), exchange(code)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 401]);
    const session = results.find(r => r.status === 200)!.headers.get("set-cookie")!.split(";")[0]!;
    const me = await authRoutes.request(origin + "/me", { headers: { cookie: session } }, env);
    expect(await me.json()).toEqual({ user, accounts: [user] });
  });

  it("rejects expired codes", async () => {
    const url = await desktopCallback(env.DB, { port: 1234, nonce, challenge }, user);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 91_000);
    try {
      expect(await redeemDesktopCode(env.DB, new URL(url).searchParams.get("code")!, verifier)).toBeNull();
    } finally {
      now.mockRestore();
    }
  });
});
