/**
 * Work that runs after the response is sent (Cloudflare's ctx.waitUntil).
 * Each promise is tracked until it settles; a failure is logged, never
 * thrown, and shutdown waits for whatever is still running (drainBackground).
 */
const pending = new Set<Promise<void>>();

export function waitUntil(promise: Promise<unknown>, label = "background task"): void {
  const tracked: Promise<void> = promise.then(
    () => undefined,
    (err) => console.error(`[background] ${label} failed:`, err instanceof Error ? err.message : err)
  );
  pending.add(tracked);
  void tracked.finally(() => pending.delete(tracked));
}

/** How many background tasks are still running. */
export function backgroundCount(): number {
  return pending.size;
}

/** Waits for every tracked task (including ones started meanwhile), up to `timeoutMs`. */
export async function drainBackground(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (pending.size > 0) {
    const left = deadline - Date.now();
    if (left <= 0) return false;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled([...pending]),
      new Promise((resolve) => {
        timer = setTimeout(resolve, left);
      }),
    ]);
    clearTimeout(timer);
  }
  return true;
}
