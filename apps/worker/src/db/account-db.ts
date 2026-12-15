import { and, eq, inArray, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable, PgTransactionConfig, PgUpdateSetSource, SelectedFields } from "drizzle-orm/pg-core";
import type { SelectResultFields } from "drizzle-orm/query-builders/select.types";
import type { Executor } from "./client";

/** A table that holds one account's rows (all of src/db/schema.ts). */
export type OwnedTable = PgTable & { userId: PgColumn };

type Cond = SQL | undefined;
type OwnedInsert<T extends OwnedTable> = Omit<T["$inferInsert"], "userId">;

/**
 * The only way services reach the database: a handle bound to one account.
 *
 * Every select, update and delete gets `user_id = <account>` ANDed onto its
 * WHERE clause, and every insert gets `user_id` set, so a query can't forget
 * the account. A row that belongs to another account is simply not there:
 * fetching, updating or deleting it by id finds nothing (and the routes
 * answer 404). The raw Drizzle handle is private to this class.
 *
 * Cross-account work (MCP token lookup, the reminder cron) lives in
 * src/db/system.ts and is kept to a few named functions.
 */
export class AccountDb {
  readonly #db: Executor;

  constructor(
    db: Executor,
    readonly accountId: string
  ) {
    if (!accountId || typeof accountId !== "string") throw new Error("AccountDb needs an account id");
    this.#db = db;
  }

  /** This account's rows of `table`, ANDed with any extra conditions. */
  mine(table: OwnedTable, ...conds: Cond[]): SQL {
    return and(eq(table.userId, this.accountId), ...conds)!;
  }

  /**
   * SELECT * FROM table WHERE user_id = account AND ...conds (chain orderBy/limit).
   * Not $dynamic(): a later .where() would replace the account filter, so the
   * builder must refuse a second one.
   */
  select<T extends OwnedTable>(table: T, ...conds: Cond[]) {
    return this.#db.select().from(table).where(this.mine(table, ...conds));
  }

  /**
   * This account's rows whose `column` is one of `ids`. Long lists go in
   * chunks (a D1 limit originally; it also keeps each statement small).
   */
  async selectIn<T extends OwnedTable>(table: T, column: PgColumn, ids: readonly string[], ...conds: Cond[]) {
    const rows: T["$inferSelect"][] = [];
    for (const part of chunk(ids)) {
      rows.push(...((await this.select(table, inArray(column, [...part]), ...conds)) as T["$inferSelect"][]));
    }
    return rows;
  }

  /**
   * Like selectIn, but only the given columns (`{ id: table.id, ... }`), so a
   * list can leave big text columns out.
   */
  async selectFieldsIn<T extends OwnedTable, F extends SelectedFields>(
    table: T,
    fields: F,
    column: PgColumn,
    ids: readonly string[],
    ...conds: Cond[]
  ) {
    const query = (part: readonly string[]) =>
      this.#db
        .select(fields)
        .from(table as PgTable)
        .where(this.mine(table, inArray(column, [...part]), ...conds));
    const rows: SelectResultFields<F>[] = [];
    for (const part of chunk(ids)) rows.push(...((await query(part)) as SelectResultFields<F>[]));
    return rows;
  }

  /** UPDATE this account's rows whose `column` is one of `ids`, in chunks (see selectIn). */
  async updateIn<T extends OwnedTable>(
    table: T,
    set: Omit<PgUpdateSetSource<T>, "userId">,
    column: PgColumn,
    ids: readonly string[],
    ...conds: Cond[]
  ) {
    for (const part of chunk(ids)) await this.update(table, set, inArray(column, [...part]), ...conds);
  }

  /** INSERT with user_id set to this account (it can't be passed in). */
  insert<T extends OwnedTable>(table: T, values: OwnedInsert<T> | OwnedInsert<T>[]) {
    const rows = (Array.isArray(values) ? values : [values]).map((v) => ({ ...v, userId: this.accountId }));
    return this.#db.insert(table).values(rows as T["$inferInsert"][]);
  }

  /** UPDATE this account's matching rows. user_id itself can't be changed. */
  update<T extends OwnedTable>(table: T, set: Omit<PgUpdateSetSource<T>, "userId">, ...conds: Cond[]) {
    return this.#db
      .update(table)
      .set(set as PgUpdateSetSource<T>)
      .where(this.mine(table, ...conds));
  }

  /** DELETE this account's matching rows. */
  delete<T extends OwnedTable>(table: T, ...conds: Cond[]) {
    return this.#db.delete(table).where(this.mine(table, ...conds));
  }

  /**
   * Runs `fn` in one transaction, with an AccountDb bound to it: every query
   * made through `tx` commits together or not at all. Pass READ_SNAPSHOT for a
   * group of reads that must see one consistent state.
   */
  transaction<T>(fn: (tx: AccountDb) => Promise<T>, config?: PgTransactionConfig): Promise<T> {
    return this.#db.transaction((tx) => fn(new AccountDb(tx, this.accountId)), config);
  }
}

/** Ids per IN (...) list; leaves room for user_id and a few extra conditions. */
const CHUNK = 80;
function* chunk(ids: readonly string[]) {
  for (let i = 0; i < ids.length; i += CHUNK) yield ids.slice(i, i + CHUNK);
}
