import { useEffect, useRef } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { TaskDetail, TaskPageSummary } from "@orbit/shared";
import { api, UnauthorizedError } from "../lib/api";
import { getActiveAccount } from "../lib/account";
import { loadTaskDetailCache, saveTaskDetailCache } from "../lib/offline-queue";

/**
 * One task with its tab text. Task lists (bootstrap) carry tab titles only;
 * the inspector loads the open task in full, keeps it per task id, and falls
 * back to the copy saved on this device when offline.
 */
export const taskDetailKey = (taskId: string) => ["orbit", "task", taskId] as const;

async function fetchTaskDetail(taskId: string): Promise<TaskDetail> {
  const email = getActiveAccount();
  if (!navigator.onLine) {
    const cached = await loadTaskDetailCache(email, taskId);
    if (cached) return cached;
    throw new Error("You're offline.");
  }
  try {
    const { task } = await api.getTask(taskId);
    void saveTaskDetailCache(email, task);
    return task;
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    const cached = await loadTaskDetailCache(email, taskId);
    if (cached) return cached;
    throw err;
  }
}

/** Changes the cached full task (and its offline copy), if it is loaded. */
export function patchTaskDetail(qc: QueryClient, taskId: string, fn: (task: TaskDetail) => TaskDetail) {
  const next = qc.setQueryData<TaskDetail>(taskDetailKey(taskId), (prev) => (prev ? fn(prev) : prev));
  if (next) void saveTaskDetailCache(getActiveAccount(), next);
}

/**
 * The open task in full. `summaries` are the task's tabs as the list has
 * them: a tab the full copy lacks, or one changed since (another device, the
 * assistant), loads it again.
 */
export function useTaskDetail(taskId: string | undefined, summaries: TaskPageSummary[]) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: taskDetailKey(taskId ?? ""),
    queryFn: () => fetchTaskDetail(taskId!),
    enabled: !!taskId,
    staleTime: 30_000,
    // Runs offline too, to read the saved copy.
    networkMode: "always",
    retry: (count, err) => !(err instanceof UnauthorizedError) && count < 1,
  });

  const detail = query.data;
  const behind =
    !!detail &&
    summaries.some((s) => {
      const full = detail.pages.find((p) => p.id === s.id);
      return !full || s.updatedAt > full.updatedAt;
    });
  // Once per change of the list's tabs: a list older than the server (a tab
  // deleted elsewhere) must not reload it over and over.
  const signature = `${taskId}|${summaries.map((s) => `${s.id}@${s.updatedAt}`).join(",")}`;
  const reloadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!taskId || !behind || query.isFetching || !navigator.onLine || reloadedFor.current === signature) return;
    reloadedFor.current = signature;
    void qc.invalidateQueries({ queryKey: taskDetailKey(taskId) });
  }, [qc, taskId, behind, query.isFetching, signature]);

  return query;
}
