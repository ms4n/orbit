import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AccountProfile, BootstrapPayload } from "@orbit/shared";
import { api, UnauthorizedError } from "../lib/api";
import {
  ACCOUNT_MISMATCH_EVENT,
  getActiveAccount,
  onActiveAccountChangedElsewhere,
  setActiveAccount,
} from "../lib/account";
import { deleteBootstrapCache, loadBootstrapCache, saveBootstrapCache } from "../lib/offline-queue";
import { PANEL_SPRING } from "../lib/motion";
import { Avatar } from "../components/ProfileMenu";
import { BOOTSTRAP_KEY } from "./useOrbitData";
import { haptic } from "../lib/haptics";

interface AccountsContextValue {
  /** The account on screen (from the same payload as the tasks shown). */
  user: AccountProfile | undefined;
  /** Every account signed in on this browser. */
  accounts: AccountProfile[];
  switchTo: (email: string) => Promise<void>;
  /** Next signed-in account, wrapping around; does nothing with one account. */
  switchNext: () => void;
  addAccount: () => void;
  signOut: () => Promise<void>;
  signOutAll: () => Promise<void>;
}

const AccountsContext = createContext<AccountsContextValue | null>(null);

export function useAccounts(): AccountsContextValue {
  const ctx = useContext(AccountsContext);
  if (!ctx) throw new Error("useAccounts must be used inside <AccountProvider>");
  return ctx;
}

const TOAST_MS = 1800;

/**
 * Holds the signed-in accounts and switches between them.
 *
 * A switch never shows one account's data under another's avatar: the whole
 * query cache is cleared, the app below is remounted (route back to Today, no
 * selected task, no open dialogs), and its first frame already holds the new
 * account's data, either from that account's offline cache or fetched before
 * the swap. The avatar comes from the same bootstrap payload as the tasks.
 */
