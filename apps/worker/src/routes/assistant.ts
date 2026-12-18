import type { IncomingMessage } from "node:http";
import { Hono, type Context } from "hono";
import { idempotencyMiddleware } from "../middleware/idempotency";
import { z } from "zod";
import type { AppBindings } from "../env";
import { OWNER_ACCOUNT_ID } from "../accounts";
import { requireAuth } from "../middleware/auth";
import { isSuperAdminAccount } from "../accounts";
import { runAssistant, transcriptionKeywords } from "../assistant/agent";
import { createChatProvider, createSpeechProvider } from "../assistant/providers";
import { AssistantError, type AssistantImageInput } from "../assistant/types";
import { LiveUpstreamError, abandonAfter, openLiveUpstream, relayLive } from "../assistant/live";
import { isNodeUpgrade, upgradeWebSocket } from "../runtime/ws";
import { isOwnOrigin } from "../middleware/origin";
import { PRIVATE_FILE_PATH } from "../services/report-service";
import { safeFileName } from "./attachments";
import { aiCaller, aiLimit, aiLimitResponse, AiLimitError, checkAiLimit, sharedAiLimiter } from "../middleware/ai-limit";

const SPOKEN_COMMAND_PROMPT =
  "a short spoken command for a personal task app: adding, rescheduling, completing or noting tasks";
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // ~10 min of compressed speech; the provider caps at 25 MB
const MAX_VISION_IMAGE_BYTES = 5 * 1024 * 1024;
const VISION_MIMES = new Set<AssistantImageInput["mediaType"]>(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** Pasted team updates fit: ~20k characters of text, in at most 64 KB of JSON. */
const MAX_COMMAND_CHARS = 20_000;
/** Body cap for /command, applied by the global request limit (middleware/request-limits.ts). */
export const MAX_COMMAND_BYTES = 64 * 1024;

const attachmentSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((u) => u.startsWith(PRIVATE_FILE_PATH), "Attachment URL must be an uploaded Orbit report file."),
  name: z.string().trim().min(1).max(200),
  contentType: z.string().trim().min(1).max(100),
});

const contextSchema = z.object({
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timezone: z.string().max(64).optional(),
  /** The report open on screen, so "this bug" means it. */
  reportId: z.string().trim().min(1).max(100).optional(),
  /** The active team workspace open on screen (id, slug, or name), so "add a work item here" targets it. */
  activeTeam: z.string().trim().min(1).max(120).optional(),
  /** The report project workspace open on screen, so new reports default to it. */
  reportProjectId: z.string().trim().min(1).max(100).optional(),
});
const commandSchema = contextSchema
  .extend({
    text: z.string().trim().max(MAX_COMMAND_CHARS).default(""),
    attachments: z.array(attachmentSchema).max(4).optional(),
  })
  .refine((v) => v.text.length > 0 || (v.attachments?.length ?? 0) > 0, {
    message: "Send text or at least one image.",
    path: ["text"],
  });

/** Reports & teams are visibility-scoped per signed-in user; super admins see and manage everything. */
function reportsContext(
  c: Context<AppBindings>,
  reportId: string | undefined,
  reportProjectId?: string,
  activeTeam?: string
) {
  const user = c.get("user");
  const isSuperAdmin = isSuperAdminAccount(c.env, c.get("accountId"));
  return {
    env: c.env,
    userEmail: user.email,
    userName: user.name,
    isSuperAdmin,
    isOwner: isSuperAdmin,
    reportId,
    reportProjectId,
    activeTeam,
  };
}

