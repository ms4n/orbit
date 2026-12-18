import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useMotionValueEvent, useSpring, useTransform } from "motion/react";
import { haptic } from "../../lib/haptics";
import { overrideThemeColor } from "../../lib/themeColor";
import { ArrowUp, Loader2, Mic, Paperclip, RotateCcw, Square, WifiOff, X } from "../../components/ui/Icon";
import { ImageStrip, MAX_IMAGES, dragHasFiles, filesFromTransfer, pasteIsOnlyFiles, useImageDraft } from "../../components/ImageAttachments";
import { reportsApi } from "../../lib/reportsApi";
import { sendCommand, sendVoice, type AssistantResult } from "./api";
import { classifyMicError, micSettingsSteps, requestMic, type MicProblem } from "./micPermission";
import { OrbitOrb } from "./OrbitOrb";
import { useLiveTranscriber } from "./useLiveTranscriber";
import { useRecorder } from "./useRecorder";
import { deleteClip, listClips, saveClip, type SavedClip } from "./voiceBackup";

type Phase = "idle" | "listening" | "thinking";
/** How the current recording started: held (release sends) or hands-free (tap sends). */
type Mode = "hold" | "handsfree";
type Bubble = { kind: "reply" | "error" | "hint"; text: string; transcript?: string } | null;

const SPRING = { type: "spring", stiffness: 520, damping: 34, mass: 0.7 } as const;
/** Press longer than this and it is a hold, not a tap. */
const HOLD_MS = 180;
/** Two taps closer than this are a double tap. */
const DOUBLE_TAP_MS = 300;
/** Holding V longer than this sends on release; a quick press toggles instead. */
const KEY_HOLD_MS = 350;
const LISTEN_COLOR = "#97CD45";
/** The typing box: one line at rest, grows to this many before it scrolls. */
const TYPE_LINE_PX = 20;
const TYPE_MAX_LINES = 8;
/** The textarea's py-1.5, top and bottom: scrollHeight and its border-box height include it. */
const TYPE_PAD_Y_PX = 12;

/** The typing box's draft (text and uploaded files), kept for this browser tab. */
const TYPE_DRAFT_KEY = "orbit_dock_draft";

/** How a command ended: worked, failed, or cancelled on purpose. */
type Outcome = "ok" | "error" | "cancelled";

/** A recording that didn't reach the assistant. It stays saved until sent or discarded. */
type Unsent = { clip: SavedClip; reason: string; open: boolean };

function failureReason(err: unknown): string {
  if (typeof navigator !== "undefined" && !navigator.onLine) return "You're offline.";
  if (err instanceof TypeError) return "The connection dropped.";
  return (err as Error)?.message || "Something went wrong.";
}

/**
 * Sends a recording: as text when it was transcribed live, else as audio.
 * Each keeps one idempotency key per recording, so a retry can't act twice.
 */
const sendClip = (clip: SavedClip) => (signal: AbortSignal) =>
  clip.transcript
    ? sendCommand(clip.transcript, signal, `live:${clip.id}`, clip.account, clip.reportId, undefined, clip.activeTeam)
    : sendVoice(clip.blob, signal, clip.id, clip.account, clip.reportId, clip.activeTeam);

/** The last words of a live transcript, so the newest text is what shows. */
function captionTail(text: string, max = 96): string {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  const space = cut.indexOf(" ");
  return `…${space > 0 && space < 24 ? cut.slice(space + 1) : cut}`;
}

const clipLength = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** A report the next command is about (the one open on screen). */
export interface AttachedReport {
  id: string;
  number: number;
  title: string;
}

export interface VoiceDockHandle {
  /** Opens the typing box, with the attached report re-attached if it was taken off. */
  openTyping: () => void;
}

interface VoiceDockProps {
  ref?: Ref<VoiceDockHandle>;
  /** Called after the assistant changed something, so the app can refresh. */
  onApplied: (result: AssistantResult) => void;
  /** Called once each command has finished (not when cancelled), after onApplied; ok is false when it failed. */
  onSettled?: (ok: boolean) => void;
  /** Sent with the next command as its context; the user can take it off with the chip's x. */
  attachedReport?: AttachedReport | null;
  /** The chip's x was pressed. */
  onDetach?: () => void;
  /** The team workspace on screen (id or slug), sent with every command so the assistant works in it. */
  activeTeam?: string;
  /** The typing box's hint, when the screen suggests a better one (the Reports boards). */
  placeholder?: string;
  /** Renders the dock inside this element (a modal sheet), so it stays usable over it. */
  container?: HTMLElement | null;
  /** Hide while other bottom UI (bulk actions, mobile sheet) is showing. */
  hidden?: boolean;
  /** False while a modal is open, so V and / don't fire behind it. */
  shortcutsEnabled?: boolean;
}

