import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Live transcription while you speak.
 *
 * Mic audio (the same stream the recorder uses) is converted to 24 kHz PCM16
 * in an AudioWorklet and streamed over a WebSocket to the worker, which relays
 * it to OpenAI's realtime transcription (the API key stays on the server).
 * Words arrive as you talk; on release `finish()` commits the tail and returns
 * the whole transcript, usually well under a second later.
 *
 * Anything going wrong (no connection, an error, too slow) makes `finish()`
 * return null, and the caller falls back to uploading the recording.
 */

const RATE = 24000;
/** 120 ms of audio per message. */
const CHUNK_SAMPLES = 2880;
const CHUNK_MS = (CHUNK_SAMPLES / RATE) * 1000;
/** The API rejects commits of less than 100 ms of audio. */
const MIN_COMMIT_BYTES = (RATE / 10) * 2;
/** Silence this long after speech closes a segment. Words stream either way; this keeps each turn short. */
const PAUSE_MS = 1200;
/** How long to wait for the last words after release before falling back. */
const FINISH_TIMEOUT_MS = 3000;
/** Audio held while the socket connects (~10 s); past that, give up on live. */
const MAX_QUEUED = 84;

const WORKLET = `
const OUT = ${RATE}, CHUNK = ${CHUNK_SAMPLES};
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / OUT;
    this.pos = 0;
    this.prev = 0;
    this.out = new Int16Array(CHUNK);
    this.n = 0;
    this.sum = 0;
    this.port.onmessage = (e) => {
      if (e.data === "flush") { this.emit(); this.port.postMessage({ flushed: true }); }
    };
  }
  emit() {
    if (!this.n) return;
    const pcm = this.n === CHUNK ? this.out : this.out.slice(0, this.n);
    this.port.postMessage({ pcm: pcm.buffer, rms: Math.sqrt(this.sum / this.n) }, [pcm.buffer]);
    this.out = new Int16Array(CHUNK);
    this.n = 0;
    this.sum = 0;
  }
  push(v) {
    const s = v > 1 ? 1 : v < -1 ? -1 : v;
    this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
    this.sum += s * s;
    if (this.n === CHUNK) this.emit();
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input || !input.length) return true;
    if (this.ratio === 1) {
      for (let i = 0; i < input.length; i++) this.push(input[i]);
      return true;
    }
    // Linear resampling for browsers that won't run the context at 24 kHz.
    while (this.pos < input.length - 1) {
      const i = Math.floor(this.pos), f = this.pos - i;
      const a = i < 0 ? this.prev : input[i];
      this.push(a + (input[i + 1] - a) * f);
      this.pos += this.ratio;
    }
    this.pos -= input.length;
    this.prev = input[input.length - 1];
    return true;
  }
}
registerProcessor("orbit-pcm-capture", PcmCapture);
`;

let workletUrl: string | null = null;
const getWorkletUrl = () =>
  (workletUrl ??= URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" })));

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[]);
  }
  return btoa(bin);
}

type ServerEvent = {
  type: string;
  item_id?: string;
  delta?: string;
  transcript?: string;
  error?: { message?: string };
};

interface Session {
  ws: WebSocket;
  ctx: AudioContext | null;
  node: AudioWorkletNode | null;
  source: MediaStreamAudioSourceNode | null;
  queue: string[];
  failed: boolean;
  ended: boolean;
  /** Item ids in the order they were spoken. */
  order: string[];
  text: Map<string, string>;
  committed: Set<string>;
  done: Set<string>;
  commitsSent: number;
  commitsAcked: number;
  segmentBytes: number;
  /** Speech was heard since the last commit. */
  segmentSpeech: boolean;
  speaking: boolean;
  silentMs: number;
  noise: number;
  /** Re-checks the finish condition after each event. */
  onChange: (() => void) | null;
}

export interface LiveTranscriber {
  /** What has been heard so far: finished segments plus the words in progress. */
  liveText: string;
  /** Opens the connection now and starts streaming once the mic stream is ready. */
  start: (stream: Promise<MediaStream>) => void;
  /** Commits the tail and resolves with the full transcript ("" when nothing was said), or null if live transcription failed. */
  finish: () => Promise<string | null>;
  /** Stops everything and clears the text. */
  cancel: () => void;
}