/** Loads uploaded report image bytes from FileStore for multimodal assistant vision. */
async function loadVisionImages(
  c: Context<AppBindings>,
  attachments: Array<{ url: string; name: string; contentType: string }> | undefined
): Promise<AssistantImageInput[]> {
  if (!attachments?.length || !c.env.FILES) return [];
  const images: AssistantImageInput[] = [];
  for (const att of attachments) {
    const mime = att.contentType.split(";")[0]!.trim().toLowerCase().replace("image/jpg", "image/jpeg");
    if (!VISION_MIMES.has(mime as AssistantImageInput["mediaType"])) continue;
    const match = /^\/api\/v1\/reports\/files\/([0-9a-f-]{36})\/([^/?#]+)$/i.exec(att.url);
    if (!match) continue;
    let fileName: string;
    try {
      fileName = safeFileName(decodeURIComponent(match[2]!));
    } catch {
      continue;
    }
    const obj = await c.env.FILES.get(`reports/${match[1]}/${fileName}`);
    if (!obj || obj.size <= 0 || obj.size > MAX_VISION_IMAGE_BYTES) continue;
    const buf = new Uint8Array(await new Response(obj.body).arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > MAX_VISION_IMAGE_BYTES) continue;
    images.push({
      mediaType: mime as AssistantImageInput["mediaType"],
      dataBase64: Buffer.from(buf).toString("base64"),
    });
  }
  return images;
}

export const assistantRoutes = new Hono<AppBindings>();

assistantRoutes.use("*", requireAuth);
// A retried voice clip carries the same key, so it never runs twice.
assistantRoutes.use("*", idempotencyMiddleware);

assistantRoutes.onError((err, c) => {
  if (err instanceof AssistantError) return c.json({ error: err.message }, err.status);
  console.error("[assistant] unexpected error", err instanceof Error ? err.message : err);
  return c.json({ error: "Something went wrong running that command." }, 500);
});

/** Typed command: { text, today, timezone, reportId? } */
assistantRoutes.post(
  "/command",
  aiLimit("assistant"),
  async (c) => {
    const parsed = commandSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      const tooLong = parsed.error.issues.some((i) => i.path[0] === "text" && i.code === "too_big");
      if (tooLong) {
        throw new AssistantError(`That's too long. Keep it under ${MAX_COMMAND_CHARS.toLocaleString("en-US")} characters.`, 413);
      }
      throw new AssistantError("Send text and today's date (YYYY-MM-DD).", 400);
    }
    const { text, today, timezone, reportId, reportProjectId, activeTeam, attachments } = parsed.data;
    const images = await loadVisionImages(c, attachments);
    const result = await runAssistant(c.get("db"), createChatProvider(c.env), {
      text,
      today,
      timezone,
      attachments,
      images,
      reports: reportsContext(c, reportId, reportProjectId, activeTeam),
    });
    const allImages = Boolean(attachments?.length && attachments.every((a) => a.contentType.startsWith("image/")));
    const kind = allImages ? "image" : "file";
    const fallbackTranscript = attachments?.length
      ? `Attached ${attachments.length === 1 ? kind : `${attachments.length} ${kind}s`}`
      : "";
    return c.json({ transcript: text || fallbackTranscript, ...result });
  }
);

/** Spoken command: multipart with `audio` (webm/mp4/ogg/wav) plus today and timezone. */
assistantRoutes.post("/voice", aiLimit("assistant"), async (c) => {
  const form = await c.req.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof File) || audio.size === 0) throw new AssistantError("No audio received.", 400);
  if (audio.size > MAX_AUDIO_BYTES) throw new AssistantError("That recording is too long.", 413);

  const ctx = contextSchema.safeParse({
    today: form?.get("today"),
    timezone: form?.get("timezone") ?? undefined,
    reportId: form?.get("reportId") || undefined,
    activeTeam: form?.get("activeTeam") || undefined,
    reportProjectId: form?.get("reportProjectId") || undefined,
  });
  if (!ctx.success) throw new AssistantError("Send today's date (YYYY-MM-DD).", 400);

  const speech = createSpeechProvider(c.env);
  const transcript = await speech.transcribe(audio, {
    prompt: SPOKEN_COMMAND_PROMPT,
    keywords: await transcriptionKeywords(c.get("db"), c.env),
  });

  const result = await runAssistant(c.get("db"), createChatProvider(c.env), {
    text: transcript,
    today: ctx.data.today,
    timezone: ctx.data.timezone,
    reports: reportsContext(c, ctx.data.reportId, ctx.data.reportProjectId, ctx.data.activeTeam),
  });
  return c.json({ transcript, ...result });
});

/**
 * Live transcription while you speak: a WebSocket relayed to OpenAI realtime
 * (see assistant/live.ts). The browser sends PCM16 audio and commits turns;
 * the finished transcript then goes to POST /command like typed text.
 */
assistantRoutes.get("/live", async (c, next) => {
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") throw new AssistantError("Expected a WebSocket upgrade.", 400);
  // Browsers always send Origin on a WebSocket; only accept our own pages.
  const origin = c.req.header("Origin");
  if (origin && !isOwnOrigin(origin, c.req.header("Host"), c.env.APP_URL)) {
    return c.json({ error: "Forbidden origin" }, 403);
  }
  // Only a real handshake opens the (paid) upstream session.
  if (!isNodeUpgrade(c)) {
    return c.json({ error: "Expected a WebSocket upgrade." }, 426, { Upgrade: "websocket" });
  }
  const apiKey = c.env.OPENAI_API_KEY;
  if (!apiKey) throw new AssistantError("The assistant isn't set up: OPENAI_API_KEY is missing on the server.", 503);
  // One open session per member (two for the owner), counted against the daily cap.
  const caller = aiCaller(c);
  let release: () => void;
  try {
    release = sharedAiLimiter(c.env.DB).acquireLive(caller);
  } catch (err) {
    if (err instanceof AiLimitError) return aiLimitResponse(c, err);
    throw err;
  }
  const limited = await checkAiLimit(c, "live").catch((err: unknown) => {
    release();
    throw err;
  });
  if (limited) {
    release();
    return limited;
  }
  let upstream: Awaited<ReturnType<typeof openLiveUpstream>>;
  try {
    upstream = await openLiveUpstream(apiKey, {
      model: c.env.LIVE_STT_MODEL || "gpt-live-transcribe",
      prompt: SPOKEN_COMMAND_PROMPT,
      keywords: await transcriptionKeywords(c.get("db"), c.env),
    });
  } catch (err) {
    release();
    if (err instanceof LiveUpstreamError) throw new AssistantError(err.message, 502);
    throw err;
  }
  // The upstream always closes (session cap, either side hanging up, or an abandoned handshake).
  upstream.once("close", release);
  // If the browser's handshake fails, its socket closes before onOpen: drop the upstream at once.
  const incoming = (c.env as unknown as { incoming?: IncomingMessage }).incoming;
  const connected = abandonAfter(upstream, incoming?.socket);
  const upgrade = upgradeWebSocket(() => ({
    onOpen: (_event, ws) => {
      connected();
      relayLive(ws.raw!, upstream);
    },
  }));
  const res = await upgrade(c, next);
  if (!res) {
    upstream.close(1000, "no upgrade");
    return c.json({ error: "Expected a WebSocket upgrade." }, 400);
  }
  return res;
});