export function AccountProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [generation, setGeneration] = useState(0);
  const [toast, setToast] = useState<{ id: number; text: string; user?: AccountProfile } | null>(null);
  const busy = useRef(false);

  // Reads the bootstrap payload the app loads; never fetches by itself.
  const { data } = useQuery<BootstrapPayload, Error, Pick<BootstrapPayload, "user" | "accounts">>({
    queryKey: BOOTSTRAP_KEY,
    queryFn: skipToken,
    select: (d) => ({ user: d.user, accounts: d.accounts }),
  });
  const user = data?.user;
  const accounts = useMemo(() => data?.accounts ?? (user ? [user] : []), [data?.accounts, user]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(t);
  }, [toast]);

  /** Shows `email`'s data: cached copy at once if there is one, else fetched first. */
  const adopt = useCallback(
    async (email: string, announce: boolean) => {
      const next = email.toLowerCase();
      const cached = await loadBootstrapCache(next);
      // The old screen stays on its old account until the remount below, so a
      // write it sends meanwhile gets a 412 instead of landing in `next`.
      let fresh: BootstrapPayload | undefined;
      if (!cached) {
        try {
          fresh = await api.getBootstrap(next);
          await saveBootstrapCache(fresh);
        } catch {
          /* the remounted app fetches it and shows its own loading/sign-in state */
        }
      }
      await qc.cancelQueries();
      setActiveAccount(next);
      qc.clear();
      const payload = fresh ?? cached;
      if (payload && payload.user.email.toLowerCase() === next) {
        // A cached copy is marked stale so the remounted app refetches it right away.
        qc.setQueryData(BOOTSTRAP_KEY, payload, fresh ? undefined : { updatedAt: 0 });
      }
      setGeneration((g) => g + 1);
      if (announce) setToast({ id: Date.now(), text: `Switched to ${next}`, user: payload?.user });
    },
    [qc]
  );

  const signedOutEverywhere = useCallback(() => {
    setActiveAccount(null);
    qc.clear();
    window.location.reload();
  }, [qc]);

  const run = useCallback(async (fn: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await fn();
    } finally {
      busy.current = false;
    }
  }, []);

  const switchTo = useCallback(
    (email: string) =>
      run(async () => {
        if (email.toLowerCase() === getActiveAccount()) return;
        haptic("medium");
        try {
          const res = await api.switchAccount(email);
          await adopt(res.user.email, true);
        } catch (err) {
          if (err instanceof UnauthorizedError) signedOutEverywhere();
          else setToast({ id: Date.now(), text: "Couldn't switch accounts" });
        }
      }),
    [adopt, run, signedOutEverywhere]
  );

  const switchNext = useCallback(() => {
    if (accounts.length < 2) return;
    const i = accounts.findIndex((a) => a.email.toLowerCase() === user?.email.toLowerCase());
    void switchTo(accounts[(i + 1) % accounts.length]!.email);
  }, [accounts, switchTo, user?.email]);

  const addAccount = useCallback(() => {
    // Full-page OAuth; the "add" flag travels in the server's state cookie.
    window.location.assign("/auth/google?add=1");
  }, []);

  const signOut = useCallback(
    () =>
      run(async () => {
        const leaving = getActiveAccount();
        const res = await api.logout();
        if (leaving) void deleteBootstrapCache(leaving);
        if (res.user) await adopt(res.user.email, true);
        else signedOutEverywhere();
      }),
    [adopt, run, signedOutEverywhere]
  );

  const signOutAll = useCallback(
    () =>
      run(async () => {
        await api.logout(true);
        await Promise.all(accounts.map((a) => deleteBootstrapCache(a.email)));
        signedOutEverywhere();
      }),
    [accounts, run, signedOutEverywhere]
  );

  // The server refused a request because the session's active account isn't the one shown
  // (switched in another tab or window): follow the session.
  useEffect(() => {
    const onMismatch = () =>
      void run(async () => {
        try {
          const me = await api.me();
          if (me.user.email.toLowerCase() !== getActiveAccount()) await adopt(me.user.email, true);
        } catch (err) {
          if (err instanceof UnauthorizedError) signedOutEverywhere();
        }
      });
    window.addEventListener(ACCOUNT_MISMATCH_EVENT, onMismatch);
    return () => window.removeEventListener(ACCOUNT_MISMATCH_EVENT, onMismatch);
  }, [adopt, run, signedOutEverywhere]);

  // Another tab switched or signed out: follow it at once.
  useEffect(
    () =>
      onActiveAccountChangedElsewhere((email) => {
        if (!email) signedOutEverywhere();
        else void run(() => adopt(email, true));
      }),
    [adopt, run, signedOutEverywhere]
  );

  const value = useMemo<AccountsContextValue>(
    () => ({ user, accounts, switchTo, switchNext, addAccount, signOut, signOutAll }),
    [user, accounts, switchTo, switchNext, addAccount, signOut, signOutAll]
  );

  return (
    <AccountsContext.Provider value={value}>
      {/* Remounted on every switch so no state from the previous account survives. */}
      <Fragment key={generation}>{children}</Fragment>
      <AccountToast toast={toast} />
    </AccountsContext.Provider>
  );
}

function AccountToast({ toast }: { toast: { id: number; text: string; user?: AccountProfile } | null }) {
  return (
    <div
      aria-live="polite"
      className="fixed inset-x-0 top-[max(env(safe-area-inset-top),12px)] z-[70] flex justify-center pointer-events-none"
    >
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            role="status"
            initial={{ opacity: 0, y: -12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={PANEL_SPRING}
            className="surface-z3 rounded-full h-9 pl-1.5 pr-3.5 flex items-center gap-2 max-w-[min(360px,calc(100vw-32px))] text-[13px] text-[var(--text-primary)]"
          >
            {toast.user ? <Avatar user={toast.user} size={24} /> : <span className="w-1" />}
            <span className="truncate">{toast.text}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
