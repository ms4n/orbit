/**
 * Which signed-in account this browser is showing.
 *
 * Every API request carries it as X-Orbit-Account; if the session's active
 * account is different (another tab switched), the server answers 412 and
 * nothing is read from or written to the wrong account. It is kept in
 * localStorage so other tabs hear about a switch (the `storage` event) and so
 * the right offline cache is shown at startup.
 */
const STORAGE_KEY = "orbit_active_account";
export const ACCOUNT_HEADER = "X-Orbit-Account";
/** Fired on window when the server says this tab shows the wrong account. */
export const ACCOUNT_MISMATCH_EVENT = "orbit:account-mismatch";

let active: string | null = readStored();

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

const norm = (email: string) => email.trim().toLowerCase();

export function getActiveAccount(): string | null {
  return active;
}

export function setActiveAccount(email: string | null) {
  active = email ? norm(email) : null;
  try {
    if (active) localStorage.setItem(STORAGE_KEY, active);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable: memory only */
  }
}

/** Calls `fn` when another tab changes the active account. */
export function onActiveAccountChangedElsewhere(fn: (email: string | null) => void): () => void {
  const handler = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return;
    const next = e.newValue ? norm(e.newValue) : null;
    if (next === active) return;
    // Don't take it on here: the screen still shows the old account until the
    // app adopts the new one, and its requests must keep the old header.
    fn(next);
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}

/** Headers for a request made as `email` (default: the active account). */
export function accountHeaders(email: string | null | undefined = active): Record<string, string> {
  return email ? { [ACCOUNT_HEADER]: email } : {};
}

export class AccountMismatchError extends Error {
  constructor() {
    super("This tab is showing a different account.");
  }
}

/** Throws (and tells the app) when the server refused a request for the wrong account. */
export function checkAccountResponse(res: Response) {
  if (res.status === 412) {
    window.dispatchEvent(new Event(ACCOUNT_MISMATCH_EVENT));
    throw new AccountMismatchError();
  }
}

/** localStorage key for per-account data (UI preferences stay global). */
export function perAccountKey(base: string, email: string | null = active): string {
  return email ? `${base}:${email}` : base;
}
