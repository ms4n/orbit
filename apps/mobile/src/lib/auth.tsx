import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import type { AccountProfile } from "@orbit/shared";
import { clearAccountCache } from "./queryCache";

WebBrowser.maybeCompleteAuthSession();

const TOKEN_KEY = "orbit_mobile_session_token";
const ACCOUNT_KEY = "orbit_mobile_active_account";
const PROFILE_KEY = "orbit_mobile_session_profiles";
const SERVER_URL_KEY = "orbit_mobile_server_url";

export const DEFAULT_ORBIT_URL =
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? "https://orbit.liwip.com";
export const MOBILE_CALLBACK_URL = "orbit://auth/callback";
export const SESSION_HEADER = "X-Orbit-Session";
export const SESSION_RENEW_HEADER = "X-Orbit-Session-Renew";
export const ACCOUNT_HEADER = "X-Orbit-Account";

export interface SessionState {
  token: string | null;
  user: AccountProfile | null;
  accounts: AccountProfile[];
  serverUrl: string;
}

let currentToken: string | null = null;
let currentActiveEmail: string | null = null;
let currentServerUrl: string = DEFAULT_ORBIT_URL;
const authListeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of authListeners) listener();
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_ORBIT_URL;
  if (!/^https?:\/\//i.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

export function getAuthSnapshot() {
  return {
    token: currentToken,
    activeEmail: currentActiveEmail,
    serverUrl: currentServerUrl,
  };
}

export function getAuthHeaders(accountOverride?: string | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (currentToken) headers[SESSION_HEADER] = currentToken;
  const email = accountOverride !== undefined ? accountOverride : currentActiveEmail;
  if (email) headers[ACCOUNT_HEADER] = email;
  return headers;
}

export function resolveOrbitUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const path = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
  return `${currentServerUrl}${path}`;
}

export async function applyRenewedSessionToken(nextToken: string | null | undefined): Promise<void> {
  if (!nextToken || nextToken === currentToken) return;
  currentToken = nextToken;
  await SecureStore.setItemAsync(TOKEN_KEY, nextToken).catch(() => {});
  notifyListeners();
}

export async function clearStoredSession(): Promise<void> {
  const prevEmail = currentActiveEmail;
  currentToken = null;
  currentActiveEmail = null;
  await Promise.all([
    SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {}),
    SecureStore.deleteItemAsync(ACCOUNT_KEY).catch(() => {}),
    SecureStore.deleteItemAsync(PROFILE_KEY).catch(() => {}),
    prevEmail ? clearAccountCache(prevEmail).catch(() => {}) : Promise.resolve(),
  ]);
  notifyListeners();
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function generatePkce(): Promise<{ nonce: string; verifier: string; challenge: string }> {
  const nonceBytes = await Crypto.getRandomBytesAsync(16);
  const verifierBytes = await Crypto.getRandomBytesAsync(32);
  const nonce = bytesToHex(nonceBytes);
  const verifier = bytesToHex(verifierBytes);
  const challenge = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier);
  return { nonce, verifier, challenge };
}

export interface MobileAuthCapabilities {
  protocol: number;
  scheme: string;
  devBypass: boolean;
}

