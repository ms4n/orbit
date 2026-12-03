import { get, set } from "idb-keyval";
import type { BootstrapPayload } from "@orbit/shared";

const CACHE_KEY = "orbit_bootstrap_cache_v2";
const QUEUE_KEY = "orbit_offline_mutations_v2";

export interface QueuedMutation {
  idempotencyKey: string;
  path: string;
  method: "POST" | "PATCH" | "DELETE";
  body?: string;
  createdAt: string;
}

export async function saveBootstrapCache(data: BootstrapPayload): Promise<void> {
  try {
    await set(CACHE_KEY, data);
  } catch {
    // Ignore private-mode storage errors
  }
}

export async function loadBootstrapCache(): Promise<BootstrapPayload | undefined> {
  try {
    return await get<BootstrapPayload>(CACHE_KEY);
  } catch {
    return undefined;
  }
}

export async function getOfflineQueue(): Promise<QueuedMutation[]> {
  try {
    return (await get<QueuedMutation[]>(QUEUE_KEY)) ?? [];
  } catch {
    return [];
  }
}

export async function enqueueOfflineMutation(item: QueuedMutation): Promise<number> {
  const queue = await getOfflineQueue();
  queue.push(item);
  await set(QUEUE_KEY, queue);
  return queue.length;
}

export async function flushOfflineQueue(): Promise<{ flushed: number; remaining: number }> {
  const queue = await getOfflineQueue();
  if (queue.length === 0) return { flushed: 0, remaining: 0 };

  const remaining: QueuedMutation[] = [];
  let flushed = 0;

  for (const item of queue) {
    try {
      const res = await fetch(item.path, {
        method: item.method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Idempotency-Key": item.idempotencyKey,
        },
        body: item.body,
      });
      if (res.ok || res.status === 404 || res.status === 409) {
        flushed += 1;
      } else {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }

  await set(QUEUE_KEY, remaining);
  return { flushed, remaining: remaining.length };
}