/**
 * Orbit's voice control: one green orb.
 * - Hold the orb (or V) to talk, release to send. It grows while held.
 * - Double-tap the orb (or tap V) for hands-free; tap again to send.
 * - Tap once (or press /) to type instead.
 * While listening or working, the screen's frame turns green.
 */
export function VoiceDock({
  ref,
  onApplied,
  onSettled,
  attachedReport,
  onDetach,
  activeTeam,
  placeholder,
  container,
  hidden,
  shortcutsEnabled = true,
}: VoiceDockProps) {
  const recorder = useRecorder();
  const { liveText, start: startLive, finish: finishLive, cancel: cancelLive } = useLiveTranscriber();
  const [phase, setPhase] = useState<Phase>("idle");
  const [mode, setMode] = useState<Mode>("hold");
  const [pressed, setPressed] = useState(false);
  const [typing, setTyping] = useState(false);
  const [bubble, setBubble] = useState<Bubble>(null);
  /** Why the mic couldn't open, when the user can do something about it. */
  const [micProblem, setMicProblem] = useState<MicProblem | null>(null);
  const [unsent, setUnsent] = useState<Unsent | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [multiline, setMultiline] = useState(false);
  /** The report taken off with the chip's x, for the next command only. */
  const [detachedId, setDetachedId] = useState<string | null>(null);
  const attached = attachedReport && attachedReport.id !== detachedId ? attachedReport : null;
  const attachedRef = useRef(attached);
  attachedRef.current = attached;
  const activeTeamRef = useRef(activeTeam);
  activeTeamRef.current = activeTeam;
  const abortRef = useRef<AbortController | null>(null);
  const bubbleTimer = useRef<number | null>(null);
  const holdTimer = useRef<number | null>(null);
  const tapTimer = useRef<number | null>(null);
  const lastTap = useRef(0);
  const startPromise = useRef<Promise<boolean> | null>(null);
  const keyDownAt = useRef(0);
  /** True from release until the recording is handed to run(), so it can't be sent twice. */
  const finishing = useRef(false);
  /** Bumped by cancel, so a send still being prepared knows to stop. */
  const generation = useRef(0);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  // The orb swells a little with your voice.
  const voiceScale = useTransform(recorder.level, (v) => 1 + v * 0.08);
  // A light tick on each beat of your voice (a rise after a dip), at most a few
  // per second, so you can feel it listening without it buzzing.
  const voiceBeat = useRef({ armed: true, last: 0 });
  useMotionValueEvent(recorder.level, "change", (v) => {
    if (phaseRef.current !== "listening") return;
    const beat = voiceBeat.current;
    if (v < 0.14) {
      beat.armed = true;
      return;
    }
    const now = performance.now();
    if (beat.armed && v > 0.3 && now - beat.last > 220) {
      beat.armed = false;
      beat.last = now;
      haptic("light");
    }
  });

  // The bottom glow rises with your voice, smoothed so it flows rather than flickers.
  const glowLevel = useSpring(useTransform(recorder.level, (v) => Math.min(1, v * 1.6)), {
    stiffness: 180,
    damping: 22,
  });

  const showBubble = useCallback((b: Bubble, ms = 6000) => {
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current);
    setBubble(b);
    if (b) bubbleTimer.current = window.setTimeout(() => setBubble(null), ms);
  }, []);

  // The typing box's text and files: saved as they change, cleared only once a command worked.
  // Any file type (screenshots, PDFs, CSVs, logs), up to the 4 a command takes.
  const draft = useImageDraft({
    upload: reportsApi.uploadFile,
    store: "session",
    draftKey: TYPE_DRAFT_KEY,
    accept: "all",
    max: MAX_IMAGES,
    onError: (message) => showBubble({ kind: "error", text: message }, 6000),
  });
  const { text, setText } = draft;
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** The file picker is open: the field's blur then doesn't close the box. */
  const picking = useRef(false);
  const [dragOver, setDragOver] = useState(false);
  const addImages = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      draft.addFiles(files);
      setTyping(true);
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [draft]
  );

  /** Offers the next saved recording that hasn't been sent, if any. */
  const offerNextUnsent = useCallback((reason = "An earlier recording didn't send.") => {
    listClips()
      .then((clips) => {
        if (clips[0]) setUnsent((cur) => cur ?? { clip: clips[0]!, reason, open: true });
      })
      .catch(() => {});
  }, []);

  const run = useCallback(
    async (request: (signal: AbortSignal) => Promise<AssistantResult>, clip?: SavedClip): Promise<Outcome> => {
      setPhase("thinking");
      showBubble(null);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let outcome: Outcome = "ok";
      try {
        const result = await request(ctrl.signal);
        if (clip) {
          await deleteClip(clip.id).catch(() => {});
          setUnsent(null);
          offerNextUnsent();
        }
        if (result.actions.length) onApplied(result);
        haptic("success");
        showBubble({ kind: "reply", text: result.reply, transcript: result.transcript });
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          outcome = "cancelled";
          // You cancelled it on purpose, so the saved copy isn't needed.
          if (clip) void deleteClip(clip.id).catch(() => {});
        } else if (clip) {
          outcome = "error";
          setUnsent({ clip, reason: failureReason(err), open: true });
        } else {
          outcome = "error";
          haptic("warning");
          // A typed command: the box comes back with the text and images as they were.
          showBubble({ kind: "error", text: `Didn't send. ${failureReason(err)} Your message is still here to retry.` }, 10000);
        }
      } finally {
        abortRef.current = null;
        cancelLive();
        setPhase("idle");
        // Taking the report off lasts for one command; a retry keeps the same choice.
        if (outcome === "ok") setDetachedId(null);
        if (outcome !== "cancelled") onSettled?.(outcome === "ok");
      }
      return outcome;
    },
    [cancelLive, offerNextUnsent, onApplied, onSettled, showBubble]
  );

  const startListening = useCallback(
    (how: Mode) => {
      if (phaseRef.current !== "idle" || startPromise.current) return;
      haptic("medium");
      setMode(how);
      setTyping(false);
      setUnsent((cur) => (cur ? { ...cur, open: false } : cur));
      showBubble(null);
      setMicProblem(null);
      const stream = recorder.start();
      // Words are transcribed while you speak; if this can't connect, the recording is uploaded instead.
      startLive(stream);
      const p = stream
        .then(() => {
          setPhase("listening");
          return true;
        })
        .catch(async (err) => {
          cancelLive();
          const problem = await classifyMicError(err);
          if (problem === "missing") showBubble({ kind: "error", text: "no microphone found on this device" }, 6000);
          else if (problem === "busy") showBubble({ kind: "error", text: "another app is using the microphone" }, 6000);
          else setMicProblem(problem);
          return false;
        })
        .finally(() => {
          startPromise.current = null;
        });
      startPromise.current = p;
    },
    [cancelLive, recorder, showBubble, startLive]
  );

  const finishListening = useCallback(async () => {
    if (finishing.current) return;
    finishing.current = true;
    haptic("light");
    const gen = generation.current;
    try {
      const seconds = recorder.elapsed;
      // Released before the mic was ready: wait for it, then stop.
      if (startPromise.current && !(await startPromise.current)) return;
      // Commit the last words right away; they finish transcribing while the clip is saved.
      const transcript = finishLive();
      const audio = await recorder.stop();
      if (!audio) {
        cancelLive();
        setPhase("idle");
        showBubble({ kind: "error", text: "didn't catch that, hold a little longer" }, 4000);
        return;
      }
      setPhase("thinking");
      // Keep a copy on this device first, so a bad connection can't lose it.
      const clip: SavedClip = {
        id: crypto.randomUUID(),
        blob: audio,
        seconds: Math.max(1, seconds),
        createdAt: Date.now(),
        reportId: attachedRef.current?.id,
        activeTeam: activeTeamRef.current,
      };
      await saveClip(clip).catch(() => {});
      setUnsent(null);
      const text = await transcript;
      if (gen !== generation.current) {
        // Cancelled while the last words were coming in.
        void deleteClip(clip.id).catch(() => {});
        return;
      }
      if (text) {
        clip.transcript = text;
        await saveClip(clip).catch(() => {});
      }
      if (!navigator.onLine) {
        cancelLive();
        setPhase("idle");
        setUnsent({ clip, reason: "You're offline.", open: true });
        return;
      }
      await run(sendClip(clip), clip);
    } finally {
      finishing.current = false;
    }
  }, [cancelLive, finishLive, recorder, run, showBubble]);

  const retryUnsent = useCallback(() => {
    if (!unsent || phaseRef.current !== "idle") return;
    const { clip } = unsent;
    if (!navigator.onLine) {
      setUnsent({ clip, reason: "Still offline. Try again once you're connected.", open: true });
      return;
    }
    setUnsent(null);
    void run(sendClip(clip), clip);
  }, [run, unsent]);

  const discardUnsent = useCallback(() => {
    if (!unsent) return;
    void deleteClip(unsent.clip.id).catch(() => {});
    setUnsent(null);
    offerNextUnsent();
  }, [offerNextUnsent, unsent]);

  // Recordings left over from a failed send or a closed app come back on load.
  useEffect(() => offerNextUnsent(), [offerNextUnsent]);

  // Say so when the connection returns.
  useEffect(() => {
    const onOnline = () =>
      setUnsent((cur) => (cur ? { ...cur, reason: "You're back online.", open: true } : cur));
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  const cancel = useCallback(() => {
    haptic("light");
    generation.current++;
    if (phaseRef.current === "listening" || startPromise.current) recorder.cancel();
    cancelLive();
    abortRef.current?.abort();
    startPromise.current = null;
    setPhase("idle");
  }, [cancelLive, recorder]);

  const openTyping = useCallback(() => {
    setTyping(true);
    showBubble(null);
    setMicProblem(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [showBubble]);

  useImperativeHandle(
    ref,
    () => ({
      openTyping: () => {
        setDetachedId(null);
        openTyping();
        // A closing sheet hands focus back to what opened it: take it again once it's gone.
        window.setTimeout(() => {
          if (inputRef.current && document.activeElement !== inputRef.current) inputRef.current.focus();
        }, 600);
      },
    }),
    [openTyping]
  );

  // Grow with the text: one line at rest, up to TYPE_MAX_LINES, then scroll.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = TYPE_LINE_PX * TYPE_MAX_LINES + TYPE_PAD_Y_PX;
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
    setMultiline(el.scrollHeight - TYPE_PAD_Y_PX > TYPE_LINE_PX * 1.5);
  }, [text, typing]);

  /** From the "Allow microphone" button: a real tap, so the browser can prompt. */
  const allowMic = useCallback(async () => {
    const problem = await requestMic();
    if (!problem) {
      setMicProblem(null);
      showBubble({ kind: "hint", text: "Mic is on. Hold the orb to talk, or double tap for hands-free." }, 5000);
    } else if (problem === "missing") {
      setMicProblem(null);
      showBubble({ kind: "error", text: "no microphone found on this device" }, 6000);
    } else if (problem === "busy") {
      setMicProblem(null);
      showBubble({ kind: "error", text: "another app is using the microphone" }, 6000);
    } else {
      setMicProblem(problem);
    }
  }, [showBubble]);

  const canSend = (text.trim().length > 0 || draft.ready.length > 0) && !draft.uploading;

  /**
   * Sends the typed command with its files. The draft stays until the
   * command worked: a failure or a cancel brings the box back exactly as it
   * was, with the same report attached, ready to retry.
   */
  const submitText = useCallback(async () => {
    const value = text.trim();
    const images = draft.ready;
    if ((!value && images.length === 0) || draft.uploading || phase !== "idle") return;
    setTyping(false);
    const reportId = attached?.id;
    const outcome = await run((signal) =>
      sendCommand(
        value,
        signal,
        undefined,
        undefined,
        reportId,
        images.length ? images.map(({ url, name, contentType }) => ({ url, name, contentType: contentType || "application/octet-stream" })) : undefined,
        activeTeamRef.current
      )
    );
    if (outcome === "ok") {
      draft.clear();
      return;
    }
    setTyping(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [attached, draft, phase, run, text]);

  // ---- Orb gestures ------------------------------------------------------

  const clearTimers = () => {
    if (holdTimer.current) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (phase === "thinking") return;
    // Hands-free: any tap sends.
    if (phase === "listening" && mode === "handsfree") {
      void finishListening();
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setPressed(true);
    clearTimers();
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      if (tapTimer.current) window.clearTimeout(tapTimer.current);
      lastTap.current = 0;
      startListening("hold");
    }, HOLD_MS);
  };

  const onPointerUp = () => {
    if (!pressed) return;
    setPressed(false);
    if (holdTimer.current) {
      // Short press: a tap. Two quick taps go hands-free; one opens typing.
      clearTimers();
      const now = Date.now();
      if (now - lastTap.current < DOUBLE_TAP_MS) {
        lastTap.current = 0;
        if (tapTimer.current) window.clearTimeout(tapTimer.current);
        startListening("handsfree");
      } else {
        lastTap.current = now;
        tapTimer.current = window.setTimeout(() => {
          tapTimer.current = null;
          openTyping();
        }, DOUBLE_TAP_MS);
      }
      return;
    }
    // End of a hold: send.
    if (mode === "hold") void finishListening();
  };

  const onPointerCancel = () => {
    setPressed(false);
    clearTimers();
    if (mode === "hold" && (phaseRef.current === "listening" || startPromise.current)) cancel();
  };

  // ---- Keyboard: hold V to talk, tap V for hands-free, / to type, Esc --------

  useEffect(() => {
    const isTyping = (el: EventTarget | null) =>
      el instanceof HTMLElement &&
      (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);

    const onKeyDown = (e: KeyboardEvent) => {
      if (hidden) return;
      const typingNow = isTyping(e.target);
      const active = phaseRef.current === "listening" || !!startPromise.current;

      if (active) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          cancel();
        } else if (e.key === "Enter" || (!typingNow && !e.repeat && e.key.toLowerCase() === "v")) {
          e.preventDefault();
          e.stopImmediatePropagation();
          void finishListening();
        } else if (e.key.toLowerCase() === "v") {
          e.preventDefault();
        }
        return;
      }
      if (phaseRef.current === "thinking" && e.key === "Escape") {
        e.preventDefault();
        cancel();
        return;
      }
      if (!shortcutsEnabled || typingNow || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === "v" && !e.repeat && phaseRef.current === "idle") {
        e.preventDefault();
        e.stopImmediatePropagation();
        keyDownAt.current = Date.now();
        startListening("handsfree");
      } else if (e.key === "/") {
        e.preventDefault();
        e.stopImmediatePropagation();
        openTyping();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "v" || !keyDownAt.current) return;
      const held = Date.now() - keyDownAt.current;
      keyDownAt.current = 0;
      // Held V: release sends. A quick press stays hands-free until V again.
      if (held >= KEY_HOLD_MS && (phaseRef.current === "listening" || startPromise.current)) {
        void finishListening();
      }
    };

    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("keyup", onKeyUp, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("keyup", onKeyUp, { capture: true });
    };
  }, [cancel, finishListening, hidden, openTyping, shortcutsEnabled, startListening]);

  // ---- Green status bar while active (phones, installed app) -----------------

  const active = phase !== "idle";
  useEffect(() => {
    if (!active) return;
    overrideThemeColor(LISTEN_COLOR);
    // Back to the theme's colour as it is now (it may have changed meanwhile).
    return () => overrideThemeColor(null);
  }, [active]);

  const mins = Math.floor(recorder.elapsed / 60);
  const secs = String(recorder.elapsed % 60).padStart(2, "0");
  const held = phase === "listening" && mode === "hold";
  // Holding swells the orb a touch; hands-free keeps it at rest so it never outgrows the tab bar.
  const orbScale = pressed || held ? 1.08 : 1;

  /** Inside a modal sheet the dock has to live in it, or the sheet's scrim and focus trap block it. */
  const wrap = (node: React.ReactNode) => (container ? createPortal(node, container) : node);

  const status =
    phase === "listening"
      ? `${mins}:${secs} · ${mode === "hold" ? "release to send" : "tap to send"}`
      : phase === "thinking"
        ? "working on it"
        : null;

  return (
    <>
      <div className="voice-frame" aria-hidden="true">
        <div />
      </div>
      <motion.div
        className="voice-glow"
        data-active={active}
        data-phase={phase}
        aria-hidden="true"
        style={{ "--level": glowLevel } as unknown as React.CSSProperties}
      >
        <span />
        <span />
        <span />
      </motion.div>

      {/* Outside the typing box, so a picker that blurs the page can't unmount it mid-pick. */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        onChange={(e) => {
          picking.current = false;
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          addImages(files);
        }}
      />
      {wrap(
      <AnimatePresence>
        {!hidden && (
          <motion.div
            key="dock"
            data-voice-dock
            className={
              container
                ? "absolute z-40 left-1/2 max-md:w-[calc(100%-28px)] bottom-4 flex flex-col items-center max-md:items-end gap-2.5 pointer-events-none"
                : "fixed z-40 left-1/2 max-md:w-[calc(100%-28px)] bottom-[var(--tabbar-bottom)] md:bottom-5 flex flex-col items-center max-md:items-end gap-2.5 pointer-events-none"
            }
            style={{ x: "-50%" }}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={SPRING}
          >
            <AnimatePresence>
              {bubble && (!typing || bubble.kind === "error") && (
                <motion.button
                  type="button"
                  key={bubble.text}
                  onClick={() => showBubble(null)}
                  className="pointer-events-auto surface-z3 rounded-[14px] px-3.5 py-2.5 max-w-[min(420px,calc(100vw-32px))] text-left cursor-pointer"
                  initial={{ opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.98 }}
                  transition={SPRING}
                  title="Dismiss"
                >
                  {bubble.transcript && bubble.kind === "reply" && (
                    <span className="block orbit-meta text-[var(--text-tertiary)] mb-1 line-clamp-2">{bubble.transcript}</span>
                  )}
                  <span
                    className="block text-[13px] leading-[18px] whitespace-pre-line"
                    style={{ color: bubble.kind === "error" ? "var(--p1-urgent)" : "var(--text-primary)" }}
                  >
                    {bubble.text}
                  </span>
                </motion.button>
              )}
            </AnimatePresence>

            {/* The mic couldn't open: ask for it from a tap, or say where to turn it back on. */}
            <AnimatePresence>
              {micProblem && phase === "idle" && !typing && (
                <motion.div
                  key="mic"
                  role="alert"
                  className="pointer-events-auto surface-z3 rounded-[18px] p-3.5 w-[340px] max-md:w-full origin-bottom"
                  initial={{ opacity: 0, scale: 0.4, y: 40 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.5, y: 36 }}
                  transition={{ type: "spring", stiffness: 420, damping: 30, mass: 0.8 }}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className="w-9 h-9 shrink-0 rounded-full inline-flex items-center justify-center"
                      style={{ backgroundColor: "rgba(151, 205, 69, 0.18)", color: "#4A7F0E" }}
                    >
                      <Mic className="w-4 h-4" strokeWidth={1.75} />
                    </span>
                    <div className="flex-1 min-w-0 pt-0.5">
                      <p className="text-[14px] font-semibold leading-[18px] text-[var(--text-primary)]">
                        {micProblem === "ask"
                          ? "Let Orbit use your microphone"
                          : micProblem === "denied"
                            ? "Microphone is turned off for Orbit"
                            : "Voice needs a secure connection"}
                      </p>
                      <p className="mt-0.5 text-[12.5px] leading-[17px] text-[var(--text-secondary)]">
                        {micProblem === "ask"
                          ? "Orbit only listens while you hold the orb, or after a double tap."
                          : micProblem === "denied"
                            ? micSettingsSteps()
                            : "Open Orbit over https to talk to it. You can still type."}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMicProblem(null)}
                      aria-label="Close"
                      title="Close"
                      className="w-7 h-7 -mr-1 -mt-1 shrink-0 rounded-full inline-flex items-center justify-center text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                  <motion.div
                    className="mt-3 flex gap-2"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.08, duration: 0.18 }}
                  >
                    {micProblem === "ask" && (
                      <button
                        type="button"
                        onClick={() => void allowMic()}
                        className="flex-1 h-10 rounded-full inline-flex items-center justify-center gap-1.5 text-[14px] font-semibold text-white active:scale-[0.97] transition-transform cursor-pointer"
                        style={{ background: "linear-gradient(180deg, #7FB534 0%, #4A7F0E 100%)" }}
                      >
                        <Mic className="w-4 h-4" strokeWidth={1.75} />
                        Allow microphone
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={openTyping}
                      className={`h-10 px-4 rounded-full text-[14px] font-medium text-[var(--text-secondary)] bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:scale-[0.97] transition-transform cursor-pointer${micProblem === "ask" ? "" : " flex-1"}`}
                    >
                      Type instead
                    </button>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* A recording that didn't send: grows out of the orb with a retry. */}
            <AnimatePresence>
              {unsent?.open && phase === "idle" && !typing && (
                <motion.div
                  key="unsent"
                  role="alert"
                  className="pointer-events-auto surface-z3 rounded-[18px] p-3.5 w-[340px] max-md:w-full origin-bottom"
                  initial={{ opacity: 0, scale: 0.4, y: 40 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.5, y: 36 }}
                  transition={{ type: "spring", stiffness: 420, damping: 30, mass: 0.8 }}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className="w-9 h-9 shrink-0 rounded-full inline-flex items-center justify-center"
                      style={{ backgroundColor: "rgba(151, 205, 69, 0.18)", color: "#4A7F0E" }}
                    >
                      <WifiOff className="w-4 h-4" strokeWidth={1.75} />
                    </span>
                    <div className="flex-1 min-w-0 pt-0.5">
                      <p className="text-[14px] font-semibold leading-[18px] text-[var(--text-primary)]">Didn't go through</p>
                      <p className="mt-0.5 text-[12.5px] leading-[17px] text-[var(--text-secondary)]">
                        {unsent.reason} Your {clipLength(unsent.clip.seconds)} recording is saved on this device.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setUnsent({ ...unsent, open: false })}
                      aria-label="Later"
                      title="Later"
                      className="w-7 h-7 -mr-1 -mt-1 shrink-0 rounded-full inline-flex items-center justify-center text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                  <motion.div
                    className="mt-3 flex gap-2"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.08, duration: 0.18 }}
                  >
                    <button
                      type="button"
                      onClick={retryUnsent}
                      className="flex-1 h-10 rounded-full inline-flex items-center justify-center gap-1.5 text-[14px] font-semibold text-white active:scale-[0.97] transition-transform cursor-pointer"
                      style={{ background: "linear-gradient(180deg, #7FB534 0%, #4A7F0E 100%)" }}
                    >
                      <RotateCcw className="w-4 h-4" strokeWidth={1.75} />
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={discardUnsent}
                      className="h-10 px-4 rounded-full text-[14px] font-medium text-[var(--text-secondary)] bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:scale-[0.97] transition-transform cursor-pointer"
                    >
                      Discard
                    </button>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* The report on screen goes with the next command; the x leaves it out this once. */}
            <AnimatePresence>
              {attached && phase !== "thinking" && !micProblem && !unsent?.open && (
                <motion.div
                  key="report-chip"
                  className="pointer-events-auto h-6 max-md:h-8 max-w-[min(280px,calc(100vw-32px))] pl-2 pr-0.5 max-md:pl-2.5 inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12px] max-md:text-[13px] font-medium leading-none text-[var(--text-secondary)]"
                  title={`Orbit will work on #${attached.number} ${attached.title}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={SPRING}
                >
                  <span className="tabular-nums shrink-0">#{attached.number}</span>
                  <span className="truncate min-w-0">{attached.title}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setDetachedId(attached.id);
                      onDetach?.();
                      if (typing) inputRef.current?.focus();
                    }}
                    onPointerDown={(e) => e.preventDefault()}
                    aria-label={`Leave #${attached.number} out of this command`}
                    title="Leave it out of this command"
                    className="w-5 h-5 max-md:w-7 max-md:h-7 shrink-0 rounded-full inline-flex items-center justify-center text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Typing: a slim field above the orb (tap the orb once, or press /). Grows with longer text. */}
            <AnimatePresence>
              {typing && phase === "idle" && (
                <motion.form
                  key="type"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitText();
                  }}
                  // Files dropped on the box (screenshots, PDFs, logs) attach to the command.
                  onDragOver={(e) => {
                    if (!dragHasFiles(e.dataTransfer)) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                    setDragOver(true);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
                  }}
                  onDrop={(e) => {
                    setDragOver(false);
                    const files = filesFromTransfer(e.dataTransfer);
                    if (files.length === 0) return;
                    e.preventDefault();
                    addImages(files);
                  }}
                  className={`pointer-events-auto surface-z3 ${multiline || draft.images.length > 0 ? "rounded-[18px] max-md:rounded-[22px]" : "rounded-full"} min-h-11 max-md:min-h-12 py-1.5 w-[min(380px,calc(100vw-32px))] flex flex-col gap-1 pl-1.5 pr-1.5 transition-shadow ${dragOver ? "ring-2 ring-[var(--accent-primary)]" : ""}`}
                  initial={{ opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.97 }}
                  transition={SPRING}
                >
                  {/* Files ride along in one sideways row at the top; no row at all without them. */}
                  <ImageStrip images={draft.images} onRemove={draft.remove} className="pl-1.5 pr-1 pt-0.5" />
                  <div className="flex items-end gap-1">
                    <button
                      type="button"
                      data-haptic
                      aria-label="Attach files"
                      title="Attach files (or paste or drop)"
                      // Keeps the field focused, so the box doesn't close before the picker opens.
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => {
                        haptic("light");
                        picking.current = true;
                        fileInputRef.current?.click();
                      }}
                      className="w-8 h-8 max-md:w-9 max-md:h-9 shrink-0 rounded-full inline-flex items-center justify-center text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation transition-colors"
                    >
                      <Paperclip className="w-4 h-4 max-md:w-[18px] max-md:h-[18px]" strokeWidth={1.75} />
                    </button>
                    <textarea
                      ref={inputRef}
                      rows={1}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onFocus={() => {
                        picking.current = false;
                      }}
                      onPaste={(e) => {
                        const files = filesFromTransfer(e.clipboardData);
                        if (files.length === 0) return;
                        // Only files (or just their names): attach them and paste no text.
                        if (pasteIsOnlyFiles(e.clipboardData, files)) e.preventDefault();
                        addImages(files);
                      }}
                      onKeyDown={(e) => {
                        // Enter sends, Shift+Enter adds a line (not while an IME is composing).
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          submitText();
                          return;
                        }
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setTyping(false);
                          e.currentTarget.blur();
                        }
                      }}
                      onBlur={() => {
                        // Anything typed or attached keeps the box open; the file picker doesn't close it either.
                        if (picking.current || draft.hasContent) return;
                        setTyping(false);
                      }}
                      placeholder={placeholder ?? "tell orbit what to do"}
                      aria-label="Type a command"
                      enterKeyHint="send"
                      // 16px on phones: iOS Safari zooms the page into any focused field under 16px.
                      // The hint is smaller (13.5px, 13px on desktop) and stays on one line with an
                      // ellipsis. The 20px line and py-1.5 stay as is: the grow-with-text math above
                      // is measured in them; on phones mb-0.5 centres the 32px field on the 36px buttons.
                      className="flex-1 min-w-0 py-1.5 pl-0.5 max-md:mb-0.5 resize-none bg-transparent text-[14px] max-md:text-[16px] leading-5 text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] placeholder:text-[13.5px] md:placeholder:text-[13px] placeholder:leading-5 placeholder:whitespace-nowrap placeholder:overflow-hidden placeholder:text-ellipsis outline-none"
                    />
                    <button
                      type="submit"
                      data-haptic
                      aria-label={draft.uploading ? "Uploading files" : "Send"}
                      title={draft.uploading ? "Waiting for the files to upload" : "Send"}
                      disabled={!canSend}
                      className="w-8 h-8 max-md:w-9 max-md:h-9 shrink-0 rounded-full inline-flex items-center justify-center bg-[var(--accent-primary)] text-[var(--accent-contrast)] disabled:opacity-30 cursor-pointer disabled:cursor-default touch-manipulation active:scale-[0.94] transition-transform"
                    >
                      {draft.uploading ? (
                        <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
                      ) : (
                        <ArrowUp className="w-4 h-4" strokeWidth={1.75} />
                      )}
                    </button>
                  </div>
                </motion.form>
              )}
            </AnimatePresence>

            {/* What's been heard so far, newest words last. */}
            <AnimatePresence>
              {phase !== "idle" && liveText && !typing && (
                <motion.p
                  key="live"
                  aria-live="polite"
                  className="pointer-events-none surface-z3 rounded-[14px] px-3 py-1.5 max-w-[min(360px,calc(100vw-32px))] text-[13px] leading-[18px] line-clamp-2 max-md:text-right"
                  style={{ color: phase === "thinking" ? "var(--text-secondary)" : "var(--text-primary)" }}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={SPRING}
                >
                  {captionTail(liveText)}
                </motion.p>
              )}
            </AnimatePresence>

            {/* Status: timer and what will send it, or "working on it". */}
            <AnimatePresence>
              {status && (
                <motion.div
                  key="status"
                  className="pointer-events-auto surface-z3 rounded-full h-8 max-md:h-10 pl-3 max-md:pl-3.5 pr-1 flex items-center gap-1.5 text-[12.5px] max-md:text-[13.5px] tabular-nums text-[var(--text-secondary)]"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={SPRING}
                  role="status"
                >
                  {status}
                  <button
                    type="button"
                    onClick={cancel}
                    aria-label="Cancel"
                    title="Cancel (Esc)"
                    className="w-6 h-6 max-md:w-8 max-md:h-8 rounded-full inline-flex items-center justify-center text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation"
                  >
                    {phase === "thinking" ? (
                      <Square className="w-2.5 h-2.5" strokeWidth={1.75} />
                    ) : (
                      <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="relative pointer-events-auto flex">
            <motion.button
              type="button"
              aria-label={
                phase === "listening"
                  ? mode === "hold"
                    ? "Listening. Release to send"
                    : "Listening. Tap to send"
                  : "Hold to talk to Orbit. Double-tap for hands-free, tap to type"
              }
              title="Hold to talk · double-tap hands-free · tap to type (V)"
              data-haptic
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onContextMenu={(e) => e.preventDefault()}
              onKeyDown={(e) => {
                // Keyboard users: Enter or Space toggles hands-free.
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                if (phase === "listening") void finishListening();
                else if (phase === "idle") startListening("handsfree");
              }}
              animate={{ scale: orbScale }}
              transition={SPRING}
              className="pointer-events-auto relative w-[60px] h-[60px] md:w-10 md:h-10 rounded-full cursor-pointer select-none touch-none [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] md:drop-shadow-[0_6px_14px_rgba(73,126,13,0.35)]"
            >
              <motion.span
                className="absolute inset-0 max-md:inset-[2px] block rounded-full max-md:drop-shadow-[0_4px_10px_rgba(73,126,13,0.32)]"
                style={{ scale: voiceScale }}
              >
                <OrbitOrb phase={phase} />
              </motion.span>
            </motion.button>
              {/* An unsent recording is waiting: a small badge brings the retry card back. */}
              <AnimatePresence>
                {unsent && !unsent.open && phase === "idle" && (
                  <motion.button
                    type="button"
                    key="unsent-badge"
                    onClick={() => setUnsent({ ...unsent, open: true })}
                    aria-label="A recording didn't send. Show retry"
                    title="A recording didn't send"
                    className="absolute -top-1 -right-1 w-5 h-5 max-md:w-6 max-md:h-6 rounded-full inline-flex items-center justify-center bg-[var(--p2-high)] text-white ring-2 ring-[var(--bg-surface)] cursor-pointer touch-manipulation after:absolute after:-inset-2 after:content-['']"
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    exit={{ scale: 0 }}
                    transition={SPRING}
                  >
                    <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </motion.button>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      )}
    </>
  );
}
