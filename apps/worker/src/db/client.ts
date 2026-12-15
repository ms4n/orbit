import { drizzle, type NodePgDatabase, type NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgTransactionConfig } from "drizzle-orm/pg-core";
import pg from "pg";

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

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: POOL_SIZE, idleTimeoutMillis: 30_000 });
  // An idle client losing its connection (a database restart) must not crash the process.
  pool.on("error", (err) => console.error("[db] idle client error", err.message));
  return pool;
}

export function createDb(pool: pg.Pool): Db {
  return drizzle(pool);
}

/** Postgres unique_violation, possibly wrapped in another error's cause. */
export function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 5; depth++) {
    if (typeof e === "object" && (e as { code?: unknown }).code === "23505") return true;
    e = e instanceof Error ? e.cause : undefined;
  }
  return false;
}
