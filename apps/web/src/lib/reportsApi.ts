import type {
  ComposeReportInput,
  ComposeReportResult,
  CreateReportInput,
  PublicReport,
  Report,
  ReportProject,
  ReportSettings,
  ReportTeam,
  ReportsPayload,
  ReportPage,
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

  addPage: (reportId: string, input: { title: string; body?: string }) =>
    request<{ page: ReportPage }>(`/api/v1/reports/${reportId}/pages`, { method: "POST", body: JSON.stringify(input) }),
  updatePage: (reportId: string, pageId: string, input: UpdateReportPageInput) =>
    request<{ page: ReportPage }>(`/api/v1/reports/${reportId}/pages/${pageId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deletePage: (reportId: string, pageId: string) =>
    request<void>(`/api/v1/reports/${reportId}/pages/${pageId}`, { method: "DELETE" }),

  createProject: (input: { name: string; color?: string; isPublic?: boolean }) =>
    request<{ project: ReportProject }>("/api/v1/reports/projects", { method: "POST", body: JSON.stringify(input) }),
  updateProject: (id: string, input: UpdateReportProjectInput) =>
    request<{ project: ReportProject }>(`/api/v1/reports/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deleteProject: (id: string) => request<void>(`/api/v1/reports/projects/${id}`, { method: "DELETE" }),

  /** Teams: the owner account only (others get 403). */
  createTeam: (input: { name: string; color?: string; members?: string[] }) =>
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

/** The public notice board (no sign-in). */
export async function fetchPublicReports(): Promise<{ reports: PublicReport[]; projects: { name: string; color: string }[] }> {
  const res = await fetch("/api/public/reports", { cache: "no-store" });
  if (!res.ok) throw new Error(`Couldn't load the board (${res.status})`);
  return res.json();
}

/** The shareable public page of one report. */
export function publicReportUrl(number: number): string {
  return `${window.location.origin}/r/${number}`;
}
