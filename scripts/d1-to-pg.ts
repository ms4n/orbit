/**
 * Copies Orbit's data from D1 (SQLite) into Postgres, in one transaction.
 *
 *   pnpm db:migrate                                  # target schema first
 *   pnpm db:copy-from-d1 <source> [--replace]
 *
 * <source> is either
 *   - a SQL dump:    npx wrangler d1 export orbit-db --remote --output dump.sql
 *                    (with --config legacy/cloudflare/wrangler.jsonc), or
 *   - a .sqlite file (a local wrangler database, or `sqlite3 orbit.sqlite < dump.sql`).
 * A dump is loaded into an in-memory SQLite first, so SQLite itself parses it
 * (no hand-written SQL parsing). Both use node:sqlite, built into Node 22.13+:
 * no native module to build.
 *
 * Target: DATABASE_URL (with DATABASE_SSL_CA for TLS, as the server). It must be migrated and empty (report_settings' seed
 * row aside); --replace empties every table first instead of refusing.
 *
 * --owner-email=<email>: production's OWNER_EMAIL after the move, when it is an
 * account that D1 stored under its email (a non-owner then). Its rows' user_id
 * becomes "owner", the id the server gives OWNER_EMAIL; refused if D1 also has
 * rows for the current owner, since the two accounts would merge.
 *
 * Tables are loaded in foreign-key order (read from the target), with FK
 * checks deferred to COMMIT so self-references (tasks.parent_task_id) load
 * in any order. report_status_events has no D1 source: it is backfilled from
 * reports. Columns D1 never had take their defaults (report_pages.is_public
 * 0, reports.pinned_page_id null). Row counts are compared before COMMIT;
 * any mismatch rolls back.
 * Skipped: _cf_* (Cloudflare internals), d1_migrations, sqlite_*.
 */
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import { pgConnection } from "../apps/worker/src/db/pg-config";

const SKIP = (name: string) => name.startsWith("_cf_") || name.startsWith("sqlite_") || name === "d1_migrations";
const NOT_COPIED = new Set(["schema_migrations"]);
const DERIVED = new Set(["report_status_events"]);

type Row = Record<string, unknown>;

function usage(message?: string): never {
  if (message) console.error(`error: ${message}`);
  console.error("usage: pnpm db:copy-from-d1 <dump.sql | db.sqlite> [--replace] [--owner-email=<email>]   (target: DATABASE_URL)");
  process.exit(1);
}

