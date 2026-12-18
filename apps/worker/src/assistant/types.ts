/**
 * Provider-neutral contracts for the Orbit assistant.
 *
 * The agent, tools and routes only ever talk to these interfaces, so switching
 * AI vendors means adding one adapter in ./providers and pointing AI_PROVIDER at it.
 */

export interface JsonSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

/** A tool the model may call. `parameters` is plain JSON Schema, accepted by every vendor. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface ToolResult {
  ok: boolean;
  /** Sent back to the model as the tool output. */
  output: unknown;
}

export type ToolExecutor = (call: ToolCall) => Promise<ToolResult>;

export interface AssistantImageInput {
  mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  dataBase64: string;
}

export interface ToolLoopInput {
  system: string;
  userText: string;
  /** Optional images pasted/attached by the user for multimodal vision. */
  images?: AssistantImageInput[];
  tools: ToolSpec[];
  execute: ToolExecutor;
  /** Upper bound on model round-trips, to stop runaway loops. */
  maxSteps: number;
}

/** Text + tool-calling model. Each adapter runs the loop in its own native message format. */
export interface ChatProvider {
  readonly id: string;
  readonly model: string;
  runToolLoop(input: ToolLoopInput): Promise<{ reply: string }>;
  /**
   * One plain completion, no tools. With `jsonSchema` the adapter asks for
   * structured output when its API supports it; callers still parse defensively.
   */
  complete?(input: CompleteInput): Promise<string>;
}

export interface CompleteInput {
  system: string;
  userText: string;
  /** Name and JSON Schema of the object the answer must be. */
  jsonSchema?: { name: string; schema: JsonSchema };
  signal?: AbortSignal;
}

/** Speech-to-text for a finished recording. */
export interface SpeechProvider {
  readonly id: string;
  readonly model: string;
  transcribe(audio: Blob, options?: { prompt?: string; keywords?: string[]; signal?: AbortSignal }): Promise<string>;
}

/** Errors safe to show the user. Never include secrets in `message`. */
export class AssistantError extends Error {
  constructor(
    message: string,
    public status: 400 | 403 | 413 | 422 | 500 | 502 | 503 | 504 = 502
  ) {
    super(message);
  }
}

/** Task fields the app can put back with one PATCH (or one bulk update). */
export interface TaskUndoFields {
  scheduledDate?: string | null;
  deadline?: string | null;
  priority?: 1 | 2 | 3 | 4;
  status?: "open" | "waiting";
  projectId?: string | null;
  categoryId?: string | null;
}

/** What the assistant did, for the UI to show and refresh from. */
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
      /** A subtask's parent. */
      parentTaskId?: string | null;
      /** reminder_set: the new reminder, so the app can undo it. */
      reminderId?: string;
      /** updated: the fields it changed, as they were before (for undo). */
      previous?: TaskUndoFields;
      /** project_updated: which project, and whether it was archived (for undo). */
      projectId?: string;
      archived?: boolean;
    }
  | {
      /** One change applied to many tasks at once (bulk_update_tasks). */
      type: "bulk_updated";
      title: string;
      count: number;
      /** Each task's changed fields as they were before, for undo. */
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
      /** Multi-team workspace mutations (teams & report projects) so the UI refreshes immediately. */
      type: "team_created" | "team_updated" | "report_project_created" | "report_project_updated";
      id: string;
      title: string;
    };
