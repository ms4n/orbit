import { getLocalToday } from "@orbit/shared";
import { accountHeaders, checkAccountResponse } from "../../lib/account";

/** Task fields as they were before an assistant change (for undo). */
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
      /** One change applied to many tasks at once. */
      type: "bulk_updated";
      title: string;
      count: number;
      previous: Array<TaskUndoFields & { taskId: string }>;
    }
  | {
      /** A work item, bug report, feature request, report project or team change; pageId for a tab or comment target. */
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
      /** A team workspace or a report project changed (Orbit 2.0): the board refreshes at once. */
      type: "team_created" | "team_updated" | "report_project_created" | "report_project_updated";
      id: string;
      title: string;
    };

export interface AssistantAttachment {
  url: string;
  name: string;
  contentType: string;
}

/** True for the actions that changed a report itself (with a reportId) rather than a task. */
export const isReportAction = (a: AssistantAction): a is Extract<AssistantAction, { reportId: string }> =>
  a.type.startsWith("report_") && "reportId" in a;

/**
 * True for every action the reports board shows: reports, their tabs and
 * comments, teams and report projects. Any of these refreshes the board.
 */
export const isWorkspaceAction = (a: AssistantAction): boolean =>
  a.type.startsWith("report_") || a.type.startsWith("team_");

export interface AssistantResult {
  transcript: string;
  reply: string;
  actions: AssistantAction[];
}

const context = () => ({
  today: getLocalToday(),
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
});

async function parse(res: Response): Promise<AssistantResult> {
  checkAccountResponse(res);
  const body = (await res.json().catch(() => ({}))) as Partial<AssistantResult> & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return { transcript: body.transcript ?? "", reply: body.reply ?? "", actions: body.actions ?? [] };
}

/**
 * Typed command, or a spoken one already transcribed live. The AI key lives on
 * the server; the browser never sees it. `key` (e.g. `live:<clip id>`) makes a
 * retry of the same recording return the first result instead of acting twice.
 */
export async function sendCommand(
  text: string,
  signal?: AbortSignal,
  key?: string,
  /** Account to run it as (a saved clip's own); defaults to the one on screen. */
  account?: string,
  /** The report open on screen, when it's attached to the command. */
  reportId?: string,
  /** Optional uploaded images pasted/picked into the assistant box. */
  attachments?: AssistantAttachment[],
  /** The report project workspace open on screen, if any. */
  reportProjectId?: string,
  /** The team workspace on screen (id or slug), so "add a work item" lands there. */
  activeTeam?: string
): Promise<AssistantResult> {
  const res = await fetch("/api/v1/assistant/command", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { "X-Idempotency-Key": key } : {}),
      ...accountHeaders(account),
    },
    body: JSON.stringify({
      text,
      ...context(),
      ...(reportId ? { reportId } : {}),
      ...(reportProjectId ? { reportProjectId } : {}),
      ...(activeTeam ? { activeTeam } : {}),
      ...(attachments?.length ? { attachments } : {}),
    }),
    signal,
  });
  return parse(res);
}

/**
 * Spoken command: the server transcribes it, then runs it like a typed one.
 * `key` stays the same across retries of one recording, so if an earlier try
 * reached the server the retry gets that result instead of acting twice.
 */
export async function sendVoice(
  audio: Blob,
  signal?: AbortSignal,
  key?: string,
  account?: string,
  reportId?: string,
  reportProjectId?: string,
  /** The team workspace on screen (id or slug). */
  activeTeam?: string
): Promise<AssistantResult> {
  const form = new FormData();
  form.append("audio", audio, "command");
  const ctx = context();
  form.append("today", ctx.today);
  form.append("timezone", ctx.timezone);
  if (reportId) form.append("reportId", reportId);
  if (reportProjectId) form.append("reportProjectId", reportProjectId);
  if (activeTeam) form.append("activeTeam", activeTeam);
  const res = await fetch("/api/v1/assistant/voice", {
    method: "POST",
    credentials: "include",
    headers: { ...(key ? { "X-Idempotency-Key": `voice:${key}` } : {}), ...accountHeaders(account) },
    body: form,
    signal,
  });
  return parse(res);
}
