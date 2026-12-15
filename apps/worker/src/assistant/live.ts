import WebSocket from "ws";

/**
 * Live transcription relay: browser <-> this server <-> OpenAI realtime.
 *
 * The browser streams PCM16 audio over a WebSocket to us; we forward it to
 * OpenAI's transcription session and pass the transcript events back. The API
 * key only ever goes on our upstream connection, so the browser never sees it.
 * The browser can only append, commit or clear audio: the session (model,
 * prompt, vocabulary) is set here and can't be changed from the client.
 */

const UPSTREAM_URL = "wss://api.openai.com/v1/realtime?intent=transcription";
/** How long the upstream handshake, and then the browser's, may take. */
const CONNECT_TIMEOUT_MS = 10_000;
/** One recording is capped at 60 s in the app; leave room, then cut it off. */
const MAX_SESSION_MS = 2 * 60 * 1000;
/** 2 min of 24 kHz PCM16 is ~5.8 MB, ~7.7 MB as base64. */
const MAX_CLIENT_BYTES = 8 * 1024 * 1024;
const MAX_MESSAGE_BYTES = 256 * 1024;
/**
 * Largest frame either socket accepts (ws closes the connection with 1009
 * above it). Audio chunks are far smaller; MAX_MESSAGE_BYTES is the app's
 * own, politer limit under it.
 */
export const MAX_FRAME_BYTES = 1024 * 1024;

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
 * What an open upstream did before relayLive took it over: the browser's
 * handshake comes after the upstream opens, and OpenAI may answer (an error
 * event) or hang up in between. Kept until relayLive replays it.
 */
interface EarlyUpstream {
  /** Frames received so far, in order (a few at most: the session.updated ack, an error). */
  messages: [WebSocket.RawData, boolean][];
  closed: boolean;
  error: boolean;
  detach: () => void;
}

const MAX_EARLY_MESSAGES = 20;
const early = new WeakMap<WebSocket, EarlyUpstream>();

/** Records what `upstream` does until relayLive (or a close) takes it over. */
function watchEarly(upstream: WebSocket): void {
  const state: EarlyUpstream = { messages: [], closed: false, error: false, detach: () => {} };
  const onMessage = (data: WebSocket.RawData, isBinary: boolean) => {
    if (state.messages.length < MAX_EARLY_MESSAGES) state.messages.push([data, isBinary]);
  };
  const onClose = () => {
    state.closed = true;
  };
  // Also keeps an unhandled 'error' event from crashing the process.
  const onError = (err: Error) => {
    state.error = true;
    console.error(`[assistant] live upstream error: ${err.message}`);
  };
  upstream.on("message", onMessage);
  upstream.on("close", onClose);
  upstream.on("error", onError);
  state.detach = () => {
    upstream.off("message", onMessage);
    upstream.off("close", onClose);
    upstream.off("error", onError);
  };
  early.set(upstream, state);
}

/** A WebSocket frame's text, or null for a binary frame (never used by this protocol). */
function frameText(data: WebSocket.RawData, isBinary: boolean): string | null {
  if (isBinary) return null;
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data as ArrayBuffer).toString("utf8");
}

/**
 * Opens the upstream session (session settings already sent).
 * Throws LiveUpstreamError if OpenAI won't open a session.
 */
export function openLiveUpstream(apiKey: string, options: LiveOptions, url = UPSTREAM_URL): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const upstream = new WebSocket(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      handshakeTimeout: CONNECT_TIMEOUT_MS,
      maxPayload: MAX_FRAME_BYTES,
    });
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      upstream.removeAllListeners();
      upstream.on("error", () => {});
      try {
        upstream.terminate();
      } catch {}
      reject(err);
    };
    upstream.once("unexpected-response", (_req, res) => {
      const status = res.statusCode ?? 0;
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("error", () => {});
      res.on("end", () => {
        let detail = "";
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { error?: { message?: string } };
          // A 401's message quotes part of the key, so it is never logged.
          if (status !== 401) detail = body.error?.message ?? "";
        } catch {}
        console.error(`[assistant] live upstream refused (${status})${detail ? `: ${detail}` : ""}`);
        fail(new LiveUpstreamError(status === 401 ? "The AI provider rejected the API key." : `AI provider error (${status})`));
      });
    });
    const onConnectError = (err: Error) => {
      console.error(`[assistant] live upstream failed: ${err.message}`);
      fail(new LiveUpstreamError("Couldn't reach the AI provider."));
    };
    upstream.once("error", onConnectError);
    upstream.once("open", () => {
      if (settled) return;
      settled = true;
      upstream.removeAllListeners("unexpected-response");
      upstream.off("error", onConnectError);
      // Until relayLive takes over: keep what OpenAI says or does meanwhile.
      watchEarly(upstream);
      upstream.send(JSON.stringify(liveSessionUpdate(options)));
      resolve(upstream);
    });
  });
}

