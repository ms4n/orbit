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
}

export async function enqueueOfflineMutation(item: OfflineMutation): Promise<void> {
  const existing = await listOfflineMutations();
  existing.push(item);
  await saveOfflineMutations(existing);
}

export async function flushOfflineMutations(): Promise<{ flushed: number; remaining: number }> {
  const { token, activeEmail } = getAuthSnapshot();
  if (!token) return { flushed: 0, remaining: (await listOfflineMutations()).length };

  const items = await listOfflineMutations();
  if (items.length === 0) return { flushed: 0, remaining: 0 };

  const remaining: OfflineMutation[] = [];
  let flushed = 0;

  for (const item of items) {
    // Only replay mutations belonging to the currently active account.
    if (item.account && activeEmail && item.account.toLowerCase() !== activeEmail.toLowerCase()) {
      remaining.push(item);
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
      if (res.ok || res.status === 404 || res.status === 409) {
        flushed++;
      } else if (res.status >= 500) {
        remaining.push(item);
      } else {
        // Drop permanent 4xx errors so the queue never blocks.
        flushed++;
      }
    } catch {
      remaining.push(item);
    }
  }

  await saveOfflineMutations(remaining);
  return { flushed, remaining: remaining.length };
}