function openSource(path: string): DatabaseSync {
  if (!existsSync(path)) usage(`${path} not found`);
  if (path.endsWith(".sql")) {
    // Foreign keys off while loading: a dump may insert rows before the
    // tables they reference exist (wrangler orders tables its own way).
    const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
    db.exec(readFileSync(path, "utf8"));
    return db;
  }
  return new DatabaseSync(path, { readOnly: true });
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Tables ordered so every referenced table comes first (self-references and cycles aside). */
function dependencyOrder(tables: string[], edges: Array<{ child: string; parent: string }>): string[] {
  const deps = new Map(tables.map((t) => [t, new Set<string>()]));
  for (const { child, parent } of edges) if (child !== parent && deps.has(child) && deps.has(parent)) deps.get(child)!.add(parent);
  const ordered: string[] = [];
  const visiting = new Set<string>();
  const visit = (t: string) => {
    if (ordered.includes(t)) return;
    // A cycle (reports.pinned_page_id <-> report_pages.report_id): any order
    // works, since foreign keys are only checked at COMMIT.
    if (visiting.has(t)) return;
    visiting.add(t);
    for (const p of [...deps.get(t)!].sort()) visit(p);
    visiting.delete(t);
    ordered.push(t);
  };
  for (const t of [...tables].sort()) visit(t);
  return ordered;
}

/** NUL characters SQLite kept but Postgres text can't hold; counted for the summary. */
let nulsStripped = 0;
const stripNul = (text: string) => {
  if (!text.includes("\u0000")) return text;
  nulsStripped += 1;
  return text.replaceAll("\u0000", "");
};

function convert(value: unknown, pgType: string, where: string): unknown {
  if (value === null || value === undefined) return null;
  if (pgType === "integer" || pgType === "bigint" || pgType === "smallint") {
    if (typeof value === "number" || typeof value === "bigint") return value.toString();
    if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return value.trim();
    throw new Error(`${where}: ${JSON.stringify(value)} is not an integer`);
  }
  if (pgType === "text") {
    if (typeof value === "string") return stripNul(value);
    if (typeof value === "number" || typeof value === "bigint") return value.toString();
    if (value instanceof Uint8Array) return stripNul(Buffer.from(value).toString("utf8"));
  }
  return value;
}

async function main() {
  const args = process.argv.slice(2);
  const replace = args.includes("--replace");
  const ownerArg = args.find((a) => a.startsWith("--owner-email="));
  const newOwner = ownerArg ? ownerArg.slice("--owner-email=".length).trim().toLowerCase() : null;
  if (ownerArg && !newOwner?.includes("@")) usage("--owner-email needs an email address");
  const sourcePath = args.find((a) => !a.startsWith("--"));
  if (!sourcePath) usage();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) usage("DATABASE_URL is not set");

  const source = openSource(sourcePath);
  const sourceTables = (
    source.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>
  )
    .map((r) => r.name)
    .filter((n) => !SKIP(n));

  const hasUserId = (table: string) =>
    (source.prepare(`PRAGMA table_info(${quote(table)})`).all() as Array<{ name: string }>).some((c) => c.name === "user_id");
  let ownerRowsMoved = 0;
  if (newOwner) {
    const count = (table: string, id: string) =>
      Number((source.prepare(`SELECT count(*) AS n FROM ${quote(table)} WHERE user_id = ?`).get(id) as { n: number }).n);
    const owned = sourceTables.filter(hasUserId);
    const current = owned.filter((t) => count(t, "owner") > 0);
    if (current.length > 0) {
      usage(`--owner-email: D1 already has rows for the current owner (${current.join(", ")}); the accounts would merge`);
    }
    ownerRowsMoved = owned.reduce((n, t) => n + count(t, newOwner), 0);
    if (ownerRowsMoved === 0) usage(`--owner-email: D1 has no rows for ${newOwner}`);
  }

  // Same TLS settings as the server (DATABASE_SSL_CA).
  const client = new pg.Client({ ...pgConnection(databaseUrl), connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    const targetTables = (
      await client.query<{ table_name: string }>(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
      )
    ).rows
      .map((r) => r.table_name)
      .filter((t) => !NOT_COPIED.has(t));
    if (targetTables.length === 0) throw new Error("the target has no tables: run `pnpm db:migrate` first");

    const unknown = sourceTables.filter((t) => !targetTables.includes(t));
    if (unknown.length > 0) throw new Error(`source tables missing in the target: ${unknown.join(", ")}`);

    const fks = (
      await client.query<{ child: string; parent: string }>(`
        SELECT tc.relname AS child, pc.relname AS parent
        FROM pg_constraint c
        JOIN pg_class tc ON tc.oid = c.conrelid
        JOIN pg_class pc ON pc.oid = c.confrelid
        JOIN pg_namespace n ON n.oid = tc.relnamespace
        WHERE c.contype = 'f' AND n.nspname = 'public'`)
    ).rows;
    const order = dependencyOrder(targetTables, fks);

    const columnTypes = new Map<string, Map<string, string>>();
    for (const r of (
      await client.query<{ table_name: string; column_name: string; data_type: string }>(
        "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public'"
      )
    ).rows) {
      if (!columnTypes.has(r.table_name)) columnTypes.set(r.table_name, new Map());
      columnTypes.get(r.table_name)!.set(r.column_name, r.data_type);
    }

    await client.query("BEGIN");
    await client.query("SET CONSTRAINTS ALL DEFERRED");

    // The target must be empty, or emptied on request.
    const occupied: string[] = [];
    for (const t of order) {
      const { rows } = await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${quote(t)}`);
      if (Number(rows[0]!.n) > 0 && t !== "report_settings") occupied.push(t);
    }
    if (occupied.length > 0 && !replace) {
      throw new Error(`the target already has data in ${occupied.join(", ")} (pass --replace to empty it first)`);
    }
    await client.query(`TRUNCATE ${order.map(quote).join(", ")}`);

    const counts: Array<{ table: string; source: number | string; target: number }> = [];
    for (const table of order) {
      if (!sourceTables.includes(table)) continue;
      const types = columnTypes.get(table)!;
      const columns = (source.prepare(`PRAGMA table_info(${quote(table)})`).all() as Array<{ name: string }>).map((c) => c.name);
      const missing = columns.filter((c) => !types.has(c));
      if (missing.length > 0) throw new Error(`${table}: columns missing in the target: ${missing.join(", ")}`);

      const rows = source.prepare(`SELECT ${columns.map(quote).join(", ")} FROM ${quote(table)}`).all() as Row[];
      const perInsert = Math.max(1, Math.floor(30_000 / columns.length));
      for (let i = 0; i < rows.length; i += perInsert) {
        const chunk = rows.slice(i, i + perInsert);
        const params: unknown[] = [];
        const tuples = chunk.map((row, r) => {
          const marks = columns.map((col) => {
            const value = newOwner && col === "user_id" && row[col] === newOwner ? "owner" : row[col];
            params.push(convert(value, types.get(col)!, `${table}.${col} (row ${i + r + 1})`));
            return `$${params.length}`;
          });
          return `(${marks.join(", ")})`;
        });
        await client.query(
          `INSERT INTO ${quote(table)} (${columns.map(quote).join(", ")}) VALUES ${tuples.join(", ")}`,
          params
        );
      }
      counts.push({ table, source: rows.length, target: 0 });
    }

    // Derived: D1 kept no status history. What is known per report:
    // - "new" at created_at, unless it already left "new" at that same instant
    //   (then only its current status is known);
    // - its current status at status_changed_at, when that isn't "new".
    // Written in that order, so seq breaks any tie in the same order.
    if (targetTables.includes("report_status_events") && !sourceTables.includes("report_status_events")) {
      const keepNew = "(status = 'new' OR status_changed_at <> created_at)";
      await client.query(`
        INSERT INTO report_status_events (id, report_id, status, at)
        SELECT gen_random_uuid()::text, id, 'new', created_at FROM reports
        WHERE ${keepNew} ORDER BY created_at, number`);
      await client.query(`
        INSERT INTO report_status_events (id, report_id, status, at)
        SELECT gen_random_uuid()::text, id, status, status_changed_at FROM reports
        WHERE status <> 'new' ORDER BY status_changed_at, number`);
      const { rows } = await client.query<{ expected: string }>(
        `SELECT count(*) FILTER (WHERE ${keepNew}) + count(*) FILTER (WHERE status <> 'new') AS expected FROM reports`
      );
      counts.push({ table: "report_status_events", source: `${rows[0]!.expected} (backfilled)`, target: 0 });
    }

    // Serial/identity columns (none today) would otherwise hand out ids already taken.
    const sequences = (
      await client.query<{ seq: string; tbl: string; col: string }>(`
        SELECT s.relname AS seq, t.relname AS tbl, a.attname AS col
        FROM pg_class s
        JOIN pg_depend d ON d.objid = s.oid AND d.deptype IN ('a', 'i')
        JOIN pg_class t ON t.oid = d.refobjid
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
        JOIN pg_namespace n ON n.oid = s.relnamespace
        WHERE s.relkind = 'S' AND n.nspname = 'public'`)
    ).rows;
    for (const { seq, tbl, col } of sequences) {
      await client.query(
        `SELECT setval($1, COALESCE((SELECT max(${quote(col)}) FROM ${quote(tbl)}), 0) + 1, false)`,
        [`public.${quote(seq)}`]
      );
    }

    let mismatch = false;
    for (const entry of counts) {
      const { rows } = await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${quote(entry.table)}`);
      entry.target = Number(rows[0]!.n);
      const expected = typeof entry.source === "number" ? entry.source : Number.parseInt(entry.source, 10);
      if (expected !== entry.target) mismatch = true;
    }

    const width = Math.max(...counts.map((c) => c.table.length), 5);
    console.log(`${"table".padEnd(width)}  ${"source".padStart(18)}  ${"target".padStart(8)}`);
    for (const c of counts) {
      const flag = (typeof c.source === "number" ? c.source : Number.parseInt(c.source, 10)) === c.target ? "" : "  MISMATCH";
      console.log(`${c.table.padEnd(width)}  ${String(c.source).padStart(18)}  ${String(c.target).padStart(8)}${flag}`);
    }
    console.log(sequences.length > 0 ? `reset ${sequences.length} sequence(s)` : "no sequences to reset");
    if (nulsStripped > 0) console.log(`removed NUL characters from ${nulsStripped} value(s) (Postgres text can't hold them)`);
    if (newOwner) console.log(`moved ${ownerRowsMoved} row(s) of ${newOwner} to the owner account ("owner")`);
    const skipped = (source.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>)
      .map((r) => r.name)
      .filter(SKIP);
    if (skipped.length > 0) console.log(`skipped: ${skipped.join(", ")}`);

    if (mismatch) throw new Error("row counts differ; nothing was written");
    await client.query("COMMIT"); // deferred foreign keys are checked here
    console.log("committed");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await client.end();
    source.close();
  }
}

main().catch((err) => {
  console.error(`error: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
