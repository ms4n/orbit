import { useCallback, useEffect, useRef, useState } from "react";
import { useMotionValue, type MotionValue } from "motion/react";

const MAX_SECONDS = 60;

function pickMimeType(): string | undefined {
  const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return candidates.find((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t));
}

export interface Recorder {
  recording: boolean;
  /** Mic loudness 0..1, smoothed, updated every frame without re-rendering. */
  level: MotionValue<number>;
  elapsed: number;
  /** Starts recording and resolves with the mic stream (shared with live transcription). */
  start: () => Promise<MediaStream>;
  /** Stops and returns the audio, or null if nothing usable was captured. */
  stop: () => Promise<Blob | null>;
  cancel: () => void;
}

/** `maxSeconds`: recording stops by itself after this long (its audio is dropped, so stop it first). */
export function useRecorder(maxSeconds = MAX_SECONDS): Recorder {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const level = useMotionValue(0);

  const mediaRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const stopResolveRef = useRef<((b: Blob | null) => void) | null>(null);

  const teardown = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    rafRef.current = null;
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop()); // releases the mic indicator
    streamRef.current = null;
    void audioCtxRef.current?.close();
    audioCtxRef.current = null;
    level.set(0);
    setRecording(false);
  }, [level]);

  const stop = useCallback(() => {
    const media = mediaRef.current;
    if (!media || media.state === "inactive") return Promise.resolve(null);
    return new Promise<Blob | null>((resolve) => {
      stopResolveRef.current = resolve;
      media.stop();
    });
  }, []);

  const start = useCallback(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    streamRef.current = stream;

    // Level meter
    const ctx = new AudioContext();
    audioCtxRef.current = ctx;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i]! - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      const target = Math.min(1, rms * 4.5);
      level.set(level.get() * 0.6 + target * 0.4);
      rafRef.current = requestAnimationFrame(tick);
    };
    tick();

    // Recording
    chunksRef.current = [];
    const mimeType = pickMimeType();
    const media = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    mediaRef.current = media;
    media.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    media.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: media.mimeType || mimeType || "audio/webm" });
      teardown();
      stopResolveRef.current?.(blob.size > 1000 ? blob : null);
      stopResolveRef.current = null;
    };
    media.start();

    const startedAt = Date.now();
    setElapsed(0);
    timerRef.current = window.setInterval(() => {
      const secs = Math.floor((Date.now() - startedAt) / 1000);
      setElapsed(secs);
      if (secs >= maxSeconds) void stop();
    }, 250);
    setRecording(true);
    return stream;
  }, [level, maxSeconds, stop, teardown]);

  const cancel = useCallback(() => {
    const media = mediaRef.current;
    if (media && media.state !== "inactive") {
      media.onstop = () => teardown();
      media.stop();
    } else {
      teardown();
    }
    stopResolveRef.current?.(null);
    stopResolveRef.current = null;
  }, [teardown]);

  useEffect(() => () => cancel(), [cancel]);

  return { recording, level, elapsed, start, stop, cancel };
}
