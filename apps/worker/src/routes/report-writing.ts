import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { composeReportSchema } from "@orbit/shared";
import type { AppBindings } from "../env";
import { requireAuth } from "../middleware/auth";
import { transcriptionKeywords } from "../assistant/agent";
import { composeReport } from "../assistant/compose";
import { createChatProvider, createSpeechProvider } from "../assistant/providers";
import { AssistantError, type ChatProvider, type SpeechProvider } from "../assistant/types";
import { zodMessage } from "../services/report-service";
import { MAX_AUDIO_BYTES } from "./assistant";
import { aiLimit } from "../middleware/ai-limit";

/**
 * Smart report writing for the signed-in app: POST /compose tidies raw text,
 * POST /transcribe turns a recording into text. Neither saves anything.
 * Mounted at /api/v1/reports before reportRoutes, whose middleware would
 * otherwise take API tokens here: reports from MCP, service keys and the API
 * are never formatted.
 */

const SPOKEN_REPORT_PROMPT =
  "someone describing a software bug or a feature request for an app, out loud: steps, screens, error messages, names";

const PERSON_ONLY = "Only a person signed in to Orbit can use this.";

/** A Bearer token is refused outright; anything else goes through the session check. */
const personOnly = createMiddleware<AppBindings>(async (c, next) => {
  if ((c.req.header("Authorization") ?? "").toLowerCase().startsWith("bearer ")) {
    return c.json({ error: PERSON_ONLY }, 403);
  }
  return requireAuth(c, next);
});

function chatProvider(env: AppBindings["Bindings"]): ChatProvider {
  try {
    return createChatProvider(env);
  } catch (err) {
    if (err instanceof AssistantError && err.status === 503) {
      throw new AssistantError("AI formatting isn't set up on this server.", 503);
    }
    throw err;
  }
}

function speechProvider(env: AppBindings["Bindings"]): SpeechProvider {
  try {
    return createSpeechProvider(env);
  } catch (err) {
    if (err instanceof AssistantError && err.status === 503) {
      throw new AssistantError("Speech to text isn't set up on this server.", 503);
    }
    throw err;
  }
}

export const reportWritingRoutes = new Hono<AppBindings>();

reportWritingRoutes.onError((err, c) => {
  if (err instanceof AssistantError) return c.json({ error: err.message }, err.status);
  console.error("[report-writing] unexpected error", err instanceof Error ? err.message : err);
  return c.json({ error: "Something went wrong. Try again." }, 500);
});

/** { kind, type?, title?, text } -> { title, body, changed } */
reportWritingRoutes.post("/compose", personOnly, aiLimit("compose"), async (c) => {
  const parsed = composeReportSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: zodMessage(parsed.error) }, 400);
  return c.json(await composeReport(chatProvider(c.env), parsed.data, { signal: c.req.raw.signal }));
});

/** Multipart `audio` (webm/mp4/ogg/wav) -> { text }. Runs no assistant command. */
reportWritingRoutes.post("/transcribe", personOnly, aiLimit("transcribe"), async (c) => {
  const form = await c.req.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof File) || audio.size === 0) throw new AssistantError("No audio received.", 400);
  if (audio.size > MAX_AUDIO_BYTES) throw new AssistantError("That recording is too long.", 413);
  const speech = speechProvider(c.env);
  const text = await speech.transcribe(audio, {
    prompt: SPOKEN_REPORT_PROMPT,
    keywords: await transcriptionKeywords(c.get("db")).catch(() => []),
    signal: c.req.raw.signal,
  });
  return c.json({ text });
});
