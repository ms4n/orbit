import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, Mic, Square, X } from "../../components/ui/Icon";
import { Kbd } from "../../components/ui";
import { sendCommand, sendVoice, type AssistantResult } from "./api";
import { useRecorder } from "./useRecorder";
import { Waveform } from "./Waveform";

type Phase = "idle" | "listening" | "thinking";
type Bubble = { kind: "reply" | "error"; text: string; transcript?: string } | null;

const SPRING = { type: "spring", stiffness: 520, damping: 42, mass: 0.8 } as const;

interface VoiceDockProps {
  /** Called after the assistant changed something, so the app can refresh. */
  onApplied: (result: AssistantResult) => void;
  /** Hide while other bottom UI (bulk actions, mobile sheet) is showing. */
  hidden?: boolean;
  /** False while a modal is open, so V and / don't fire behind it. */
  shortcutsEnabled?: boolean;
}

export function VoiceDock({ onApplied, hidden, shortcutsEnabled = true }: VoiceDockProps) {
  const recorder = useRecorder();
  const [phase, setPhase] = useState<Phase>("idle");
  const [text, setText] = useState("");
  const [bubble, setBubble] = useState<Bubble>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bubbleTimer = useRef<number | null>(null);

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

  const startListening = useCallback(async () => {
    if (phase !== "idle") return;
    try {
      await recorder.start();
      setPhase("listening");
      showBubble(null);
    } catch {
      showBubble({ kind: "error", text: "microphone access is blocked, you can still type below" }, 8000);
    }
  }, [phase, recorder, showBubble]);

  const finishListening = useCallback(async () => {
    const audio = await recorder.stop();
    if (!audio) {
      setPhase("idle");
      showBubble({ kind: "error", text: "didn't catch that, try again" }, 4000);
      return;
    }
    await run((signal) => sendVoice(audio, signal));
  }, [recorder, run, showBubble]);

  const cancel = useCallback(() => {
    if (phase === "listening") recorder.cancel();
    abortRef.current?.abort();
    setPhase("idle");
  }, [phase, recorder]);

  const submitText = useCallback(() => {
    const value = text.trim();
    if (!value || phase !== "idle") return;
    setText("");
    void run((signal) => sendCommand(value, signal));
  }, [phase, run, text]);

  // V to talk (again to send), / to type, Esc to cancel
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (hidden) return;
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);

      if (phase === "listening") {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          cancel();
        } else if (e.key === "Enter" || (!typing && e.key.toLowerCase() === "v")) {
          e.preventDefault();
          e.stopImmediatePropagation();
          void finishListening();
        }
        return;
      }
      if (!shortcutsEnabled || typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === "v" && phase === "idle") {
        e.preventDefault();
        e.stopImmediatePropagation();
        void startListening();
      } else if (e.key === "/") {
        e.preventDefault();
        e.stopImmediatePropagation();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [cancel, finishListening, hidden, phase, shortcutsEnabled, startListening]);

  const mins = Math.floor(recorder.elapsed / 60);
  const secs = String(recorder.elapsed % 60).padStart(2, "0");

  return (
    <AnimatePresence>
      {!hidden && (
        <motion.div
          key="dock"
          className="fixed z-40 left-1/2 bottom-[calc(env(safe-area-inset-bottom)+76px)] md:bottom-5 flex flex-col items-center gap-2 pointer-events-none"
          style={{ x: "-50%" }}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          transition={SPRING}
        >
          <AnimatePresence>
            {bubble && (
              <motion.button
                type="button"
                key={bubble.text}
                onClick={() => showBubble(null)}
                className="pointer-events-auto surface-z3 rounded-[14px] px-3.5 py-2.5 max-w-[min(420px,calc(100vw-24px))] text-left cursor-pointer"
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

          <motion.div
            layout
            transition={SPRING}
            className="relative pointer-events-auto surface-z3 rounded-full h-12 w-[min(420px,calc(100vw-24px))] flex items-center gap-2 pl-1.5 pr-1.5"
          >
            <AnimatePresence mode="popLayout" initial={false}>
              {phase === "listening" ? (
                <motion.div
                  key="listening"
                  className="flex-1 flex items-center gap-3 pl-1"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.12 }}
                >
                  <button
                    type="button"
                    onClick={cancel}
                    aria-label="Cancel"
                    className="w-8 h-8 shrink-0 rounded-full inline-flex items-center justify-center text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                  <div className="flex-1 flex items-center justify-center gap-3">
                    <Waveform level={recorder.level} mode="live" />
                    <span className="orbit-meta tabular-nums text-[var(--text-tertiary)] w-8">
                      {mins}:{secs}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void finishListening()}
                    aria-label="Send"
                    title="Send (V or Enter)"
                    className="w-9 h-9 shrink-0 rounded-full inline-flex items-center justify-center bg-[var(--accent-primary)] text-[var(--accent-contrast)] active:scale-95 transition-transform cursor-pointer"
                  >
                    <ArrowUp className="w-4 h-4" strokeWidth={2} />
                  </button>
                </motion.div>
              ) : phase === "thinking" ? (
                <motion.div
                  key="thinking"
                  className="flex-1 flex items-center justify-center gap-3"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.12 }}
                >
                  <Waveform level={recorder.level} mode="thinking" />
                  <span className="text-[13px] text-[var(--text-tertiary)]">working on it</span>
                  <button
                    type="button"
                    onClick={cancel}
                    aria-label="Cancel"
                    className="absolute right-1.5 w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <Square className="w-3 h-3" strokeWidth={2} />
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="idle"
                  className="flex-1 flex items-center gap-2"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.12 }}
                >
                  <button
                    type="button"
                    onClick={() => void startListening()}
                    aria-label="Speak a command"
                    title="Speak (V)"
                    className="w-9 h-9 shrink-0 rounded-full inline-flex items-center justify-center bg-[var(--accent-primary)] text-[var(--accent-contrast)] active:scale-95 transition-transform cursor-pointer"
                  >
                    <Mic className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                  <input
                    ref={inputRef}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        submitText();
                      } else if (e.key === "Escape") {
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder="tell orbit what to do"
                    aria-label="Type a command"
                    className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
                  />
                  {text.trim() ? (
                    <button
                      type="button"
                      onClick={submitText}
                      aria-label="Send"
                      className="w-8 h-8 shrink-0 rounded-full inline-flex items-center justify-center bg-[var(--bg-active)] text-[var(--text-primary)] cursor-pointer"
                    >
                      <ArrowUp className="w-4 h-4" strokeWidth={2} />
                    </button>
                  ) : (
                    <span className="hidden sm:flex items-center gap-1 pr-2 orbit-meta text-[var(--text-tertiary)]">
                      <Kbd>V</Kbd> talk
                    </span>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
