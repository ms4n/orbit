/**
 * Live transcription relay: browser <-> this worker <-> OpenAI realtime.
 *
 * The browser streams PCM16 audio over a WebSocket to us; we forward it to
 * OpenAI's transcription session and pass the transcript events back. The API
 * key only ever goes on our upstream connection, so the browser never sees it.
 * The browser can only append, commit or clear audio: the session (model,
 * prompt, vocabulary) is set here and can't be changed from the client.
 */

const UPSTREAM_URL = "https://api.openai.com/v1/realtime?intent=transcription";
/** One recording is capped at 60 s in the app; leave room, then cut it off. */
const MAX_SESSION_MS = 2 * 60 * 1000;
/** 2 min of 24 kHz PCM16 is ~5.8 MB, ~7.7 MB as base64. */
const MAX_CLIENT_BYTES = 8 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 256 * 1024;

const CLIENT_TYPES = new Set(["input_audio_buffer.append", "input_audio_buffer.commit", "input_audio_buffer.clear"]);
const SERVER_TYPES = new Set([
  "input_audio_buffer.committed",
  "conversation.item.input_audio_transcription.delta",
  "conversation.item.input_audio_transcription.completed",
  "conversation.item.input_audio_transcription.failed",
]);

export interface LiveOptions {
  model: string;
  prompt?: string;
  keywords?: string[];
}

/** The session settings sent upstream before any audio. */
export function liveSessionUpdate(options: LiveOptions) {
  const keywords = (options.keywords ?? [])
    .map((k) => k.replace(/[<>\r\n]/g, " ").trim())
    .filter(Boolean)
    .slice(0, 50);
  return {
    type: "session.update",
    session: {
      type: "transcription",
      audio: {
        input: {
          format: { type: "audio/pcm", rate: 24000 },
          noise_reduction: { type: "near_field" },
          transcription: {
            model: options.model,
            ...(options.prompt ? { prompt: options.prompt } : {}),
            ...(keywords.length ? { keywords } : {}),
          },
          // Turns are committed by the client (gpt-live-transcribe has no VAD).
          turn_detection: null,
        },
      },
    },
  };
}

export class LiveUpstreamError extends Error {}

/**
 * Opens the upstream session and returns the 101 response for the browser.
 * Throws LiveUpstreamError if OpenAI won't open a session.
 */
export async function openLiveRelay(apiKey: string, options: LiveOptions): Promise<Response> {
  const res = await fetch(UPSTREAM_URL, {
    headers: { Upgrade: "websocket", Authorization: `Bearer ${apiKey}` },
  });
  const upstream = res.webSocket;
  if (!upstream) {
    let detail = "";
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      // A 401's message quotes part of the key, so it is never logged.
      if (res.status !== 401) detail = body.error?.message ?? "";
    } catch {}
    console.error(`[assistant] live upstream refused (${res.status})${detail ? `: ${detail}` : ""}`);
    throw new LiveUpstreamError(res.status === 401 ? "The AI provider rejected the API key." : `AI provider error (${res.status})`);
  }
  upstream.accept();
  upstream.send(JSON.stringify(liveSessionUpdate(options)));

  const pair = new WebSocketPair();
  const [client, server] = [pair[0], pair[1]];
  server.accept();

  let closed = false;
  let clientBytes = 0;
  const closeBoth = (code: number, reason: string) => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    for (const ws of [server, upstream]) {
      try {
        ws.close(code, reason);
      } catch {}
    }
  };
  const timer = setTimeout(() => closeBoth(4008, "session too long"), MAX_SESSION_MS);
  const toClient = (event: unknown) => {
    if (closed) return;
    try {
      server.send(JSON.stringify(event));
    } catch {
      closeBoth(4001, "client gone");
    }
  };

  // Browser -> OpenAI: only audio buffer events, rebuilt field by field.
  server.addEventListener("message", (e) => {
    if (closed || typeof e.data !== "string") return;
    clientBytes += e.data.length;
    if (e.data.length > MAX_MESSAGE_BYTES || clientBytes > MAX_CLIENT_BYTES) {
      toClient({ type: "error", error: { message: "Too much audio for one recording." } });
      closeBoth(4009, "too much audio");
      return;
    }
    let msg: { type?: unknown; audio?: unknown };
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    if (typeof msg.type !== "string" || !CLIENT_TYPES.has(msg.type)) return;
    if (msg.type === "input_audio_buffer.append") {
      if (typeof msg.audio !== "string" || !msg.audio) return;
      upstream.send(JSON.stringify({ type: msg.type, audio: msg.audio }));
    } else {
      upstream.send(JSON.stringify({ type: msg.type }));
    }
  });

  // OpenAI -> browser: transcript events only; errors reduced to their message.
  upstream.addEventListener("message", (e) => {
    if (typeof e.data !== "string") return;
    let event: { type?: string; error?: { message?: string; code?: string } };
    try {
      event = JSON.parse(e.data);
    } catch {
      return;
    }
    if (event.type === "session.updated") {
      toClient({ type: "session.updated" });
    } else if (event.type === "error") {
      const message = event.error?.message ?? "Transcription error.";
      console.error(`[assistant] live upstream error: ${message}`);
      toClient({ type: "error", error: { message, code: event.error?.code } });
    } else if (event.type && SERVER_TYPES.has(event.type)) {
      toClient(event);
    }
  });

  server.addEventListener("close", () => closeBoth(1000, "client closed"));
  server.addEventListener("error", () => closeBoth(4001, "client error"));
  upstream.addEventListener("close", (e) => closeBoth(e.code === 1000 ? 1000 : 4002, "upstream closed"));
  upstream.addEventListener("error", () => closeBoth(4002, "upstream error"));

  return new Response(null, { status: 101, webSocket: client });
}
