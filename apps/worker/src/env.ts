import type { AccountDb } from "./db/account-db";
import type { Db } from "./db/client";
import type { FileStore } from "./storage";

export interface SessionUser {
  email: string;
  name?: string;
  picture?: string;
}

/**
 * What every request sees as `c.env`: settings read from process.env once at
 * startup (src/config.ts), plus the database and file store built from them.
 */
export interface Env {
  /** Drizzle on the Postgres pool (DATABASE_URL). */
  DB: Db;
  /** Note attachments and report screenshots in S3 (S3_BUCKET; uploads return 501 without it). */
  FILES?: FileStore;
  APP_URL: string;
  /**
   * Clean public address for files on public reports (https://product-files.liwip.com).
   * The proxy maps /<id>/<name> there to /api/public/report-files/<id>/<name>.
   */
  PUBLIC_FILES_ORIGIN?: string;
  OWNER_EMAIL: string;
  /** Additional super admin emails (comma/space separated) who see all teams and manage workspace settings. */
  SUPER_ADMIN_EMAILS?: string;
  /** More Google accounts allowed to sign in, comma or space separated. Each has its own separate data. */
  ALLOWED_EMAILS?: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  SESSION_SECRET: string;
  /**
   * Passkeys' relying party id: APP_URL's host or a parent domain of it
   * (production: orbit.liwip.com). Unset: passkeys are off.
   */
  PASSKEY_RP_ID?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  DEV_BYPASS_AUTH?: string;
  // AI assistant (see src/assistant/providers/index.ts)
  AI_PROVIDER?: string;
  AI_MODEL?: string;
  AI_EFFORT?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  STT_PROVIDER?: string;
  STT_MODEL?: string;
  /** Model for live transcription over the realtime relay (default gpt-live-transcribe). */
  LIVE_STT_MODEL?: string;
}

export interface AppVariables {
  /** The active account's profile. */
  user: SessionUser;
  /** Every account signed in on this browser (active one included). */
  accounts: SessionUser[];
  /** The active account's id (see src/accounts.ts). */
  accountId: string;
  /** Database handle bound to the active account: use it for all data access. */
  db: AccountDb;
  /** Set when an API token (not a browser session) made the request: idempotency keys are kept per token. */
  apiTokenId?: string;
  /** The account that owns that API token (AI limits count against it). */
  apiTokenAccountId?: string;
}

export type AppBindings = {
  Bindings: Env;
  Variables: AppVariables;
};
