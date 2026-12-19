import * as Crypto from "expo-crypto";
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
import {
  SESSION_RENEW_HEADER,
  applyRenewedSessionToken,
  clearStoredSession,
  getAuthHeaders,
  getAuthSnapshot,
  resolveOrbitUrl,
} from "./auth";
import { enqueueOfflineMutation } from "./offlineQueue";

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
  init?: RequestInit & { queueOffline?: boolean; anyAccount?: boolean; idempotencyKey?: string }
): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase() as "GET" | "POST" | "PATCH" | "DELETE";
  const idempotencyKey =
    init?.idempotencyKey ?? (method !== "GET" ? Crypto.randomUUID() : undefined);

  const { queueOffline, anyAccount, idempotencyKey: _ik, headers, ...rest } = init ?? {};

  try {
    const res = await fetch(resolveOrbitUrl(path), {
      ...rest,
      headers: {
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "X-Idempotency-Key": idempotencyKey } : {}),
        ...getAuthHeaders(anyAccount ? null : undefined),
        ...((headers as Record<string, string> | undefined) ?? {}),
      },
    });

    const renewed = res.headers.get(SESSION_RENEW_HEADER);
    if (renewed) {
      await applyRenewedSessionToken(renewed);
    }

    if (res.status === 401) {
      await clearStoredSession();
      throw new UnauthorizedError();
    }

    if (res.status === 409) {
      const body = (await res.json().catch(() => ({ error: "Conflict" }))) as { error?: string };
      throw new ConflictError("", {}, body.error);
    }

    if (!res.ok) {
      const body = (await res.json().catch(() => ({ error: res.statusText }))) as { error?: string };
      throw new Error(body.error ?? `Request failed (${res.status})`);
    }

    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  } catch (err) {
    const isNetworkError = err instanceof TypeError;
    if (isNetworkError && queueOffline && method !== "GET" && idempotencyKey) {
      await enqueueOfflineMutation({
        idempotencyKey,
        path,
        method,
        body: typeof rest.body === "string" ? rest.body : undefined,
        createdAt: new Date().toISOString(),
        account: getAuthSnapshot().activeEmail ?? undefined,
      });
      return { queued: true } as unknown as T;
    }
    throw err;
  }
}

export const api = {
  getBootstrap: () => request<BootstrapPayload>("/api/v1/bootstrap"),

  listTasks: (params: Record<string, string>) => {
    const qs = new URLSearchParams(params).toString();
    return request<{ tasks: Task[] }>(`/api/v1/tasks?${qs}`);
  },

  searchTasks: (q: string) => request<{ tasks: Task[] }>(`/api/v1/search?q=${encodeURIComponent(q)}`),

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
      if (err instanceof ConflictError) throw new ConflictError(id, input, err.message);
      throw err;
    }
  },

  getTask: (id: string) => request<{ task: TaskDetail }>(`/api/v1/tasks/${id}`),

  addTaskPage: (taskId: string, input: CreateTaskPageInput) =>
    request<{ page: TaskPage }>(`/api/v1/tasks/${taskId}/pages`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateTaskPage: (taskId: string, pageId: string, input: UpdateTaskPageInput) =>
    request<{ page: TaskPage } | { queued: true }>(`/api/v1/tasks/${taskId}/pages/${pageId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
      queueOffline: true,
    }),

  deleteTaskPage: (taskId: string, pageId: string) =>
    request<void>(`/api/v1/tasks/${taskId}/pages/${pageId}`, {
      method: "DELETE",
      queueOffline: true,
    }),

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

  suggestCategories: () =>
    request<{ categories: Category[]; sorted: number }>("/api/v1/categories/suggest", {
      method: "POST",
    }),

  sortCategories: () =>
    request<{ sorted: number }>("/api/v1/categories/sort", { method: "POST" }),

  createSavedView: (input: { name: string; color?: string; filterAst: FilterGroup; pinned?: boolean }) =>
    request<{ view: SavedView }>("/api/v1/views", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  deleteSavedView: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/views/${id}`, { method: "DELETE" }),

  listApiTokens: () => request<{ tokens: ApiToken[] }>("/api/v1/tokens"),

  createApiToken: (name: string, scopes?: string) =>
    request<{ token: ApiToken; plaintext: string }>("/api/v1/tokens", {
      method: "POST",
      body: JSON.stringify(scopes ? { name, scopes } : { name }),
    }),

  revokeApiToken: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/tokens/${id}`, { method: "DELETE" }),

  listActivity: () => request<{ entries: ActivityLogEntry[] }>("/api/v1/activity"),

  createReminder: (taskId: string, remindAt: string) =>
    request<{ reminder: Reminder }>("/api/v1/reminders", {
      method: "POST",
      body: JSON.stringify({ taskId, remindAt }),
    }),

  deleteReminder: (id: string) =>
    request<{ ok: boolean }>(`/api/v1/reminders/${id}`, { method: "DELETE" }),

  uploadAttachment: async (uri: string, name: string, mimeType: string) => {
    const form = new FormData();
    form.append("file", { uri, name, type: mimeType } as unknown as Blob);
    const res = await fetch(resolveOrbitUrl("/api/v1/attachments"), {
      method: "POST",
      headers: getAuthHeaders(),
      body: form,
    });
    const body = (await res.json().catch(() => ({}))) as {
      url?: string;
      name?: string;
      size?: number;
      contentType?: string;
      error?: string;
    };
    if (!res.ok || !body.url) throw new Error(body.error ?? `Upload failed (${res.status})`);
    return {
      url: body.url,
      name: body.name ?? name,
      contentType: body.contentType ?? mimeType,
    };
  },
};
