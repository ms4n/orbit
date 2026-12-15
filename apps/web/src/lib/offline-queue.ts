import { del, get, set } from "idb-keyval";
import type { BootstrapPayload, TaskDetail } from "@orbit/shared";
import { ACCOUNT_HEADER, getActiveAccount } from "./account";

/** Offline copy of the last bootstrap, one per account (the key carries the email). */
const CACHE_PREFIX = "orbit_bootstrap_cache_v3:";
/** Pre-multi-account cache with no account on it: never shown, removed on sight. */
const LEGACY_CACHE_KEY = "orbit_bootstrap_cache_v2";
const QUEUE_KEY = "orbit_offline_mutations_v2";

export interface QueuedMutation {
  idempotencyKey: string;
  path: string;
  method: "POST" | "PATCH" | "DELETE";
  body?: string;
  createdAt: string;
  /** Account it was made in; it only replays as that account. */
  account?: string;
}

/** Saved under the payload's own account, so it can only ever be shown for that account. */
export async function saveBootstrapCache(data: BootstrapPayload): Promise<void> {
  try {
    await set(CACHE_PREFIX + data.user.email.toLowerCase(), data);
  } catch {
    // Ignore private-mode storage errors
  }
}

export async function loadBootstrapCache(
  email: string | null = getActiveAccount()
): Promise<BootstrapPayload | undefined> {
  if (!email) return undefined;
  try {
    void del(LEGACY_CACHE_KEY).catch(() => {});
    const cached = await get<BootstrapPayload>(CACHE_PREFIX + email);
    return cached && cached.user?.email?.toLowerCase() === email ? cached : undefined;
  } catch {
    return undefined;
  }
}

/** Offline copy of one task with its tab text, per account (the key carries the email). */
const TASK_CACHE_PREFIX = "orbit_task_cache_v1:";
const taskCacheKey = (email: string, taskId: string) => `${TASK_CACHE_PREFIX}${email.toLowerCase()}:${taskId}`;

export async function saveTaskDetailCache(email: string | null, task: TaskDetail): Promise<void> {
  if (!email) return;
  try {
    await set(taskCacheKey(email, task.id), task);
  } catch {
    // Ignore private-mode storage errors
  }
}

export async function loadTaskDetailCache(email: string | null, taskId: string): Promise<TaskDetail | undefined> {
  if (!email) return undefined;
  try {
    return await get<TaskDetail>(taskCacheKey(email, taskId));
  } catch {
    return undefined;
  }
}

export async function deleteBootstrapCache(email: string): Promise<void> {
  try {
    await del(CACHE_PREFIX + email.toLowerCase());
  } catch {
    /* ignore */
  }
}

/** Queued changes made in the account on screen. */
export async function countQueuedForActive(): Promise<number> {
  const active = getActiveAccount();
  return (await getOfflineQueue()).filter((m) => !m.account || m.account === active).length;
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
  const active = getActiveAccount();

  for (const item of queue) {
    // Another account's changes wait until that account is on screen again.
    if (item.account && item.account !== active) {
      remaining.push(item);
      continue;
    }
    try {
      const res = await fetch(item.path, {
        method: item.method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-Idempotency-Key": item.idempotencyKey,
          // Replays as the account that queued it; while another account is active the server
          // answers 412 and the change waits for that account.
          ...(item.account ? { [ACCOUNT_HEADER]: item.account } : {}),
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
  return { flushed, remaining: remaining.filter((m) => !m.account || m.account === active).length };
}
