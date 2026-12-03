import type { Env, SessionUser } from "./env";

/**
 * Account ids. Every user-owned row carries one in `user_id`.
 *
 * The owner (OWNER_EMAIL) is the fixed id "owner", so the data that existed
 * before multi-account (all of it the owner's) needed no rewrite and survives
 * a change of OWNER_EMAIL. Any other account is its lowercased email.
 */
export const OWNER_ACCOUNT_ID = "owner";

export function accountIdFor(env: Pick<Env, "OWNER_EMAIL">, email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!normalized) throw new Error("accountIdFor: empty email");
  const owner = (env.OWNER_EMAIL ?? "").trim().toLowerCase();
  return owner && normalized === owner ? OWNER_ACCOUNT_ID : normalized;
}

/** The email an account id stands for (the owner's is OWNER_EMAIL). */
export function emailForAccountId(env: Pick<Env, "OWNER_EMAIL">, accountId: string): string {
  return accountId === OWNER_ACCOUNT_ID ? (env.OWNER_EMAIL ?? "").trim().toLowerCase() : accountId;
}

/** OWNER_EMAIL plus ALLOWED_EMAILS, lowercased. */
export function allowedEmails(env: Pick<Env, "OWNER_EMAIL" | "ALLOWED_EMAILS">): Set<string> {
  return new Set(
    `${env.OWNER_EMAIL ?? ""},${env.ALLOWED_EMAILS ?? ""}`
      .split(/[\s,]+/)
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  );
}

/** Google accounts allowed to sign in. */
export function isAllowedEmail(env: Pick<Env, "OWNER_EMAIL" | "ALLOWED_EMAILS">, email: string): boolean {
  return allowedEmails(env).has(email.trim().toLowerCase());
}

/**
 * Local dev without Google: only with DEV_BYPASS_AUTH=true AND an
 * http://localhost APP_URL, so a production deploy can never turn it on.
 */
export function isDevBypass(env: Pick<Env, "DEV_BYPASS_AUTH" | "APP_URL">): boolean {
  return env.DEV_BYPASS_AUTH === "true" && env.APP_URL.startsWith("http://localhost");
}

/** The second fake account the dev bypass signs you in to, next to OWNER_EMAIL. */
export const DEV_SECOND_ACCOUNT: SessionUser = { email: "work@orbit.test", name: "Work (dev)" };

export function devBypassAccounts(env: Pick<Env, "OWNER_EMAIL">): SessionUser[] {
  return [{ email: env.OWNER_EMAIL.trim().toLowerCase(), name: "Local Owner" }, DEV_SECOND_ACCOUNT];
}

/** Whether a signed-in account may keep using Orbit (checked on every request). */
export function isAllowedAccount(
  env: Pick<Env, "OWNER_EMAIL" | "ALLOWED_EMAILS" | "DEV_BYPASS_AUTH" | "APP_URL">,
  email: string
): boolean {
  if (isAllowedEmail(env, email)) return true;
  return isDevBypass(env) && email.trim().toLowerCase() === DEV_SECOND_ACCOUNT.email;
}