export async function checkMobileAuth(serverUrl = currentServerUrl): Promise<MobileAuthCapabilities> {
  const res = await fetch(`${normalizeServerUrl(serverUrl)}/auth/mobile`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Orbit server did not enable mobile sign-in (${res.status}).`);
  }
  return (await res.json()) as MobileAuthCapabilities;
}

interface AuthContextValue extends SessionState {
  ready: boolean;
  signingIn: boolean;
  setServerUrl: (url: string) => Promise<void>;
  signInWithGoogle: (addingAccount?: boolean) => Promise<void>;
  signInDevBypass: () => Promise<void>;
  switchAccount: (email: string) => Promise<void>;
  signOut: (all?: boolean) => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AccountProfile | null>(null);
  const [accounts, setAccounts] = useState<AccountProfile[]>([]);
  const [serverUrl, setServerUrlState] = useState<string>(DEFAULT_ORBIT_URL);

  const persistSession = useCallback(
    async (
      nextToken: string | null,
      nextUser: AccountProfile | null,
      nextAccounts: AccountProfile[]
    ) => {
      currentToken = nextToken;
      currentActiveEmail = nextUser?.email ?? null;
      setToken(nextToken);
      setUser(nextUser);
      setAccounts(nextAccounts);

      if (nextToken) {
        await SecureStore.setItemAsync(TOKEN_KEY, nextToken).catch(() => {});
      } else {
        await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
      }
      if (nextUser?.email) {
        await SecureStore.setItemAsync(ACCOUNT_KEY, nextUser.email).catch(() => {});
        await SecureStore.setItemAsync(
          PROFILE_KEY,
          JSON.stringify({ user: nextUser, accounts: nextAccounts })
        ).catch(() => {});
      } else {
        await SecureStore.deleteItemAsync(ACCOUNT_KEY).catch(() => {});
        await SecureStore.deleteItemAsync(PROFILE_KEY).catch(() => {});
      }
      notifyListeners();
    },
    []
  );

  const refreshSession = useCallback(async () => {
    if (!currentToken) {
      setUser(null);
      setAccounts([]);
      return;
    }
    try {
      const res = await fetch(`${currentServerUrl}/auth/me`, {
        headers: getAuthHeaders(null),
      });
      const renewed = res.headers.get(SESSION_RENEW_HEADER);
      if (renewed) await applyRenewedSessionToken(renewed);
      if (res.status === 401 || res.status === 403) {
        await persistSession(null, null, []);
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as { user: AccountProfile; accounts: AccountProfile[] };
      await persistSession(currentToken, data.user, data.accounts);
    } catch {
      // Offline or transient network error: keep stored session & profiles intact for offline boot.
    }
  }, [persistSession]);

  useEffect(() => {
    const sync = () => {
      setToken(currentToken);
      if (!currentToken) {
        setUser(null);
        setAccounts([]);
      }
    };
    authListeners.add(sync);
    return () => {
      authListeners.delete(sync);
    };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [savedUrl, savedToken, savedAccount, savedProfilesRaw] = await Promise.all([
          SecureStore.getItemAsync(SERVER_URL_KEY).catch(() => null),
          SecureStore.getItemAsync(TOKEN_KEY).catch(() => null),
          SecureStore.getItemAsync(ACCOUNT_KEY).catch(() => null),
          SecureStore.getItemAsync(PROFILE_KEY).catch(() => null),
        ]);
        if (!active) return;

        const resolvedUrl = normalizeServerUrl(savedUrl || DEFAULT_ORBIT_URL);
        currentServerUrl = resolvedUrl;
        setServerUrlState(resolvedUrl);

        if (savedToken) {
          currentToken = savedToken;
          currentActiveEmail = savedAccount;
          setToken(savedToken);

          // Hydrate cached AccountProfile before setReady(true) so cold offline boot
          // immediately renders cached Board & Tasks with zero network wait.
          if (savedProfilesRaw) {
            try {
              const parsed = JSON.parse(savedProfilesRaw) as {
                user?: AccountProfile;
                accounts?: AccountProfile[];
              };
              if (parsed.user?.email) {
                currentActiveEmail = parsed.user.email;
                setUser(parsed.user);
                setAccounts(parsed.accounts?.length ? parsed.accounts : [parsed.user]);
              }
            } catch {
              // ignore malformed profile cache
            }
          } else if (savedAccount) {
            const fallbackUser: AccountProfile = { email: savedAccount };
            setUser(fallbackUser);
            setAccounts([fallbackUser]);
          }
        }
      } finally {
        if (active) setReady(true);
      }

      // Revalidate session in the background without blocking cold start.
      if (active && currentToken) {
        void refreshSession();
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshSession]);

  const setServerUrl = useCallback(
    async (raw: string) => {
      const prevAccounts = accounts;
      const normalized = normalizeServerUrl(raw);
      currentServerUrl = normalized;
      setServerUrlState(normalized);
      await SecureStore.setItemAsync(SERVER_URL_KEY, normalized).catch(() => {});
      await Promise.all(prevAccounts.map((a) => clearAccountCache(a.email).catch(() => {})));
      await persistSession(null, null, []);
    },
    [accounts, persistSession]
  );

  const signInWithGoogle = useCallback(
    async (addingAccount = false) => {
      setSigningIn(true);
      try {
        const { nonce, verifier, challenge } = await generatePkce();
        const authUrl = `${currentServerUrl}/auth/google?mobile=1&nonce=${nonce}&challenge=${challenge}`;
        const result = await WebBrowser.openAuthSessionAsync(authUrl, MOBILE_CALLBACK_URL);
        if (result.type !== "success" || !result.url) {
          if (result.type === "cancel" || result.type === "dismiss") return;
          throw new Error("Sign-in was interrupted.");
        }
        const parsed = new URL(result.url);
        const error = parsed.searchParams.get("error");
        if (error === "cancelled") return;
        const returnedState = parsed.searchParams.get("state");
        const code = parsed.searchParams.get("code");
        if (!code || returnedState !== nonce) {
          throw new Error("Sign-in verification failed. Please try again.");
        }
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (addingAccount && currentToken) headers[SESSION_HEADER] = currentToken;
        const exchange = await fetch(`${currentServerUrl}/auth/mobile`, {
          method: "POST",
          headers,
          body: JSON.stringify({ code, verifier }),
        });
        const body = (await exchange.json().catch(() => ({}))) as {
          ok?: boolean;
          token?: string;
          user?: AccountProfile;
          accounts?: AccountProfile[];
          error?: string;
        };
        if (!exchange.ok || !body.token || !body.user) {
          throw new Error(body.error ?? `Sign-in failed (${exchange.status}).`);
        }
        await persistSession(body.token, body.user, body.accounts ?? [body.user]);
      } finally {
        setSigningIn(false);
      }
    },
    [persistSession]
  );

  const signInDevBypass = useCallback(async () => {
    setSigningIn(true);
    try {
      const res = await fetch(`${currentServerUrl}/auth/mobile/dev`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        user?: AccountProfile;
        accounts?: AccountProfile[];
        error?: string;
      };
      if (!res.ok || !body.token || !body.user) {
        throw new Error(body.error ?? "Dev sign-in is disabled on this server.");
      }
      await persistSession(body.token, body.user, body.accounts ?? [body.user]);
    } finally {
      setSigningIn(false);
    }
  }, [persistSession]);

  const switchAccount = useCallback(
    async (email: string) => {
      const res = await fetch(`${currentServerUrl}/auth/switch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(null),
        },
        body: JSON.stringify({ email }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        user?: AccountProfile;
        accounts?: AccountProfile[];
        error?: string;
      };
      if (!res.ok || !body.user) {
        throw new Error(body.error ?? `Couldn't switch account (${res.status})`);
      }
      const nextToken = body.token ?? res.headers.get(SESSION_RENEW_HEADER) ?? currentToken;
      await persistSession(nextToken, body.user, body.accounts ?? accounts);
    },
    [accounts, persistSession]
  );

  const signOut = useCallback(
    async (all = false) => {
      const departingEmails = all
        ? accounts.map((a) => a.email)
        : user?.email
          ? [user.email]
          : [];
      await Promise.all(departingEmails.map((email) => clearAccountCache(email).catch(() => {})));

      try {
        const res = await fetch(`${currentServerUrl}/auth/logout`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getAuthHeaders(null),
          },
          body: JSON.stringify({ all }),
        });
        if (res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            token?: string | null;
            user?: AccountProfile | null;
            accounts?: AccountProfile[];
          };
          if (body.user && body.token) {
            await persistSession(body.token, body.user, body.accounts ?? [body.user]);
            return;
          }
        }
      } catch {
        // Clear local credentials even if offline.
      }
      await persistSession(null, null, []);
    },
    [accounts, persistSession, user?.email]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ready,
      signingIn,
      token,
      user,
      accounts,
      serverUrl,
      setServerUrl,
      signInWithGoogle,
      signInDevBypass,
      switchAccount,
      signOut,
      refreshSession,
    }),
    [
      ready,
      signingIn,
      token,
      user,
      accounts,
      serverUrl,
      setServerUrl,
      signInWithGoogle,
      signInDevBypass,
      switchAccount,
      signOut,
      refreshSession,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
