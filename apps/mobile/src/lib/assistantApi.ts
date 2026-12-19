import * as Crypto from "expo-crypto";
import { getLocalToday } from "@orbit/shared";
import { api } from "./api";
import { getAuthHeaders, resolveOrbitUrl } from "./auth";

export interface TaskUndoFields {
  scheduledDate?: string | null;
  deadline?: string | null;
  priority?: 1 | 2 | 3 | 4;
  status?: "open" | "waiting";
  projectId?: string | null;
  categoryId?: string | null;
}

export type AssistantAction =
  | {
      type:
        | "created"
        | "updated"
        | "completed"
        | "deleted"
        | "reopened"
        | "restored"
        | "reminder_set"
        | "reminder_removed"
        | "project_created"
        | "project_updated"
        | "project_deleted"
        | "category_updated"
        | "label_updated"
        | "view_updated";
      taskId?: string;
      title: string;
      scheduledDate?: string | null;
      parentTaskId?: string | null;
      reminderId?: string;
      previous?: TaskUndoFields;
      projectId?: string;
      archived?: boolean;
    }
  | {
      type: "bulk_updated";
      title: string;
      count: number;
      previous: Array<TaskUndoFields & { taskId: string }>;
    }
  | {
      type:
        | "report_created"
        | "report_updated"
        | "report_deleted"
        | "report_page_added"
        | "report_page_updated"
        | "report_page_deleted"
        | "report_comment_added"
        | "report_comment_updated"
        | "report_comment_deleted"
        | "report_project_changed"
        | "report_team_changed";
      reportId: string;
      number: number;
      pageId?: string | null;
      commentId?: string;
      title: string;
    }
  | {
      type: "team_created" | "team_updated" | "report_project_created" | "report_project_updated";
      id: string;
      title: string;
    };

export interface AssistantAttachment {
  url: string;
  name: string;
  contentType: string;
}

export interface AssistantResult {
  transcript: string;
  reply: string;
  actions: AssistantAction[];
}

export interface AssistantScreenContext {
  reportId?: string;
  reportProjectId?: string;
  activeTeam?: string;
}

function getDateContext() {
  return {
    today: getLocalToday(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

async function parseAssistantResponse(res: Response): Promise<AssistantResult> {
  const body = (await res.json().catch(() => ({}))) as Partial<AssistantResult> & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Assistant request failed (${res.status})`);
  return {
    transcript: body.transcript ?? "",
    reply: body.reply ?? "",
    actions: body.actions ?? [],
  };
}

export async function sendAssistantCommand(
  text: string,
  screenContext: AssistantScreenContext = {},
  attachments?: AssistantAttachment[],
  idempotencyKey = Crypto.randomUUID()
): Promise<AssistantResult> {
  const res = await fetch(resolveOrbitUrl("/api/v1/assistant/command"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Idempotency-Key": idempotencyKey,
      ...getAuthHeaders(),
    },
    body: JSON.stringify({
      text,
      ...getDateContext(),
      ...(screenContext.reportId ? { reportId: screenContext.reportId } : {}),
      ...(screenContext.reportProjectId ? { reportProjectId: screenContext.reportProjectId } : {}),
      ...(screenContext.activeTeam ? { activeTeam: screenContext.activeTeam } : {}),
      ...(attachments?.length ? { attachments } : {}),
    }),
  });
  return parseAssistantResponse(res);
}

export async function sendAssistantVoice(
  audioUri: string,
  screenContext: AssistantScreenContext = {},
  mimeType = "audio/m4a",
  idempotencyKey = Crypto.randomUUID()
): Promise<AssistantResult> {
  const form = new FormData();
  const ext = mimeType.includes("wav") ? "wav" : mimeType.includes("webm") ? "webm" : "m4a";
  form.append("audio", {
    uri: audioUri,
    name: `command.${ext}`,
    type: mimeType,
  } as unknown as Blob);
  const ctx = getDateContext();
  form.append("today", ctx.today);
  form.append("timezone", ctx.timezone);
  if (screenContext.reportId) form.append("reportId", screenContext.reportId);
  if (screenContext.reportProjectId) form.append("reportProjectId", screenContext.reportProjectId);
  if (screenContext.activeTeam) form.append("activeTeam", screenContext.activeTeam);

  const res = await fetch(resolveOrbitUrl("/api/v1/assistant/voice"), {
    method: "POST",
    headers: {
      "X-Idempotency-Key": `voice:${idempotencyKey}`,
      ...getAuthHeaders(),
    },
    body: form,
  });
  return parseAssistantResponse(res);
}

export function canUndoActions(actions: AssistantAction[]): boolean {
  return actions.some(
    (a) =>
      a.type === "created" ||
      a.type === "completed" ||
      a.type === "deleted" ||
      a.type === "reopened" ||
      (a.type === "updated" && Boolean(a.previous)) ||
      (a.type === "bulk_updated" && a.previous.length > 0) ||
      (a.type === "reminder_set" && Boolean(a.reminderId))
  );
}

export async function undoAssistantActions(actions: AssistantAction[]): Promise<void> {
  for (const action of [...actions].reverse()) {
    if (action.type === "created" && action.taskId) {
      await api.deleteTask(action.taskId).catch(() => {});
    } else if (action.type === "completed" && action.taskId) {
      await api.reopenTask(action.taskId).catch(() => {});
    } else if (action.type === "deleted" && action.taskId) {
      await api.restoreTask(action.taskId).catch(() => {});
    } else if (action.type === "reopened" && action.taskId) {
      await api.completeTask(action.taskId).catch(() => {});
    } else if (action.type === "updated" && action.taskId && action.previous) {
      await api.updateTask(action.taskId, action.previous).catch(() => {});
    } else if (action.type === "bulk_updated") {
      for (const prev of action.previous) {
        const { taskId, ...patch } = prev;
        await api.updateTask(taskId, patch).catch(() => {});
      }
    } else if (action.type === "reminder_set" && action.reminderId) {
      await api.deleteReminder(action.reminderId).catch(() => {});
    }
  }
}

export const isReportAction = (
  a: AssistantAction
): a is Extract<AssistantAction, { reportId: string }> =>
  a.type.startsWith("report_") && "reportId" in a;
