import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import type { AuthConfig, Passkey } from "@orbit/shared";
import { request } from "./api";
import { isDesktopApp } from "./desktop";

/**
 * Passkeys in the browser. The Mac app's web view can only use them once the
 * app is signed for the domain, so it keeps Google sign-in for now.
 */
export const passkeysSupported = !isDesktopApp && typeof window !== "undefined" && browserSupportsWebAuthn();

let configPromise: Promise<AuthConfig> | null = null;
/** Whether the server has passkeys turned on (it needs its domain set). */
export function fetchAuthConfig(): Promise<AuthConfig> {
  configPromise ??= fetch("/auth/config", { credentials: "include" })
    .then((r) => (r.ok ? (r.json() as Promise<AuthConfig>) : { passkeys: false }))
    .catch(() => ({ passkeys: false }));
  return configPromise;
}

/** The person closed the system prompt or it timed out: not an error worth showing. */
export function isPasskeyCancel(err: unknown): boolean {
  const e = err as { name?: string; code?: string } | null;
  return e?.name === "NotAllowedError" || e?.name === "AbortError" || e?.code === "ERROR_CEREMONY_ABORTED";
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

/** Signed out: pick a passkey, verify it, and get a session cookie. */
export async function signInWithPasskey(): Promise<void> {
  const { options } = await post<{ options: PublicKeyCredentialRequestOptionsJSON }>("/auth/passkey/login/options");
  const response = await startAuthentication({ optionsJSON: options });
  await post("/auth/passkey/login/verify", { response });
}

export const passkeyApi = {
  list: () => request<{ passkeys: Passkey[] }>("/api/v1/passkeys").then((r) => r.passkeys),
  /** Runs the system prompt and saves the new passkey on this account. */
  add: async (): Promise<Passkey> => {
    const { options } = await request<{ options: PublicKeyCredentialCreationOptionsJSON }>(
      "/api/v1/passkeys/register/options",
      { method: "POST" }
    );
    const response = await startRegistration({ optionsJSON: options });
    const { passkey } = await request<{ passkey: Passkey }>("/api/v1/passkeys/register/verify", {
      method: "POST",
      body: JSON.stringify({ response }),
    });
    return passkey;
  },
  rename: (id: string, name: string) =>
    request<{ passkey: Passkey }>(`/api/v1/passkeys/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  remove: (id: string) => request<void>(`/api/v1/passkeys/${id}`, { method: "DELETE" }),
};

/** "Not now" on the offer sheet, remembered per account. */
const OFFER_KEY = (email: string) => `orbit_passkey_offer_dismissed:${email}`;
export const passkeyOffer = {
  dismissed: (email: string) => {
    try {
      return localStorage.getItem(OFFER_KEY(email)) === "1";
    } catch {
      return true;
    }
  },
  dismiss: (email: string) => {
    try {
      localStorage.setItem(OFFER_KEY(email), "1");
    } catch {}
  },
};