export function useLiveTranscriber(): LiveTranscriber {
  const [liveText, setLiveText] = useState("");
  const sessionRef = useRef<Session | null>(null);

  const joined = (s: Session, onlyCommitted = false) =>
    s.order
      .filter((id) => !onlyCommitted || s.committed.has(id))
      .map((id) => (s.text.get(id) ?? "").trim())
      .filter(Boolean)
      .join(" ");

  const stopAudio = (s: Session) => {
    if (s.node) s.node.port.onmessage = null;
    s.source?.disconnect();
    s.node?.disconnect();
    void s.ctx?.close().catch(() => {});
    s.ctx = null;
    s.node = null;
    s.source = null;
  };

  const end = useCallback((s: Session) => {
    if (s.ended) return;
    s.ended = true;
    stopAudio(s);
    s.onChange?.();
    try {
      s.ws.close(1000);
    } catch {}
  }, []);

  const send = (s: Session, msg: object) => {
    const data = JSON.stringify(msg);
    if (s.ws.readyState === WebSocket.OPEN) s.ws.send(data);
    else if (s.ws.readyState === WebSocket.CONNECTING && s.queue.length < MAX_QUEUED) s.queue.push(data);
    else s.failed = true;
  };

  const commit = (s: Session) => {
    send(s, { type: "input_audio_buffer.commit" });
    s.commitsSent++;
    s.segmentBytes = 0;
    s.segmentSpeech = false;
    s.speaking = false;
    s.silentMs = 0;
  };

  const onChunk = (s: Session, pcm: ArrayBuffer, rms: number) => {
    if (s.failed || s.ended) return;
    send(s, { type: "input_audio_buffer.append", audio: toBase64(pcm) });
    s.segmentBytes += pcm.byteLength;
    // A slow-moving noise floor, so a hum or fan doesn't count as speech.
    s.noise = rms < s.noise ? rms : s.noise + (rms - s.noise) * 0.02;
    if (rms > Math.max(0.012, s.noise * 3)) {
      s.speaking = true;
      s.segmentSpeech = true;
      s.silentMs = 0;
    } else if (s.speaking) {
      s.silentMs += CHUNK_MS;
      if (s.silentMs >= PAUSE_MS && s.segmentBytes >= MIN_COMMIT_BYTES) commit(s);
    }
  };

  const cancel = useCallback(() => {
    const s = sessionRef.current;
    sessionRef.current = null;
    if (s) {
      s.failed = true;
      end(s);
    }
    setLiveText("");
  }, [end]);

  const start = useCallback(
    (streamPromise: Promise<MediaStream>) => {
      cancel();
      let ws: WebSocket;
      try {
        const proto = location.protocol === "https:" ? "wss:" : "ws:";
        ws = new WebSocket(`${proto}//${location.host}/api/v1/assistant/live`);
      } catch {
        return;
      }
      const s: Session = {
        ws,
        ctx: null,
        node: null,
        source: null,
        queue: [],
        failed: false,
        ended: false,
        order: [],
        text: new Map(),
        committed: new Set(),
        done: new Set(),
        commitsSent: 0,
        commitsAcked: 0,
        segmentBytes: 0,
        segmentSpeech: false,
        speaking: false,
        silentMs: 0,
        noise: 0.01,
        onChange: null,
      };
      sessionRef.current = s;
      const isCurrent = () => sessionRef.current === s;
      const fail = () => {
        s.failed = true;
        end(s);
      };

      ws.onopen = () => {
        for (const data of s.queue) ws.send(data);
        s.queue = [];
      };
      ws.onerror = fail;
      ws.onclose = () => {
        if (!s.ended) fail();
      };
      ws.onmessage = (e) => {
        if (typeof e.data !== "string") return;
        let ev: ServerEvent;
        try {
          ev = JSON.parse(e.data) as ServerEvent;
        } catch {
          return;
        }
        const id = ev.item_id;
        if (id && !s.text.has(id)) {
          s.text.set(id, "");
          s.order.push(id);
        }
        switch (ev.type) {
          case "input_audio_buffer.committed":
            s.commitsAcked++;
            if (id) s.committed.add(id);
            break;
          case "conversation.item.input_audio_transcription.delta":
            if (id && !s.done.has(id)) s.text.set(id, (s.text.get(id) ?? "") + (ev.delta ?? ""));
            break;
          case "conversation.item.input_audio_transcription.completed":
            if (id) {
              s.text.set(id, ev.transcript ?? "");
              s.done.add(id);
            }
            break;
          case "conversation.item.input_audio_transcription.failed":
          case "error":
            fail();
            break;
          default:
            return;
        }
        if (isCurrent()) setLiveText(joined(s));
        s.onChange?.();
      };

      // Audio: the recorder's stream, at 24 kHz when the browser allows it.
      void (async () => {
        let stream: MediaStream;
        try {
          stream = await streamPromise;
        } catch {
          if (isCurrent()) cancel();
          return;
        }
        if (s.ended) return;
        try {
          let ctx: AudioContext;
          let source: MediaStreamAudioSourceNode;
          try {
            ctx = new AudioContext({ sampleRate: RATE });
            source = ctx.createMediaStreamSource(stream);
          } catch {
            // e.g. Firefox can't mix a 24 kHz context with a 48 kHz mic: resample instead.
            ctx = new AudioContext();
            source = ctx.createMediaStreamSource(stream);
          }
          s.ctx = ctx;
          s.source = source;
          await ctx.audioWorklet.addModule(getWorkletUrl());
          if (s.ended) {
            void ctx.close().catch(() => {});
            return;
          }
          const node = new AudioWorkletNode(ctx, "orbit-pcm-capture", { numberOfOutputs: 1 });
          node.port.onmessage = (e: MessageEvent<{ pcm?: ArrayBuffer; rms?: number }>) => {
            if (e.data.pcm) onChunk(s, e.data.pcm, e.data.rms ?? 0);
          };
          // Keep the node pulled by the graph without making a sound.
          const mute = ctx.createGain();
          mute.gain.value = 0;
          source.connect(node);
          node.connect(mute).connect(ctx.destination);
          s.node = node;
          if (ctx.state === "suspended") await ctx.resume().catch(() => {});
        } catch {
          fail();
        }
      })();
    },
    [cancel, end]
  );

  const finish = useCallback(async (): Promise<string | null> => {
    const s = sessionRef.current;
    if (!s || s.failed || s.ended) {
      cancel();
      return null;
    }
    // Take the last few milliseconds still in the worklet.
    const node = s.node;
    if (node) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 250);
        node.port.onmessage = (e: MessageEvent<{ pcm?: ArrayBuffer; rms?: number; flushed?: boolean }>) => {
          if (e.data.pcm) onChunk(s, e.data.pcm, e.data.rms ?? 0);
          if (e.data.flushed) {
            window.clearTimeout(timer);
            resolve();
          }
        };
        node.port.postMessage("flush");
      });
    }
    stopAudio(s);
    // Commit the tail unless it is only the silence after an earlier segment
    // (committing silence costs a round trip and can come back as made-up words).
    // Words on an uncommitted item count only when no commit is still in flight:
    // otherwise they belong to that commit.
    const tailHasWords =
      s.commitsAcked >= s.commitsSent && s.order.some((id) => !s.committed.has(id) && (s.text.get(id) ?? "").trim());
    if (s.segmentBytes >= MIN_COMMIT_BYTES && (s.segmentSpeech || tailHasWords || s.commitsSent === 0)) commit(s);

    const settled = () =>
      s.commitsAcked >= s.commitsSent && s.order.every((id) => !s.committed.has(id) || s.done.has(id));
    const ok = await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), FINISH_TIMEOUT_MS);
      const check = () => {
        if (s.failed || s.ended) {
          window.clearTimeout(timer);
          resolve(false);
        } else if (settled()) {
          window.clearTimeout(timer);
          resolve(true);
        }
      };
      s.onChange = check;
      check();
    });
    // "" when it worked and nothing was said, so a caller can tell silence from a failure.
    const text = ok && !s.failed ? joined(s, true) : null;
    s.onChange = null;
    end(s);
    if (sessionRef.current === s) sessionRef.current = null;
    return text;
  }, [cancel, end]);

  useEffect(() => () => cancel(), [cancel]);

  return { liveText, start, finish, cancel };
}
