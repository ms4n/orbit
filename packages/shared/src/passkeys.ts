/**
 * Passkeys: sign in with Face ID, Touch ID or a device PIN instead of Google.
 * A passkey belongs to one allowlisted account and only works on the domain it
 * was made on (the server's PASSKEY_RP_ID, e.g. orbit.liwip.com).
 */
import { z } from "zod";

export interface Passkey {
  id: string;
  name: string;
  /** "singleDevice" or "multiDevice" (synced, e.g. iCloud Keychain). */
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Public: tells the sign-in screen whether to offer passkeys. */
export interface AuthConfig {
  passkeys: boolean;
}

export const renamePasskeySchema = z.object({ name: z.string().trim().min(1).max(60) });
export type RenamePasskeyInput = z.infer<typeof renamePasskeySchema>;
