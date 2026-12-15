import { readFileSync } from "node:fs";
import type { ConnectionOptions } from "node:tls";

/**
 * Connection settings shared by the server, the migration runner and the
 * D1 copy script.
 *
 * TLS: set DATABASE_SSL_CA to a CA bundle file (for RDS, the AWS RDS global
 * bundle) and every connection verifies the server against it. The ssl
 * object is then the only TLS setting: ssl* parameters in DATABASE_URL
 * (sslmode=require and friends) are removed first, because pg lets URL
 * parameters override the ssl object, and its sslmode=require would replace
 * the CA check. Without DATABASE_SSL_CA the URL is used as is (plain TCP for
 * local development, unless the URL asks for TLS itself).
 */
export interface PgConnection {
  connectionString: string;
  ssl?: ConnectionOptions;
}

const URL_TLS_PARAMS = ["sslmode", "ssl", "sslcert", "sslkey", "sslrootcert", "sslpassword", "uselibpqcompat"];

export function pgConnection(databaseUrl: string, env: NodeJS.ProcessEnv = process.env): PgConnection {
  const caPath = env.DATABASE_SSL_CA?.trim();
  if (!caPath) return { connectionString: databaseUrl };
  let ca: string;
  try {
    ca = readFileSync(caPath, "utf8");
  } catch (err) {
    throw new Error(`DATABASE_SSL_CA: can't read ${caPath} (${err instanceof Error ? err.message : err})`);
  }
  if (!ca.includes("BEGIN CERTIFICATE")) throw new Error(`DATABASE_SSL_CA: ${caPath} holds no PEM certificate`);
  return { connectionString: withoutTlsParams(databaseUrl), ssl: { ca, rejectUnauthorized: true } };
}

/** DATABASE_URL without its ssl* query parameters (see pgConnection). */
export function withoutTlsParams(databaseUrl: string): string {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL is not a valid URL");
  }
  for (const name of URL_TLS_PARAMS) url.searchParams.delete(name);
  return url.toString();
}
