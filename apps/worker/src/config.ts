import type { Env } from "./env";

/** Env without the handles built from it (DB, FILES). */
export type Settings = Omit<Env, "DB" | "FILES">;

export interface Config {
  settings: Settings;
  databaseUrl: string;
  port: number;
  host: string;
  /** Unset: uploads answer 501, as before R2 was bound. */
  s3Bucket?: string;
  awsRegion?: string;
  /** Only for S3-compatible servers in development. */
  s3Endpoint?: string;
  /** The built web app (apps/web/dist). */
  staticDir: string;
}

const opt = (v: string | undefined) => (v && v.trim() !== "" ? v.trim() : undefined);

/**
 * Reads settings from the environment. Fails fast on what the server can't
 * run without; values are never printed.
 */
/** An https origin with no path (e.g. https://product-files.liwip.com), or undefined. */
function publicFilesOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const url = new URL(value);
  if (url.protocol !== "https:" || (url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
    throw new Error("PUBLIC_FILES_ORIGIN must be an https origin with no path, like https://files.example.com");
  }
  return url.origin;
}

export function loadConfig(env: NodeJS.ProcessEnv, defaults: { staticDir: string }): Config {
  const missing: string[] = [];
  const required = (name: string) => {
    const value = opt(env[name]);
    if (!value) missing.push(name);
    return value ?? "";
  };
  const databaseUrl = required("DATABASE_URL");
  const appUrl = required("APP_URL");
  const sessionSecret = required("SESSION_SECRET");
  const ownerEmail = required("OWNER_EMAIL");
  if (missing.length > 0) throw new Error(`Missing required environment variables: ${missing.join(", ")}`);

  const settings: Settings = {
    APP_URL: appUrl.replace(/\/+$/, ""),
    OWNER_EMAIL: ownerEmail,
    SUPER_ADMIN_EMAILS: opt(env.SUPER_ADMIN_EMAILS),
    ALLOWED_EMAILS: opt(env.ALLOWED_EMAILS),
    GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID ?? "",
    GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET ?? "",
    SESSION_SECRET: sessionSecret,
    PASSKEY_RP_ID: passkeyRpId(opt(env.PASSKEY_RP_ID), appUrl),
    VAPID_PUBLIC_KEY: opt(env.VAPID_PUBLIC_KEY),
    VAPID_PRIVATE_KEY: opt(env.VAPID_PRIVATE_KEY),
    DEV_BYPASS_AUTH: opt(env.DEV_BYPASS_AUTH),
    AI_PROVIDER: opt(env.AI_PROVIDER),
    AI_MODEL: opt(env.AI_MODEL),
    AI_EFFORT: opt(env.AI_EFFORT),
    OPENAI_API_KEY: opt(env.OPENAI_API_KEY),
    ANTHROPIC_API_KEY: opt(env.ANTHROPIC_API_KEY),
    STT_PROVIDER: opt(env.STT_PROVIDER),
    STT_MODEL: opt(env.STT_MODEL),
    LIVE_STT_MODEL: opt(env.LIVE_STT_MODEL),
    PUBLIC_FILES_ORIGIN: publicFilesOrigin(opt(env.PUBLIC_FILES_ORIGIN)),
  };

  const port = Number(opt(env.PORT) ?? 8787);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error("PORT must be a port number");

  return {
    settings,
    databaseUrl,
    port,
    host: opt(env.HOST) ?? "0.0.0.0",
    s3Bucket: opt(env.S3_BUCKET),
    awsRegion: opt(env.AWS_REGION),
    s3Endpoint: opt(env.S3_ENDPOINT),
    staticDir: opt(env.STATIC_DIR) ?? defaults.staticDir,
  };
}

/**
 * PASSKEY_RP_ID must be APP_URL's host or a parent domain of it, or every
 * passkey ceremony fails in the browser; refuse to start instead.
 */
function passkeyRpId(rpId: string | undefined, appUrl: string): string | undefined {
  if (!rpId) return undefined;
  const id = rpId.toLowerCase();
  let host: string;
  try {
    host = new URL(appUrl).hostname.toLowerCase();
  } catch {
    throw new Error("APP_URL must be a URL");
  }
  if (host !== id && !host.endsWith(`.${id}`)) {
    throw new Error("PASSKEY_RP_ID must be APP_URL's host or a parent domain of it");
  }
  return id;
}
