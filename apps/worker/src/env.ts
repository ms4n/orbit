import type { AccountDb } from "./db/account-db";

export interface SessionUser {
  email: string;
  name?: string;
  picture?: string;
}

export interface Env {
  DB: D1Database;
  /** Note attachments (optional: uploads return 501 without it). */
  FILES?: R2Bucket;
  ASSETS?: Fetcher;
  APP_URL: string;
  OWNER_EMAIL: string;
  /** More Google accounts allowed to sign in, comma or space separated. Each has its own separate data. */
  ALLOWED_EMAILS?: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  SESSION_SECRET: string;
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
}

export type AppBindings = {
  Bindings: Env;
  Variables: AppVariables;
};
