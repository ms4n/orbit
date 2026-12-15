import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { haptic, type Haptic } from "../lib/haptics";
import {
  getLocalToday,
  type BootstrapPayload,
  type BulkUpdateTasksInput,
  type CreateProjectInput,
  type CreateSectionInput,
  type CreateTaskInput,
  type CreateTaskPageInput,
  type FilterGroup,
  type Task,
  type TaskPage,
  type TaskPageSummary,
  type UpdateProjectInput,
  type UpdateTaskInput,
  type UpdateTaskPageInput,
} from "@orbit/shared";
import { api, ConflictError, UnauthorizedError } from "../lib/api";
import { ACCOUNT_MISMATCH_EVENT, AccountMismatchError, getActiveAccount, setActiveAccount } from "../lib/account";
import {
  countQueuedForActive,
  flushOfflineQueue,
  loadBootstrapCache,
  saveBootstrapCache,
} from "../lib/offline-queue";
import { announceTasksChanged, onTasksChangedElsewhere } from "../lib/sync";
import { patchTaskDetail, taskDetailKey } from "./useTaskDetail";

/** While a window is on screen, it also checks for changes made on other devices this often. */
const BACKGROUND_REFRESH_MS = 60_000;
/** A new task's category arrives from AI a moment after it is saved; refresh then. */
const AUTO_SORT_REFRESH_MS = 4_000;

export const BOOTSTRAP_KEY = ["orbit", "bootstrap"] as const;
/** Recently completed tasks, one list per project plus "all". */
export const COMPLETED_KEY = ["orbit", "completed"] as const;
const completedKey = (projectId?: string | null) => [...COMPLETED_KEY, projectId ?? "all"] as const;
const COMPLETED_LIMIT = 30;

type QC = ReturnType<typeof useQueryClient>;

/**
 * The view's recently completed tasks. Fetched as soon as the view shows (not
 * when "Show completed" opens), so the list is already there when you open it.
 */
export function useCompletedTasks(projectId?: string | null) {
  return useQuery({
    queryKey: completedKey(projectId),
    queryFn: async () => {
      const params: Record<string, string> = { view: "completed", limit: String(COMPLETED_LIMIT) };
      if (projectId) params.projectId = projectId;
      return (await api.listTasks(params)).tasks;
    },
    staleTime: 30_000,
  });
}

/** Puts a just-completed task at the top of every completed list it belongs to. */
function addToCompleted(qc: QC, task: Task) {
  for (const [key, list] of qc.getQueriesData<Task[]>({ queryKey: COMPLETED_KEY })) {
    const scope = key[2];
    if (!list || (scope !== "all" && scope !== task.projectId)) continue;
    qc.setQueryData<Task[]>(key, [task, ...list.filter((t) => t.id !== task.id)].slice(0, COMPLETED_LIMIT));
  }
}

function removeFromCompleted(qc: QC, id: string) {
  for (const [key, list] of qc.getQueriesData<Task[]>({ queryKey: COMPLETED_KEY })) {
    if (list?.some((t) => t.id === id)) qc.setQueryData<Task[]>(key, list.filter((t) => t.id !== id));
  }
}

function restoreCompleted(qc: QC, snapshot: Array<[readonly unknown[], Task[] | undefined]>) {
  for (const [key, list] of snapshot) qc.setQueryData(key, list);
}

/** A patch that only changes a task's notes (the editor's autosave). */
function isNotesOnly(data: UpdateTaskInput): boolean {
  const keys = Object.keys(data).filter((k) => data[k as keyof UpdateTaskInput] !== undefined);
  return keys.length > 0 && keys.every((k) => k === "description");
}

export interface UndoAction {
  id: string;
  label: string;
  undo: () => Promise<void>;
}

