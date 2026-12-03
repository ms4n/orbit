import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useTransform } from "motion/react";
import { ArrowUp, Square, X } from "../../components/ui/Icon";
import { sendCommand, sendVoice, type AssistantResult } from "./api";
import { OrbitOrb } from "./OrbitOrb";
import { useRecorder } from "./useRecorder";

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

interface VoiceDockProps {
  /** Called after the assistant changed something, so the app can refresh. */
  onApplied: (result: AssistantResult) => void;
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
export function VoiceDock({ onApplied, hidden, shortcutsEnabled = true }: VoiceDockProps) {
  const recorder = useRecorder();
  const [phase, setPhase] = useState<Phase>("idle");
  const [mode, setMode] = useState<Mode>("hold");
  const [pressed, setPressed] = useState(false);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState("");
  const [bubble, setBubble] = useState<Bubble>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bubbleTimer = useRef<number | null>(null);
  const holdTimer = useRef<number | null>(null);
  const tapTimer = useRef<number | null>(null);
  const lastTap = useRef(0);
  const startPromise = useRef<Promise<boolean> | null>(null);
  const keyDownAt = useRef(0);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  // The orb swells a little with your voice.
  const voiceScale = useTransform(recorder.level, (v) => 1 + v * 0.14);

  const showBubble = useCallback((b: Bubble, ms = 6000) => {
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current);
    setBubble(b);
    if (b) bubbleTimer.current = window.setTimeout(() => setBubble(null), ms);
  }, []);

  const run = useCallback(
    async (request: (signal: AbortSignal) => Promise<AssistantResult>) => {
      setPhase("thinking");
      showBubble(null);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const result = await request(ctrl.signal);
        if (result.actions.length) onApplied(result);
        showBubble({ kind: "reply", text: result.reply, transcript: result.transcript });
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          showBubble({ kind: "error", text: (err as Error).message || "something went wrong" }, 8000);
        }
      } finally {
        abortRef.current = null;
        setPhase("idle");
      }
    },
    [onApplied, showBubble]
  );

  const startListening = useCallback(
    (how: Mode) => {
      if (phaseRef.current !== "idle" || startPromise.current) return;
      setMode(how);
      setTyping(false);
      showBubble(null);
      const p = recorder
        .start()
        .then(() => {
          setPhase("listening");
          return true;
        })
        .catch(() => {
          showBubble({ kind: "error", text: "microphone access is blocked, tap the orb to type instead" }, 8000);
          return false;
        })
        .finally(() => {
          startPromise.current = null;
        });
      startPromise.current = p;
    },
    [recorder, showBubble]
  );

  const finishListening = useCallback(async () => {
    // Released before the mic was ready: wait for it, then stop.
    if (startPromise.current && !(await startPromise.current)) return;
    const audio = await recorder.stop();
    if (!audio) {
      setPhase("idle");
      showBubble({ kind: "error", text: "didn't catch that, hold a little longer" }, 4000);
      return;
    }
    await run((signal) => sendVoice(audio, signal));
  }, [recorder, run, showBubble]);

  const cancel = useCallback(() => {
    if (phaseRef.current === "listening" || startPromise.current) recorder.cancel();
    abortRef.current?.abort();
    startPromise.current = null;
    setPhase("idle");
  }, [recorder]);

  const openTyping = useCallback(() => {
    setTyping(true);
    showBubble(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [showBubble]);

  const submitText = useCallback(() => {
    const value = text.trim();
    if (!value || phase !== "idle") return;
    setText("");
    setTyping(false);
    void run((signal) => sendCommand(value, signal));
  }, [phase, run, text]);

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
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta || !active) return;
    const previous = meta.getAttribute("content");
    meta.setAttribute("content", LISTEN_COLOR);
    return () => {
      if (previous) meta.setAttribute("content", previous);
    };
  }, [active]);

  const mins = Math.floor(recorder.elapsed / 60);
  const secs = String(recorder.elapsed % 60).padStart(2, "0");
  const held = phase === "listening" && mode === "hold";
  const orbScale = pressed || held ? 1.22 : phase === "listening" ? 1.12 : 1;

  const status =
    phase === "listening"
      ? `${mins}:${secs} · ${mode === "hold" ? "release to send" : "tap to send"}`
      : phase === "thinking"
        ? "working on it"
        : null;

  return (
    <>
      <div className="voice-frame" data-active={active} data-phase={phase} aria-hidden="true">
        <div />
      </div>

      <AnimatePresence>
        {!hidden && (
          <motion.div
            key="dock"
            className="fixed z-40 left-1/2 bottom-[calc(env(safe-area-inset-bottom)+76px)] md:bottom-5 flex flex-col items-center gap-2.5 pointer-events-none"
            style={{ x: "-50%" }}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={SPRING}
          >
            <AnimatePresence>
              {bubble && !typing && (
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

            {/* Typing: a slim field above the orb (tap the orb once, or press /). */}
            <AnimatePresence>
              {typing && phase === "idle" && (
                <motion.form
                  key="type"
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitText();
                  }}
                  className="pointer-events-auto surface-z3 rounded-full h-11 w-[min(380px,calc(100vw-32px))] flex items-center gap-2 pl-4 pr-1.5"
                  initial={{ opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.97 }}
                  transition={SPRING}
                >
                  <input
                    ref={inputRef}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        setTyping(false);
                        e.currentTarget.blur();
                      }
                    }}
                    onBlur={() => {
                      if (!text.trim()) setTyping(false);
                    }}
                    placeholder="tell orbit what to do"
                    aria-label="Type a command"
                    className="flex-1 min-w-0 bg-transparent text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
                  />
                  <button
                    type="submit"
                    aria-label="Send"
                    disabled={!text.trim()}
                    className="w-8 h-8 shrink-0 rounded-full inline-flex items-center justify-center bg-[var(--accent-primary)] text-[var(--accent-contrast)] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                  >
                    <ArrowUp className="w-4 h-4" strokeWidth={2} />
                  </button>
                </motion.form>
              )}
            </AnimatePresence>

            {/* Status: timer and what will send it, or "working on it". */}
            <AnimatePresence>
              {status && (
                <motion.div
                  key="status"
                  className="pointer-events-auto surface-z3 rounded-full h-8 pl-3 pr-1 flex items-center gap-1.5 text-[12.5px] tabular-nums text-[var(--text-secondary)]"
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
                    className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {phase === "thinking" ? (
                      <Square className="w-2.5 h-2.5" strokeWidth={2.25} />
                    ) : (
                      <X className="w-3.5 h-3.5" strokeWidth={2} />
                    )}
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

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
              className="pointer-events-auto relative w-14 h-14 md:w-12 md:h-12 rounded-full cursor-pointer select-none touch-none [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent] drop-shadow-[0_6px_14px_rgba(73,126,13,0.35)]"
            >
              <motion.span className="block w-full h-full" style={{ scale: voiceScale }}>
                <OrbitOrb phase={phase} />
              </motion.span>
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
