import type {
  ComposeReportInput,
  ComposeReportResult,
  CreateReportCommentInput,
  CreateReportProjectInput,
  CreateReportTeamInput,
  PublicBoardPayload,
  CreateReportInput,
  PublicReportComment,
  Report,
  ReportComment,
  ReportProject,
  ReportSettings,
  ReportTeam,
  ReportsPayload,
  ReportPage,
  SimilarReportMatch,
  UpdateReportInput,
  UpdateReportPageInput,
  UpdateReportProjectInput,
  UpdateReportSettingsInput,
  UpdateReportTeamInput,
  TranscribeReportResult,
} from "@orbit/shared";
import { request } from "./api";
import { accountHeaders, checkAccountResponse } from "./account";

/** Bug reports and feature requests: one board shared by every Orbit user. */
export const reportsApi = {
  list: () => request<ReportsPayload>("/api/v1/reports"),
  create: (input: Partial<CreateReportInput> & Pick<CreateReportInput, "type" | "title">) =>
    request<{ report: Report }>("/api/v1/reports", { method: "POST", body: JSON.stringify(input) }),
  update: (id: string, input: UpdateReportInput) =>
    request<{ report: Report }>(`/api/v1/reports/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  remove: (id: string) => request<void>(`/api/v1/reports/${id}`, { method: "DELETE" }),

  /** Semantic search (OpenAI embeddings on the server): reports close in meaning to `q`. Rate limited per person. */
  similar: (q: string, limit = 6, signal?: AbortSignal) =>
    request<{ matches: SimilarReportMatch[] }>(
      `/api/v1/reports/similar?q=${encodeURIComponent(q.slice(0, 500))}&limit=${limit}`,
      { signal }
    ),

  addPage: (reportId: string, input: { title: string; body?: string }) =>
    request<{ page: ReportPage }>(`/api/v1/reports/${reportId}/pages`, { method: "POST", body: JSON.stringify(input) }),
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

  /** teamId: the owning team (id, slug or name); null or left out makes a shared project. */
  createProject: (input: Partial<CreateReportProjectInput> & Pick<CreateReportProjectInput, "name">) =>
    request<{ project: ReportProject }>("/api/v1/reports/projects", { method: "POST", body: JSON.stringify(input) }),
  updateProject: (id: string, input: UpdateReportProjectInput) =>
    request<{ project: ReportProject }>(`/api/v1/reports/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deleteProject: (id: string) => request<void>(`/api/v1/reports/projects/${id}`, { method: "DELETE" }),

  /** Teams: super admins only (others get 403). The server makes a slug from the name when none is sent. */
  createTeam: (input: CreateReportTeamInput) =>
    request<{ team: ReportTeam }>("/api/v1/reports/teams", { method: "POST", body: JSON.stringify(input) }),
  updateTeam: (id: string, input: UpdateReportTeamInput) =>
    request<{ team: ReportTeam }>(`/api/v1/reports/teams/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteTeam: (id: string) => request<void>(`/api/v1/reports/teams/${id}`, { method: "DELETE" }),

  getSettings: () => request<ReportSettings>("/api/v1/reports/settings"),
  updateSettings: (input: UpdateReportSettingsInput) =>
    request<ReportSettings>("/api/v1/reports/settings", { method: "PATCH", body: JSON.stringify(input) }),

  /** Uploads a screenshot for a report body. */
  uploadFile: async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/v1/reports/files", { method: "POST", body: form, credentials: "include" });
    const body = (await res.json().catch(() => ({}))) as { url?: string; name?: string; contentType?: string; error?: string };
    if (!res.ok || !body.url) throw new Error(body.error ?? `Upload failed (${res.status})`);
    return { url: body.url, name: body.name ?? file.name, contentType: body.contentType ?? file.type };
  },

  /** Tidies typed or spoken text into a report or tab. Saves nothing. */
  compose: (input: ComposeReportInput, signal?: AbortSignal) =>
    request<ComposeReportResult>("/api/v1/reports/compose", { method: "POST", body: JSON.stringify(input), signal }),

  /** Speech to text for a report's description. */
  transcribe: async (audio: Blob, signal?: AbortSignal): Promise<string> => {
    const form = new FormData();
    form.append("audio", audio, "report");
    const res = await fetch("/api/v1/reports/transcribe", {
      method: "POST",
      credentials: "include",
      headers: accountHeaders(),
      body: form,
      signal,
    });
    checkAccountResponse(res);
    const body = (await res.json().catch(() => ({}))) as Partial<TranscribeReportResult> & { error?: string };
    if (!res.ok) throw new Error(body.error ?? `Transcription failed (${res.status})`);
    return body.text ?? "";
  },
};

/** The public notice board (no sign-in); `team` (a slug) narrows it to one public team. */
export async function fetchPublicReports(team?: string | null): Promise<PublicBoardPayload> {
  const res = await fetch(`/api/public/reports${team ? `?team=${encodeURIComponent(team)}` : ""}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Couldn't load the board (${res.status})`);
  return res.json();
}

/** Open per-tab comments on a public report (no sign-in). */
export async function fetchPublicComments(number: number, pageId?: string): Promise<PublicReportComment[]> {
  const qs = pageId ? `?pageId=${encodeURIComponent(pageId)}` : "";
  const res = await fetch(`/api/public/reports/${number}/comments${qs}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Couldn't load comments (${res.status})`);
  const data = (await res.json()) as { comments?: PublicReportComment[] };
  return data.comments ?? [];
}

/** Friction-free open comment post on a public report (no sign-in or name required). */
export async function addPublicComment(number: number, input: CreateReportCommentInput): Promise<PublicReportComment> {
  const res = await fetch(`/api/public/reports/${number}/comments`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => ({}))) as { comment?: PublicReportComment; error?: string };
  if (!res.ok || !data.comment) throw new Error(data.error ?? `Couldn't post comment (${res.status})`);
  return data.comment;
}

/** File upload for pasting/attaching files into a public comment (any file type up to 10 MB). */
export async function uploadPublicReportFile(
  number: number,
  file: File
): Promise<{ url: string; name: string; contentType: string; markdown: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/public/reports/${number}/files`, { method: "POST", body: form });
  const body = (await res.json().catch(() => ({}))) as {
    url?: string;
    name?: string;
    contentType?: string;
    markdown?: string;
    error?: string;
  };
  if (!res.ok || !body.url) throw new Error(body.error ?? `Upload failed (${res.status})`);
  const name = body.name ?? file.name;
  const contentType = body.contentType ?? (file.type || "application/octet-stream");
  return {
    url: body.url,
    name,
    contentType,
    markdown: body.markdown ?? (contentType.startsWith("image/") ? `![${name}](${body.url})` : `[📎 ${name}](${body.url})`),
  };
}

/** The shareable public page of one report. */
export function publicReportUrl(number: number): string {
  return `${window.location.origin}/r/${number}`;
}
