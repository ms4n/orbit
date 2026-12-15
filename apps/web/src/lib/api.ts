import type {
  ActivityLogEntry,
  ApiToken,
  BootstrapPayload,
  BulkUpdateTasksInput,
  Category,
  CreateProjectInput,
  CreateSectionInput,
  CreateTaskInput,
  CreateTaskPageInput,
  FilterGroup,
  ImportPayloadInput,
  Label,
  Project,
  Reminder,
  SavedView,
  Section,
  Task,
  TaskDetail,
  TaskPage,
  UpdateProjectInput,
  UpdateTaskInput,
  UpdateTaskPageInput,
} from "@orbit/shared";
import type { AccountProfile } from "@orbit/shared";
import { enqueueOfflineMutation } from "./offline-queue";
import { accountHeaders, checkAccountResponse, getActiveAccount } from "./account";

export interface SessionInfo {
  user: AccountProfile;
  accounts: AccountProfile[];
}

export class UnauthorizedError extends Error {
  constructor() {
    super("Unauthorized");
  }
}

export class ConflictError extends Error {
  constructor(
    public taskId: string,
    public attemptedPatch: UpdateTaskInput,
    message = "Version conflict: task was modified on another device"
  ) {
    super(message);
  }
}

export async function request<T>(
  path: string,
  init?: RequestInit & { queueOffline?: boolean; anyAccount?: boolean }
): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase() as "GET" | "POST" | "PATCH" | "DELETE";
  const idempotencyKey =
    method !== "GET" ? crypto.randomUUID() : undefined;

  if (!navigator.onLine && init?.queueOffline && method !== "GET" && idempotencyKey) {
    await enqueueOfflineMutation({
      idempotencyKey,
      path,
      method,
      body: typeof init.body === "string" ? init.body : undefined,
      createdAt: new Date().toISOString(),
      account: getActiveAccount() ?? undefined,
    });
    return { queued: true } as unknown as T;
  }

  const { queueOffline: _q, anyAccount, headers, ...rest } = init ?? {};
  const res = await fetch(path, {
    credentials: "include",
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "X-Idempotency-Key": idempotencyKey } : {}),
      // Requests act as the account on screen; the server refuses them if the session moved on.
      ...(anyAccount ? {} : accountHeaders()),
      ...((headers as Record<string, string> | undefined) ?? {}),
    },
  });

  if (res.status === 401) throw new UnauthorizedError();
  checkAccountResponse(res);
  if (res.status === 409) {
    const body = await res.json().catch(() => ({ error: "Conflict" }));
    throw new ConflictError("", {}, (body as { error?: string }).error);
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error((body as { error?: string }).error ?? `Request failed (${res.status})`);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  /** `as`: fetch for that account before this tab switches to it (default: the one on screen). */
  getBootstrap: (as?: string) =>
    request<BootstrapPayload>("/api/v1/bootstrap", as ? { headers: accountHeaders(as) } : undefined),

  listTasks: (params: Record<string, string>) => {
    const qs = new URLSearchParams(params).toString();
    return request<{ tasks: Task[] }>(`/api/v1/tasks?${qs}`);
  },

  searchTasks: (q: string) =>
    request<{ tasks: Task[] }>(`/api/v1/search?q=${encodeURIComponent(q)}`),

  createTask: (input: CreateTaskInput) =>
    request<{ task: Task }>("/api/v1/tasks", {
      method: "POST",
      body: JSON.stringify(input),
      queueOffline: true,
    }),

  updateTask: async (id: string, input: UpdateTaskInput) => {
    try {
      return await request<{ task: Task }>(`/api/v1/tasks/${id}`, {
        method: "PATCH",
        body: JSON.stringify(input),
        queueOffline: true,
      });
    } catch (err) {
      if (err instanceof ConflictError) {
        throw new ConflictError(id, input, err.message);
      }
      throw err;
    }
  },

  /** One task with its tabs in full; lists carry tab titles only. */
  getTask: (id: string) => request<{ task: TaskDetail }>(`/api/v1/tasks/${id}`),

  /** Extra Markdown tabs after a task's notes. A change touches the task's updatedAt, not its version. */
  addTaskPage: (taskId: string, input: CreateTaskPageInput) =>
    request<{ page: TaskPage }>(`/api/v1/tasks/${taskId}/pages`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  /** Offline, an edit waits in the queue like the notes do. */
  updateTaskPage: (taskId: string, pageId: string, input: UpdateTaskPageInput) =>
    request<{ page: TaskPage } | { queued: true }>(`/api/v1/tasks/${taskId}/pages/${pageId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
      queueOffline: true,
    }),

  deleteTaskPage: (taskId: string, pageId: string) =>
    request<void>(`/api/v1/tasks/${taskId}/pages/${pageId}`, { method: "DELETE", queueOffline: true }),

  bulkUpdateTasks: (input: BulkUpdateTasksInput) =>
    request<{ ok: boolean; count: number }>("/api/v1/tasks/bulk", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  completeTask: (id: string, today?: string) =>
    request<{ task: Task; nextOccurrence: Task | null }>(
      `/api/v1/tasks/${id}/complete${today ? `?today=${today}` : ""}`,
      { method: "POST", queueOffline: true }
    ),

  reopenTask: (id: string) =>
    request<{ task: Task }>(`/api/v1/tasks/${id}/reopen`, { method: "POST" }),

  restoreTask: (id: string) =>
    request<{ task: Task }>(`/api/v1/tasks/${id}/restore`, { method: "POST" }),

  deleteTask: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/tasks/${id}`, { method: "DELETE", queueOffline: true }),

  permanentlyDeleteTask: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/tasks/${id}/permanent`, { method: "DELETE" }),

  createProject: (input: CreateProjectInput) =>
    request<{ project: Project }>("/api/v1/projects", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateProject: (id: string, input: UpdateProjectInput) =>
    request<{ project: Project }>(`/api/v1/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/projects/${id}`, { method: "DELETE" }),

  createSection: (input: CreateSectionInput) =>
    request<{ section: Section }>("/api/v1/sections", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateSection: (id: string, name: string) =>
    request<{ section: Section }>(`/api/v1/sections/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),

  deleteSection: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/sections/${id}`, { method: "DELETE" }),

  createLabel: (name: string, color?: string) =>
    request<{ label: Label }>("/api/v1/labels", {
      method: "POST",
      body: JSON.stringify({ name, color }),
    }),

  createCategory: (name: string, color?: string) =>
    request<{ category: Category }>("/api/v1/categories", {
      method: "POST",
      body: JSON.stringify({ name, color }),
    }),

  updateCategory: (id: string, patch: { name?: string; color?: string; sortOrder?: string }) =>
    request<{ category: Category }>(`/api/v1/categories/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  deleteCategory: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/categories/${id}`, { method: "DELETE" }),

  /** AI proposes categories from the open tasks (when there are none) and sorts every task. */
  suggestCategories: () =>
    request<{ categories: Category[]; sorted: number }>("/api/v1/categories/suggest", { method: "POST" }),

  /** AI sorts every open task without a category into the existing ones. */
  sortCategories: () => request<{ sorted: number }>("/api/v1/categories/sort", { method: "POST" }),

  createSavedView: (input: { name: string; color?: string; filterAst: FilterGroup; pinned?: boolean }) =>
    request<{ view: SavedView }>("/api/v1/views", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  deleteSavedView: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/views/${id}`, { method: "DELETE" }),

  listApiTokens: () => request<{ tokens: ApiToken[] }>("/api/v1/tokens"),

  /** `scopes`: space-separated; the server's default covers tasks and projects. */
  createApiToken: (name: string, scopes?: string) =>
    request<{ token: ApiToken; plaintext: string }>("/api/v1/tokens", {
      method: "POST",
      body: JSON.stringify(scopes ? { name, scopes } : { name }),
    }),

  revokeApiToken: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/tokens/${id}`, { method: "DELETE" }),

  listActivity: () => request<{ entries: ActivityLogEntry[] }>("/api/v1/activity"),

  importWorkspace: (payload: ImportPayloadInput) =>
    request<Record<string, unknown>>("/api/v1/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  createReminder: (taskId: string, remindAt: string) =>
    request<{ reminder: Reminder }>("/api/v1/reminders", {
      method: "POST",
      body: JSON.stringify({ taskId, remindAt }),
    }),

  deleteReminder: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/reminders/${id}`, { method: "DELETE" }),

  subscribePush: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    request<{ ok: boolean }>("/api/v1/push/subscribe", {
      method: "POST",
      body: JSON.stringify(sub),
    }),

  /** The active account and every account signed in on this browser. */
  me: () => request<SessionInfo>("/auth/me", { anyAccount: true }),

  switchAccount: (email: string) =>
    request<{ ok: boolean } & SessionInfo>("/auth/switch", {
      method: "POST",
      body: JSON.stringify({ email }),
      anyAccount: true,
    }),

  /** Signs out of the active account (or all). Returns the account now active, if any. */
  logout: (all = false) =>
    request<{ ok: boolean; user: AccountProfile | null; accounts: AccountProfile[] }>("/auth/logout", {
      method: "POST",
      body: JSON.stringify({ all }),
      anyAccount: true,
    }),
};
