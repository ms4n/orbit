import { drizzle, type NodePgDatabase, type NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgTransactionConfig } from "drizzle-orm/pg-core";
import pg from "pg";
import { pgConnection } from "./pg-config";

/** The app's Drizzle handle on the Postgres pool. */
export type Db = NodePgDatabase<Record<string, never>>;

/** Either the pool handle or an open transaction: anything queries can run on. */
export type Executor = PgDatabase<NodePgQueryResultHKT, Record<string, never>>;

/**
 * For a group of reads that must agree with each other (what a D1 batch of
 * selects gave): one snapshot, on one connection, writing nothing.
 */
export const READ_SNAPSHOT: PgTransactionConfig = { isolationLevel: "repeatable read", accessMode: "read only" };

export const POOL_SIZE = 10;

/** Per-connection limits: a stuck query or a forgotten transaction can't hold a connection forever. */
const SESSION_OPTIONS = "-c statement_timeout=15000 -c idle_in_transaction_session_timeout=30000";

export function createPool(databaseUrl: string, env: NodeJS.ProcessEnv = process.env): pg.Pool {
  const pool = new pg.Pool({
    ...pgConnection(databaseUrl, env),
    max: POOL_SIZE,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    keepAlive: true,
    options: SESSION_OPTIONS,
  });
  // An idle client losing its connection (a database restart) must not crash the process.
  pool.on("error", (err) => console.error("[db] idle client error:", errorText(err)));
  // Nor may one that is checked out (its error event has no other listener between queries).
  pool.on("connect", (client) => {
    client.on("error", (err) => console.error("[db] client error:", errorText(err)));
  });
  return pool;
}

/**
 * Drizzle on the pool. Transactions run on a client this code checks out and
 * always gives back, even when BEGIN or ROLLBACK fails (drizzle 0.38 would
 * leak it on a failed BEGIN). After an error the server didn't report itself
 * (a dropped connection, a timeout) the client is discarded, not reused.
 */
export function createDb(pool: pg.Pool): Db {
  const db = drizzle(pool) as Db;
  db.transaction = (async (fn: Parameters<Db["transaction"]>[0], config?: PgTransactionConfig) => {
    const client = await pool.connect();
    let failure: Error | undefined;
    try {
      return await (drizzle(client) as Db).transaction(fn, config);
    } catch (err) {
      if (!connectionStillGood(err)) failure = err instanceof Error ? err : new Error(String(err));
      throw err;
    } finally {
      client.release(failure);
    }
  }) as Db["transaction"];
  return db;
}

/**
 * After a failed transaction: an error Postgres reported (constraint, syntax)
 * or one the app threw on purpose (an HTTP error) leaves the connection fine,
 * and drizzle has rolled back.
 */
function connectionStillGood(err: unknown): boolean {
  if (err instanceof pg.DatabaseError) return true;
  return typeof (err as { status?: unknown } | null)?.status === "number";
}

/** An error's code or message, for logs (connection errors often have no message). */
export function errorText(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  const message = err instanceof Error ? err.message : String(err);
  return typeof code === "string" && code ? `${code}${message ? ` ${message}` : ""}` : message || "unknown error";
}

/** Postgres unique_violation, possibly wrapped in another error's cause. */
export function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 5; depth++) {
    if (typeof e === "object" && (e as { code?: unknown }).code === "23505") return true;
    e = e instanceof Error ? e.cause : undefined;
  }
  return false;
}