/**
 * Relays between the browser's socket and the upstream one until either side
 * closes, the session runs too long, or the browser sends too much.
 *
 * Whatever the upstream sent before this was called is passed on first; if
 * it already closed or failed, the browser is told and closed at once
 * rather than left waiting on a dead session.
 */
export function relayLive(client: WebSocket, upstream: WebSocket): void {
  const before = early.get(upstream);
  early.delete(upstream);
  before?.detach();
  let closed = false;
  let clientBytes = 0;
  const closeBoth = (code: number, reason: string) => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    for (const ws of [client, upstream]) {
      try {
        ws.close(code, reason);
      } catch {}
    }
  };
  const timer = setTimeout(() => closeBoth(4008, "session too long"), MAX_SESSION_MS);
  const toClient = (event: unknown) => {
    if (closed) return;
    try {
      client.send(JSON.stringify(event));
    } catch {
      closeBoth(4001, "client gone");
    }
  };
  const toUpstream = (event: unknown) => {
    if (closed || upstream.readyState !== WebSocket.OPEN) return;
    upstream.send(JSON.stringify(event));
  };

  // Browser -> OpenAI: only audio buffer events, rebuilt field by field.
  client.on("message", (data, isBinary) => {
    const text = frameText(data, isBinary);
    if (closed || text === null) return;
    clientBytes += text.length;
    if (text.length > MAX_MESSAGE_BYTES || clientBytes > MAX_CLIENT_BYTES) {
      toClient({ type: "error", error: { message: "Too much audio for one recording." } });
      closeBoth(4009, "too much audio");
      return;
    }
    let msg: { type?: unknown; audio?: unknown };
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (typeof msg.type !== "string" || !CLIENT_TYPES.has(msg.type)) return;
    if (msg.type === "input_audio_buffer.append") {
      if (typeof msg.audio !== "string" || !msg.audio) return;
      toUpstream({ type: msg.type, audio: msg.audio });
    } else {
      toUpstream({ type: msg.type });
    }
  });

  // OpenAI -> browser: transcript events only; errors reduced to their message.
  const fromUpstream = (data: WebSocket.RawData, isBinary: boolean) => {
    const text = frameText(data, isBinary);
    if (text === null) return;
    let event: { type?: string; error?: { message?: string; code?: string } };
    try {
      event = JSON.parse(text);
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
  };
  upstream.on("message", fromUpstream);

  client.on("close", () => closeBoth(1000, "client closed"));
  client.on("error", () => closeBoth(4001, "client error"));
  upstream.on("close", (code) => closeBoth(code === 1000 ? 1000 : 4002, "upstream closed"));
  upstream.on("error", (err) => {
    console.error(`[assistant] live upstream error: ${err.message}`);
    closeBoth(4002, "upstream error");
  });

  for (const [data, isBinary] of before?.messages ?? []) fromUpstream(data, isBinary);
  if (closed) return;
  if (before?.error || before?.closed || upstream.readyState !== WebSocket.OPEN) {
    toClient({ type: "error", error: { message: "Live transcription stopped before it started. Try again." } });
    closeBoth(4002, before?.error ? "upstream error before start" : "upstream closed before start");
  }
}

/**
 * Closes an upstream session nobody connected to: at once if the browser's
 * socket closes before the upgrade completes, else after `ms`. Returns the
 * function to call once the browser is connected.
 */
export function abandonAfter(
  upstream: WebSocket,
  browserSocket?: { once(event: "close", listener: () => void): unknown },
  ms = CONNECT_TIMEOUT_MS
): () => void {
  let connected = false;
  const abandon = (reason: string) => {
    if (connected) return;
    clearTimeout(timer);
    try {
      upstream.close(1000, reason);
    } catch {}
  };
  const timer = setTimeout(() => abandon("client never connected"), ms);
  browserSocket?.once("close", () => abandon("client handshake failed"));
  return () => {
    connected = true;
    clearTimeout(timer);
  };
}
