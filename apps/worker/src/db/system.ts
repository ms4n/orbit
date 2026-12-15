import { and, eq, isNull, lte } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { apiTokens, reminders } from "./schema";

/**
 * The few queries that must look across accounts. Each one only finds WHICH
 * account to act as; the work itself then runs through an AccountDb.
 */

/** The account an API bearer token belongs to, by its SHA-256 hash; null if unknown or revoked. */
export async function findTokenAccount(
  d1: D1Database,
  tokenHash: string
): Promise<{ tokenId: string; accountId: string; name: string; scopes: string } | null> {
  const [row] = await drizzle(d1)
    .select({ id: apiTokens.id, userId: apiTokens.userId, name: apiTokens.name, scopes: apiTokens.scopes })
    .from(apiTokens)
    .where(and(eq(apiTokens.tokenHash, tokenHash), isNull(apiTokens.revokedAt)))
    .limit(1);
  return row ? { tokenId: row.id, accountId: row.userId, name: row.name, scopes: row.scopes } : null;
}

/** Accounts that have unsent reminders due at or before `nowIso` (for the cron). */
export async function accountsWithDueReminders(d1: D1Database, nowIso: string): Promise<string[]> {
  const rows = await drizzle(d1)
    .selectDistinct({ userId: reminders.userId })
    .from(reminders)
    .where(and(isNull(reminders.sentAt), lte(reminders.remindAt, nowIso)));
  return rows.map((r) => r.userId);
}
