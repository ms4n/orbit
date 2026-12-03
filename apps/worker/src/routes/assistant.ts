import { Hono } from "hono";
import { idempotencyMiddleware } from "../middleware/idempotency";
import { z } from "zod";
import type { AppBindings } from "../env";
import { requireAuth } from "../middleware/auth";
import { runAssistant, transcriptionKeywords } from "../assistant/agent";
import { createChatProvider, createSpeechProvider } from "../assistant/providers";
import { AssistantError } from "../assistant/types";

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // ~10 min of compressed speech; the provider caps at 25 MB

const contextSchema = z.object({
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timezone: z.string().max(64).optional(),
});
const commandSchema = contextSchema.extend({ text: z.string().trim().min(1).max(4000) });

export const assistantRoutes = new Hono<AppBindings>();

assistantRoutes.use("*", requireAuth);
// A retried voice clip carries the same key, so it never runs twice.
assistantRoutes.use("*", idempotencyMiddleware);

assistantRoutes.onError((err, c) => {
  if (err instanceof AssistantError) return c.json({ error: err.message }, err.status);
  console.error("[assistant] unexpected error", err instanceof Error ? err.message : err);
  return c.json({ error: "Something went wrong running that command." }, 500);
});

/** Typed command: { text, today, timezone } */
assistantRoutes.post("/command", async (c) => {
  const parsed = commandSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new AssistantError("Send text and today's date (YYYY-MM-DD).", 400);
  const { text, today, timezone } = parsed.data;
  const result = await runAssistant(c.env.DB, createChatProvider(c.env), { text, today, timezone });
  return c.json({ transcript: text, ...result });
});

/** Spoken command: multipart with `audio` (webm/mp4/ogg/wav) plus today and timezone. */
assistantRoutes.post("/voice", async (c) => {
  const form = await c.req.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof File) || audio.size === 0) throw new AssistantError("No audio received.", 400);
  if (audio.size > MAX_AUDIO_BYTES) throw new AssistantError("That recording is too long.", 413);

  const ctx = contextSchema.safeParse({ today: form?.get("today"), timezone: form?.get("timezone") ?? undefined });
  if (!ctx.success) throw new AssistantError("Send today's date (YYYY-MM-DD).", 400);

  const speech = createSpeechProvider(c.env);
  const transcript = await speech.transcribe(audio, {
    prompt: "a short spoken command for a personal task app: adding, rescheduling, completing or noting tasks",
    keywords: await transcriptionKeywords(c.env.DB),
  });

  const result = await runAssistant(c.env.DB, createChatProvider(c.env), {
    text: transcript,
    today: ctx.data.today,
    timezone: ctx.data.timezone,
  });
  return c.json({ transcript, ...result });
});
