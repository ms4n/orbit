import type {
  ComposeReportInput,
  ComposeReportResult,
  CreateReportCommentInput,
  CreateReportInput,
  CreateReportProjectInput,
  CreateReportTeamInput,
  Report,
  ReportComment,
  ReportPage,
  ReportProject,
  ReportSettings,
  ReportTeam,
  ReportsPayload,
  SimilarReportMatch,
  TranscribeReportResult,
  UpdateReportInput,
  UpdateReportPageInput,
  UpdateReportProjectInput,
  UpdateReportSettingsInput,
  UpdateReportTeamInput,
} from "@orbit/shared";
import { request } from "./api";
import { getAuthHeaders, getAuthSnapshot, resolveOrbitUrl } from "./auth";

export const reportsApi = {
  list: () => request<ReportsPayload>("/api/v1/reports"),

  get: (ref: string) => request<{ report: Report }>(`/api/v1/reports/${encodeURIComponent(ref)}`),

  create: (input: Partial<CreateReportInput> & Pick<CreateReportInput, "type" | "title">) =>
    request<{ report: Report }>("/api/v1/reports", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  update: (id: string, input: UpdateReportInput) =>
    request<{ report: Report }>(`/api/v1/reports/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  remove: (id: string) => request<void>(`/api/v1/reports/${id}`, { method: "DELETE" }),

  similar: (q: string, limit = 8, signal?: AbortSignal) =>
    request<{ matches: SimilarReportMatch[] }>(
      `/api/v1/reports/similar?q=${encodeURIComponent(q.slice(0, 500))}&limit=${limit}`,
      { signal }
    ),

  addPage: (reportId: string, input: { title: string; body?: string }) =>
    request<{ page: ReportPage }>(`/api/v1/reports/${reportId}/pages`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updatePage: (reportId: string, pageId: string, input: UpdateReportPageInput) =>
    request<{ page: ReportPage }>(`/api/v1/reports/${reportId}/pages/${pageId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  deletePage: (reportId: string, pageId: string) =>
    request<void>(`/api/v1/reports/${reportId}/pages/${pageId}`, { method: "DELETE" }),

  listComments: (reportId: string, pageId?: string) =>
    request<{ comments: ReportComment[] }>(
      `/api/v1/reports/${reportId}/comments${pageId ? `?pageId=${encodeURIComponent(pageId)}` : ""}`
    ),

  addComment: (reportId: string, input: CreateReportCommentInput) =>
    request<{ comment: ReportComment }>(`/api/v1/reports/${reportId}/comments`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateComment: (reportId: string, commentId: string, body: string) =>
    request<{ comment: ReportComment }>(`/api/v1/reports/${reportId}/comments/${commentId}`, {
      method: "PATCH",
      body: JSON.stringify({ body }),
    }),

  deleteComment: (reportId: string, commentId: string) =>
    request<void>(`/api/v1/reports/${reportId}/comments/${commentId}`, { method: "DELETE" }),

  createProject: (input: Partial<CreateReportProjectInput> & Pick<CreateReportProjectInput, "name">) =>
    request<{ project: ReportProject }>("/api/v1/reports/projects", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateProject: (id: string, input: UpdateReportProjectInput) =>
    request<{ project: ReportProject }>(`/api/v1/reports/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  deleteProject: (id: string) =>
    request<void>(`/api/v1/reports/projects/${id}`, { method: "DELETE" }),

  createTeam: (input: CreateReportTeamInput) =>
    request<{ team: ReportTeam }>("/api/v1/reports/teams", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateTeam: (id: string, input: UpdateReportTeamInput) =>
    request<{ team: ReportTeam }>(`/api/v1/reports/teams/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  deleteTeam: (id: string) => request<void>(`/api/v1/reports/teams/${id}`, { method: "DELETE" }),

  getSettings: () => request<ReportSettings>("/api/v1/reports/settings"),

  updateSettings: (input: UpdateReportSettingsInput) =>
    request<ReportSettings>("/api/v1/reports/settings", {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  uploadFile: async (uri: string, name: string, mimeType: string) => {
    const form = new FormData();
    form.append("file", { uri, name, type: mimeType } as unknown as Blob);
    const res = await fetch(resolveOrbitUrl("/api/v1/reports/files"), {
      method: "POST",
      headers: getAuthHeaders(),
      body: form,
    });
    const body = (await res.json().catch(() => ({}))) as {
      url?: string;
      name?: string;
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

  compose: (input: ComposeReportInput, signal?: AbortSignal) =>
    request<ComposeReportResult>("/api/v1/reports/compose", {
      method: "POST",
      body: JSON.stringify(input),
      signal,
    }),

  transcribe: async (audioUri: string, mimeType = "audio/m4a"): Promise<string> => {
    const form = new FormData();
    const ext = mimeType.includes("wav") ? "wav" : mimeType.includes("webm") ? "webm" : "m4a";
    form.append("audio", {
      uri: audioUri,
      name: `report.${ext}`,
      type: mimeType,
    } as unknown as Blob);
    const res = await fetch(resolveOrbitUrl("/api/v1/reports/transcribe"), {
      method: "POST",
      headers: getAuthHeaders(),
      body: form,
    });
    const body = (await res.json().catch(() => ({}))) as Partial<TranscribeReportResult> & { error?: string };
    if (!res.ok) throw new Error(body.error ?? `Transcription failed (${res.status})`);
    return body.text ?? "";
  },

  publicReportUrl: (number: number) => `${getAuthSnapshot().serverUrl}/r/${number}`,
};
