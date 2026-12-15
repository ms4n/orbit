import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { pgConnection } from "./db/pg-config";

/**
 * Applies migrations-pg/*.sql in name order, each in its own transaction,
 * and records them in schema_migrations. An advisory lock keeps two runners
 * (two containers starting) from applying the same file twice.
 *
 *   DATABASE_URL=postgres://... [DATABASE_SSL_CA=ca.pem] pnpm db:migrate
 *   node apps/worker/dist/migrate.js            (in the container)
 */

const LOCK_ID = 7_202_612; // any constant; shared by every runner of this app

// apps/worker/{src,dist}/migrate.* -> migrations-pg/
const DEFAULT_DIR = fileURLToPath(new URL("../../../migrations-pg", import.meta.url));

export async function runMigrations(databaseUrl: string, dir = DEFAULT_DIR, log = console.log): Promise<string[]> {
  const files = readdirSync(dir)
    .filter((f) => /^\d+_[\w-]+\.sql$/.test(f))
    .sort();
  // Same TLS settings as the server (DATABASE_SSL_CA).
  const client = new pg.Client({ ...pgConnection(databaseUrl), connectionTimeoutMillis: 10_000 });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query<{ name: string; checksum: string }>("SELECT name, checksum FROM schema_migrations");
    const done = new Map(rows.map((r) => [r.name, r.checksum]));

    for (const file of files) {
      const text = readFileSync(join(dir, file), "utf8");
      const checksum = createHash("sha256").update(text).digest("hex");
      const previous = done.get(file);
      if (previous) {
        if (previous !== checksum) log(`[migrate] warning: ${file} changed after it was applied (not re-run)`);
        continue;
      }
      log(`[migrate] applying ${file}`);
      await client.query("BEGIN");
      try {
        await client.query(text);
        await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [file, checksum]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`${file} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      applied.push(file);
    }
    log(applied.length > 0 ? `[migrate] applied ${applied.length} migration(s)` : "[migrate] up to date");
    return applied;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]).catch(() => {});
    await client.end();
  }
}

/**
 * True when this file is the script node was asked to run. argv[1] is as
 * typed (relative, through a symlink, without .js), so it is resolved and
 * real-pathed first; anything that can't be resolved is not this file.
 */
function isCliEntry(): boolean {
  const arg = process.argv[1];
  if (!arg) return false;
  let self: string;
  try {
    self = realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
  const resolved = resolve(arg);
  for (const candidate of [resolved, `${resolved}.js`]) {
    try {
      if (realpathSync(candidate) === self) return true;
    } catch {
      // Not there under this name: try the next.
    }
  }
  return false;
}

if (isCliEntry()) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("[migrate] DATABASE_URL is not set");
    process.exit(1);
  }
  runMigrations(url, process.env.MIGRATIONS_DIR || DEFAULT_DIR).catch((err) => {
    console.error(`[migrate] ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  });
}
