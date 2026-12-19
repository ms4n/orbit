import AsyncStorage from "@react-native-async-storage/async-storage";
import { getAuthHeaders, getAuthSnapshot, resolveOrbitUrl } from "./auth";

const QUEUE_KEY = "orbit.mobile.offline_queue.v1";

export interface OfflineMutation {
  idempotencyKey: string;
  path: string;
  method: "POST" | "PATCH" | "DELETE";
  body?: string;
  createdAt: string;
  account?: string;
  conflict?: boolean;
  lastError?: string;
}

const listeners = new Set<(count: number) => void>();
let inFlightFlush: Promise<{ flushed: number; remaining: number; conflicts: number }> | null = null;

function notify(count: number) {
  for (const fn of listeners) fn(count);
}

export function subscribeOfflineQueue(listener: (count: number) => void): () => void {
  listeners.add(listener);
  listOfflineMutations()
    .then((items) => listener(items.length))
    .catch(() => {});
  return () => {
    listeners.delete(listener);
  };
}

export async function listOfflineMutations(): Promise<OfflineMutation[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OfflineMutation[]) : [];
  } catch {
    return [];
  }
}

async function saveOfflineMutations(items: OfflineMutation[]): Promise<void> {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(items)).catch(() => {});
  notify(items.length);
}

export async function enqueueOfflineMutation(item: OfflineMutation): Promise<void> {
  const existing = await listOfflineMutations();
  existing.push(item);
  await saveOfflineMutations(existing);
}

export async function dropOfflineMutation(idempotencyKey: string): Promise<void> {
  const existing = await listOfflineMutations();
  await saveOfflineMutations(existing.filter((m) => m.idempotencyKey !== idempotencyKey));
}

export async function flushOfflineMutations(): Promise<{
  flushed: number;
  remaining: number;
  conflicts: number;
}> {
  if (inFlightFlush) return inFlightFlush;

  inFlightFlush = (async () => {
    const { token, activeEmail } = getAuthSnapshot();
    const snapshot = await listOfflineMutations();
    if (!token || snapshot.length === 0) {
      return { flushed: 0, remaining: snapshot.length, conflicts: 0 };
    }

    const doneKeys = new Set<string>();
    const updatedMeta = new Map<string, Partial<OfflineMutation>>();
    let flushed = 0;
    let conflicts = 0;

    for (const item of snapshot) {
      if (item.account && activeEmail && item.account.toLowerCase() !== activeEmail.toLowerCase()) {
        continue;
      }
      try {
        const res = await fetch(resolveOrbitUrl(item.path), {
          method: item.method,
          headers: {
            "Content-Type": "application/json",
            "X-Idempotency-Key": item.idempotencyKey,
            ...getAuthHeaders(item.account ?? activeEmail),
          },
          body: item.body,
        });

        if (res.ok || res.status === 404) {
          doneKeys.add(item.idempotencyKey);
          flushed++;
        } else if (res.status === 409) {
          // Never silently drop version conflicts: mark so the user can inspect or overwrite.
          conflicts++;
          updatedMeta.set(item.idempotencyKey, {
            conflict: true,
            lastError: "Modified on another device (409 conflict)",
          });
        } else if (res.status >= 400 && res.status < 500) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          updatedMeta.set(item.idempotencyKey, {
            lastError: body.error ?? `Rejected (${res.status})`,
          });
        }
      } catch {
        // Still offline: leave queued.
      }
    }

    // Re-read storage so anything enqueued while flushing is preserved!
    const latest = await listOfflineMutations();
    const next = latest
      .filter((m) => !doneKeys.has(m.idempotencyKey))
      .map((m) => (updatedMeta.has(m.idempotencyKey) ? { ...m, ...updatedMeta.get(m.idempotencyKey) } : m));

    await saveOfflineMutations(next);
    return { flushed, remaining: next.length, conflicts };
  })().finally(() => {
    inFlightFlush = null;
  });

  return inFlightFlush;
}