export function useOrbitData() {
  const qc = useQueryClient();
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [queuedCount, setQueuedCount] = useState(0);
  const [conflict, setConflict] = useState<ConflictError | null>(null);
  const [undoToast, setUndoToast] = useState<UndoAction | null>(null);

  // Hydrate initial cache from IndexedDB for instant offline startup
  useEffect(() => {
    loadBootstrapCache().then((cached) => {
      if (cached && !qc.getQueryData(BOOTSTRAP_KEY)) {
        qc.setQueryData(BOOTSTRAP_KEY, cached);
      }
    });
    countQueuedForActive().then(async (count) => {
      setQueuedCount(count);
      // Changes queued in this account while another one was on screen go out now.
      if (count > 0 && navigator.onLine) setQueuedCount((await flushOfflineQueue()).remaining);
    });
  }, [qc]);

  const bootstrapQuery = useQuery({
    queryKey: BOOTSTRAP_KEY,
    queryFn: async () => {
      let data: BootstrapPayload;
      try {
        data = await api.getBootstrap();
      } catch (err) {
        // First load with a stale account remembered (e.g. just signed in to another one):
        // nothing is on screen yet, so adopt the session's account and load it.
        if (!(err instanceof AccountMismatchError) || qc.getQueryData(BOOTSTRAP_KEY)) throw err;
        setActiveAccount((await api.me()).user.email);
        data = await api.getBootstrap();
      }
      await saveBootstrapCache(data);
      // The payload must be the account this tab shows (the request carried it, so the
      // server already checked); the first load after sign-in just records it.
      const shown = getActiveAccount();
      const email = data.user.email.toLowerCase();
      if (!shown) setActiveAccount(email);
      else if (shown !== email) {
        window.dispatchEvent(new Event(ACCOUNT_MISMATCH_EVENT));
        throw new AccountMismatchError();
      }
      return data;
    },
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: (count, err) =>
      !(err instanceof UnauthorizedError) && !(err instanceof AccountMismatchError) && count < 2,
  });

  // Visibility sync + online queue replay
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
      }
    };
    const onOnline = async () => {
      setIsOffline(false);
      const { remaining } = await flushOfflineQueue();
      setQueuedCount(remaining);
      qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
    };
    const onOffline = () => setIsOffline(true);
    // Another window (the desktop quick-add, another tab) saved something.
    const stopListening = onTasksChangedElsewhere(() => {
      qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
      qc.invalidateQueries({ queryKey: COMPLETED_KEY });
    });
    // A window left open (say, on a second screen) still picks up changes
    // from the phone. focusManager would pause a TanStack interval whenever
    // the window is not focused, so this one only checks that it is on screen.
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
      }
    }, BACKGROUND_REFRESH_MS);

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      stopListening();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [qc]);

  // 5-second auto-dismiss for Undo Toast
  useEffect(() => {
    if (!undoToast) return;
    const t = window.setTimeout(() => setUndoToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [undoToast]);

  const triggerUndo = useCallback(async () => {
    if (!undoToast) return;
    haptic("light");
    const action = undoToast;
    setUndoToast(null);
    await action.undo();
    qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
  }, [undoToast, qc]);

  const createTask = useMutation({
    mutationFn: (input: CreateTaskInput) => api.createTask(input),
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      if (prev) {
        const now = new Date().toISOString();
        const optimistic: Task = {
          id: `temp-${crypto.randomUUID()}`,
          title: input.title,
          description: input.description ?? null,
          status: input.status ?? "open",
          priority: input.priority ?? 3,
          projectId: input.projectId ?? null,
          categoryId: input.categoryId ?? null,
          sectionId: input.sectionId ?? null,
          parentTaskId: input.parentTaskId ?? null,
          scheduledDate: input.scheduledDate ?? null,
          scheduledTime: input.scheduledTime ?? null,
          deadline: input.deadline ?? null,
          estimatedMinutes: input.estimatedMinutes ?? null,
          externalUrl: input.externalUrl ?? null,
          recurrenceRule: input.recurrenceRule ?? null,
          sortOrder: "zzzz",
          source: "manual",
          version: 1,
          createdAt: now,
          updatedAt: now,
          completedAt: null,
          deletedAt: null,
          labels: [],
          pages: [],
        };
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, {
          ...prev,
          tasks: [optimistic, ...prev.tasks],
        });
      }
      return { prev };
    },
    onSuccess: (_res, input) => {
      announceTasksChanged();
      // AI picks the category in the background: look again once it has.
      const hasCategories = (qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY)?.categories ?? []).length > 0;
      if (input.categoryId === undefined && hasCategories) {
        window.setTimeout(() => {
          qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
          announceTasksChanged();
        }, AUTO_SORT_REFRESH_MS);
      }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
    },
    onSettled: async () => {
      setQueuedCount(await countQueuedForActive());
      if (navigator.onLine) qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
    },
  });

  const updateTask = useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateTaskInput }) => api.updateTask(id, data),
    onMutate: async ({ id, data }) => {
      // Notes autosave while typing: nothing on screen but the editor shows
      // them, so skip the optimistic redraw and the full refetch (see onSuccess).
      if (isNotesOnly(data)) return { prev: undefined, oldTask: undefined, notesOnly: true };
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      const oldTask = prev?.tasks.find((t) => t.id === id);
      if (prev) {
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, {
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === id ? { ...t, ...data, updatedAt: new Date().toISOString() } : t
          ),
        });
      }
      return { prev, oldTask, notesOnly: false };
    },
    onSuccess: (res, vars, ctx) => {
      if (ctx?.notesOnly) {
        // One task changes in the cache (its notes and new version), nothing else.
        const saved = (res as { task?: Task } | undefined)?.task;
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, (prev) =>
          prev
            ? {
                ...prev,
                tasks: prev.tasks.map((t) =>
                  t.id === vars.id
                    ? saved
                      ? // Tabs keep the cached list: a tab added while this save was in flight isn't in `saved`.
                        { ...saved, labels: saved.labels ?? t.labels, pages: t.pages ?? saved.pages ?? [] }
                      : { ...t, ...vars.data }
                    : t
                ),
              }
            : prev
        );
        return;
      }
      if (vars.data.scheduledDate !== undefined && ctx?.oldTask) {
        const previousDate = ctx.oldTask.scheduledDate;
        setUndoToast({
          id: crypto.randomUUID(),
          label: `Rescheduled "${ctx.oldTask.title}"`,
          undo: async () => {
            await api.updateTask(vars.id, { scheduledDate: previousDate, force: true });
          },
        });
      }
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
      if (err instanceof ConflictError) setConflict(err);
    },
    onSettled: async (_res, err, _vars, ctx) => {
      setQueuedCount(await countQueuedForActive());
      if (navigator.onLine && (!ctx?.notesOnly || err)) qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
    },
  });

  const bulkUpdateTasks = useMutation({
    mutationFn: (input: BulkUpdateTasksInput) => api.bulkUpdateTasks(input),
    onSettled: () => qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY }),
  });

  const completeTask = useMutation({
    mutationFn: (id: string) => api.completeTask(id, getLocalToday()),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      await qc.cancelQueries({ queryKey: COMPLETED_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      const prevCompleted = qc.getQueriesData<Task[]>({ queryKey: COMPLETED_KEY });
      const oldTask = prev?.tasks.find((t) => t.id === id);
      if (prev) {
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, {
          ...prev,
          tasks: prev.tasks.filter((t) => t.id !== id),
        });
      }
      // It shows up under "Show completed" in the same frame it leaves the list.
      if (oldTask) addToCompleted(qc, { ...oldTask, completedAt: new Date().toISOString() });
      return { prev, prevCompleted, oldTask };
    },
    onSuccess: (_res, id, ctx) => {
      if (ctx?.oldTask) {
        setUndoToast({
          id: crypto.randomUUID(),
          label: `Completed "${ctx.oldTask.title}"`,
          undo: async () => {
            await reopenTask.mutateAsync(id);
          },
        });
      }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
      if (ctx?.prevCompleted) restoreCompleted(qc, ctx.prevCompleted);
    },
    onSettled: async () => {
      setQueuedCount(await countQueuedForActive());
      if (navigator.onLine) {
        qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
        qc.invalidateQueries({ queryKey: COMPLETED_KEY });
      }
    },
  });

  /** Un-completes a task: back in its list and out of "completed" at once. */
  const reopenTask = useMutation({
    mutationFn: (id: string) => api.reopenTask(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      await qc.cancelQueries({ queryKey: COMPLETED_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      const prevCompleted = qc.getQueriesData<Task[]>({ queryKey: COMPLETED_KEY });
      const task = prevCompleted.flatMap(([, list]) => list ?? []).find((t) => t.id === id);
      removeFromCompleted(qc, id);
      if (prev && task && !prev.tasks.some((t) => t.id === id)) {
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, {
          ...prev,
          tasks: [...prev.tasks, { ...task, completedAt: null, status: "open" }],
        });
      }
      return { prev, prevCompleted };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
      if (ctx?.prevCompleted) restoreCompleted(qc, ctx.prevCompleted);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
      qc.invalidateQueries({ queryKey: COMPLETED_KEY });
    },
  });

  const deleteTask = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      const oldTask = prev?.tasks.find((t) => t.id === id);
      if (prev) {
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, {
          ...prev,
          tasks: prev.tasks.filter((t) => t.id !== id),
        });
      }
      return { prev, oldTask };
    },
    onSuccess: (_res, id, ctx) => {
      if (ctx?.oldTask) {
        setUndoToast({
          id: crypto.randomUUID(),
          label: `Moved "${ctx.oldTask.title}" to Trash`,
          undo: async () => {
            await api.restoreTask(id);
          },
        });
      }
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
    },
    onSettled: async () => {
      setQueuedCount(await countQueuedForActive());
      if (navigator.onLine) qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
    },
  });

  const createProject = useMutation({
    mutationFn: (input: CreateProjectInput) => api.createProject(input),
    onSettled: () => qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY }),
  });

  const updateProject = useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateProjectInput }) => api.updateProject(id, data),
    onMutate: async ({ id, data }) => {
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      if (prev) {
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, {
          ...prev,
          projects: prev.projects.map((p) =>
            p.id === id
              ? { ...p, ...(data.name ? { name: data.name } : {}), ...(data.color ? { color: data.color } : {}) }
              : p
          ),
        });
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY }),
  });

  /** Deletes a project; its tasks move to the Inbox (projectId set null server-side). */
  const deleteProject = useMutation({
    mutationFn: (id: string) => api.deleteProject(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      if (prev) {
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, {
          ...prev,
          projects: prev.projects.filter((p) => p.id !== id),
          sections: prev.sections.filter((s) => s.projectId !== id),
          tasks: prev.tasks.map((t) =>
            t.projectId === id ? { ...t, projectId: null, sectionId: null } : t
          ),
        });
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY }),
  });

  const createSection = useMutation({
    mutationFn: (input: CreateSectionInput) => api.createSection(input),
    onSettled: () => qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY }),
  });

  const renameSection = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api.updateSection(id, name),
    onMutate: async ({ id, name }) => {
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      if (prev) {
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, {
          ...prev,
          sections: prev.sections.map((s) => (s.id === id ? { ...s, name } : s)),
        });
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY }),
  });

  /** Deletes a section; its tasks move back to the project's "General" group. */
  const deleteSection = useMutation({
    mutationFn: (id: string) => api.deleteSection(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      if (prev) {
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, {
          ...prev,
          sections: prev.sections.filter((s) => s.id !== id),
          tasks: prev.tasks.map((t) => (t.sectionId === id ? { ...t, sectionId: null } : t)),
        });
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY }),
  });

  const createSavedView = useMutation({
    mutationFn: (input: { name: string; color?: string; filterAst: FilterGroup; pinned?: boolean }) =>
      api.createSavedView(input),
    onSettled: () => qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY }),
  });

  const deleteSavedView = useMutation({
    mutationFn: (id: string) => api.deleteSavedView(id),
    onSettled: () => qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY }),
  });

  /** Changes made through categories: refresh, and tell the other windows. */
  const afterCategoryChange = () => {
    qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
    announceTasksChanged();
  };

  const createCategory = useMutation({
    mutationFn: (name: string) => api.createCategory(name),
    onSettled: afterCategoryChange,
  });

  const updateCategory = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { name?: string; color?: string; sortOrder?: string } }) =>
      api.updateCategory(id, patch),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      if (prev) {
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, {
          ...prev,
          categories: (prev.categories ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)),
        });
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
    },
    onSettled: afterCategoryChange,
  });

  /** Deletes a category; its tasks become uncategorized. */
  const deleteCategory = useMutation({
    mutationFn: (id: string) => api.deleteCategory(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      if (prev) {
        qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, {
          ...prev,
          categories: (prev.categories ?? []).filter((c) => c.id !== id),
          tasks: prev.tasks.map((t) => (t.categoryId === id ? { ...t, categoryId: null } : t)),
        });
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
    },
    onSettled: afterCategoryChange,
  });

  /** AI: proposes categories when there are none, otherwise sorts uncategorized tasks. */
  const sortWithAI = useMutation({
    mutationFn: async (hasCategories: boolean) => {
      if (hasCategories) return { sorted: (await api.sortCategories()).sorted };
      return { sorted: (await api.suggestCategories()).sorted };
    },
    onSettled: afterCategoryChange,
  });

  // ---- Task pages (extra tabs after the notes) ------------------------------
  // The list (bootstrap) has each tab's title and order; the open task's full
  // copy (useTaskDetail) has the text too. Both follow every change. A page
  // change never bumps the task's version (the server only touches
  // updatedAt), so the next edit of the task's own fields can't conflict.

  /** Applies a change to the listed task's tabs (no text there). */
  const patchTaskPages = (taskId: string, fn: (pages: TaskPageSummary[]) => TaskPageSummary[]) => {
    qc.setQueryData<BootstrapPayload>(BOOTSTRAP_KEY, (prev) =>
      prev
        ? { ...prev, tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, pages: fn(t.pages ?? []) } : t)) }
        : prev
    );
  };
  const sortPages = <P extends TaskPageSummary>(pages: P[]) =>
    [...pages].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
  const summary = ({ body: _b, ...rest }: TaskPage): TaskPageSummary => rest;
  /** Reloads the open task's full copy (after a change to its list of tabs). */
  const reloadDetail = (taskId: string) => {
    if (navigator.onLine) void qc.invalidateQueries({ queryKey: taskDetailKey(taskId) });
  };

  /** Resolves with the new page, or rejects with the server's message (duplicate name, 20 tabs). */
  const addTaskPage = useMutation({
    mutationFn: ({ taskId, input }: { taskId: string; input: CreateTaskPageInput }) => api.addTaskPage(taskId, input),
    onSuccess: ({ page }, { taskId }) => {
      patchTaskPages(taskId, (pages) => sortPages([...pages.filter((p) => p.id !== page.id), summary(page)]));
      patchTaskDetail(qc, taskId, (t) => ({ ...t, pages: sortPages([...t.pages.filter((p) => p.id !== page.id), page]) }));
      announceTasksChanged();
    },
  });

  const updateTaskPage = useMutation({
    mutationFn: ({ taskId, pageId, input }: { taskId: string; pageId: string; input: UpdateTaskPageInput }) =>
      api.updateTaskPage(taskId, pageId, input),
    onMutate: async ({ taskId, pageId, input }) => {
      // Body edits autosave while typing: only the editor shows them, so no refetch.
      const bodyOnly = input.title === undefined && input.sortOrder === undefined;
      if (!bodyOnly) await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      const { body: _body, ...listed } = input;
      if (!bodyOnly) {
        patchTaskPages(taskId, (pages) => sortPages(pages.map((p) => (p.id === pageId ? { ...p, ...listed } : p))));
      }
      // The full copy keeps the edit even when it waits in the offline queue.
      patchTaskDetail(qc, taskId, (t) => ({
        ...t,
        pages: sortPages(t.pages.map((p) => (p.id === pageId ? { ...p, ...input } : p))),
      }));
      return { prev, bodyOnly };
    },
    onSuccess: (res, { taskId }, ctx) => {
      if (!res || !("page" in res)) return;
      const page = res.page;
      patchTaskPages(taskId, (pages) => sortPages(pages.map((p) => (p.id === page.id ? summary(page) : p))));
      patchTaskDetail(qc, taskId, (t) => ({ ...t, pages: sortPages(t.pages.map((p) => (p.id === page.id ? page : p))) }));
      if (!ctx?.bodyOnly) reloadDetail(taskId);
      announceTasksChanged();
    },
    onError: (_err, { taskId }, ctx) => {
      if (ctx?.prev && !ctx.bodyOnly) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
      if (navigator.onLine) qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
      reloadDetail(taskId);
    },
    onSettled: async () => setQueuedCount(await countQueuedForActive()),
  });

  const deleteTaskPage = useMutation({
    mutationFn: ({ taskId, pageId }: { taskId: string; pageId: string }) => api.deleteTaskPage(taskId, pageId),
    onMutate: async ({ taskId, pageId }) => {
      await qc.cancelQueries({ queryKey: BOOTSTRAP_KEY });
      const prev = qc.getQueryData<BootstrapPayload>(BOOTSTRAP_KEY);
      patchTaskPages(taskId, (pages) => pages.filter((p) => p.id !== pageId));
      patchTaskDetail(qc, taskId, (t) => ({ ...t, pages: t.pages.filter((p) => p.id !== pageId) }));
      return { prev };
    },
    onSuccess: () => announceTasksChanged(),
    onError: (_err, { taskId }, ctx) => {
      if (ctx?.prev) qc.setQueryData(BOOTSTRAP_KEY, ctx.prev);
      reloadDetail(taskId);
    },
    onSettled: async (_res, _err, { taskId }) => {
      reloadDetail(taskId);
      setQueuedCount(await countQueuedForActive());
    },
  });

  const createReminder = useMutation({
    mutationFn: ({ taskId, remindAt }: { taskId: string; remindAt: string }) =>
      api.createReminder(taskId, remindAt),
    onSettled: () => qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY }),
  });

  const deleteReminder = useMutation({
    mutationFn: (id: string) => api.deleteReminder(id),
    onSettled: () => qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY }),
  });

  return {
    bootstrapQuery,
    isOffline,
    queuedCount,
    conflict,
    dismissConflict: () => {
      setConflict(null);
      qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
    },
    forceResolveConflict: async () => {
      if (!conflict) return;
      const c = conflict;
      setConflict(null);
      await api.updateTask(c.taskId, { ...c.attemptedPatch, force: true });
      qc.invalidateQueries({ queryKey: BOOTSTRAP_KEY });
    },
    undoToast,
    dismissUndo: () => setUndoToast(null),
    /** Offers Undo for a change made elsewhere (the assistant). */
    showUndo: (action: Omit<UndoAction, "id">) => setUndoToast({ id: crypto.randomUUID(), ...action }),
    triggerUndo,
    createTask: withHaptic(createTask, "light"),
    updateTask,
    bulkUpdateTasks,
    completeTask: withHaptic(completeTask, "medium"),
    reopenTask: withHaptic(reopenTask, "light"),
    deleteTask: withHaptic(deleteTask, "medium"),
    createProject,
    updateProject,
    deleteProject,
    createSection,
    renameSection,
    deleteSection,
    createSavedView,
    deleteSavedView,
    createCategory,
    updateCategory,
    deleteCategory,
    sortWithAI,
    createReminder,
    deleteReminder,
    addTaskPage,
    updateTaskPage,
    deleteTaskPage,
  };
}

/**
 * The same mutation, with a haptic played the moment it is called: while the
 * tap is still being handled, which iOS needs for its tick.
 */
function withHaptic<TData, TError, TVars, TCtx>(
  m: UseMutationResult<TData, TError, TVars, TCtx>,
  kind: Haptic
): UseMutationResult<TData, TError, TVars, TCtx> {
  return {
    ...m,
    mutate: ((...args: Parameters<typeof m.mutate>) => {
      haptic(kind);
      m.mutate(...args);
    }) as typeof m.mutate,
    mutateAsync: ((...args: Parameters<typeof m.mutateAsync>) => {
      haptic(kind);
      return m.mutateAsync(...args);
    }) as typeof m.mutateAsync,
  } as UseMutationResult<TData, TError, TVars, TCtx>;
}
