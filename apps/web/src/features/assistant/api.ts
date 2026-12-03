import { getLocalToday } from "@orbit/shared";

export interface AssistantAction {
  type: "created" | "updated" | "completed" | "deleted" | "project_created";
  taskId?: string;
  title: string;
  scheduledDate?: string | null;
}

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
  const body = (await res.json().catch(() => ({}))) as Partial<AssistantResult> & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return { transcript: body.transcript ?? "", reply: body.reply ?? "", actions: body.actions ?? [] };
}

/** Typed command. The AI key lives on the server; the browser never sees it. */
export async function sendCommand(text: string, signal?: AbortSignal): Promise<AssistantResult> {
  const res = await fetch("/api/v1/assistant/command", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, ...context() }),
    signal,
  });
  return parse(res);
}

/**
 * Spoken command: the server transcribes it, then runs it like a typed one.
 * `key` stays the same across retries of one recording, so if an earlier try
 * reached the server the retry gets that result instead of acting twice.
 */
export async function sendVoice(audio: Blob, signal?: AbortSignal, key?: string): Promise<AssistantResult> {
  const form = new FormData();
  form.append("audio", audio, "command");
  const ctx = context();
  form.append("today", ctx.today);
  form.append("timezone", ctx.timezone);
  const res = await fetch("/api/v1/assistant/voice", {
    method: "POST",
    credentials: "include",
    headers: key ? { "X-Idempotency-Key": `voice:${key}` } : undefined,
    body: form,
    signal,
  });
  return parse(res);
}
