import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useMotionValueEvent, useReducedMotion, useSpring, useTransform } from "motion/react";
import { haptic } from "../../lib/haptics";
import { overrideThemeColor } from "../../lib/themeColor";
import { ArrowUp, Loader2, Mic, Paperclip, RotateCcw, WifiOff, X } from "../../components/ui/Icon";
import { ImageStrip, MAX_IMAGES, dragHasFiles, filesFromTransfer, pasteIsOnlyFiles, useImageDraft } from "../../components/ImageAttachments";
import { reportsApi } from "../../lib/reportsApi";
import { sendCommand, sendVoice, type AssistantAttachment, type AssistantResult } from "./api";
import { classifyMicError, micSettingsSteps, requestMic, type MicProblem } from "./micPermission";
import { OrbitOrb } from "./OrbitOrb";
import { useLiveTranscriber } from "./useLiveTranscriber";
import { useRecorder } from "./useRecorder";
import { deleteClip, listClips, saveClip, type SavedClip } from "./voiceBackup";

type Phase = "idle" | "listening" | "thinking";
/**
 * How the current recording started: held (release sends, no box), or in the
 * typing box ("compose"), where the words stream into the text as you speak.
 */
type Mode = "hold" | "compose";
type Bubble = { kind: "reply" | "error" | "hint"; text: string; transcript?: string } | null;

const SPRING = { type: "spring", stiffness: 520, damping: 34, mass: 0.7 } as const;
/** Press longer than this and it is a hold, not a tap. */
const HOLD_MS = 180;
/** Holding V longer than this sends on release; a quick press leaves the mic on in the box. */
const KEY_HOLD_MS = 350;
const LISTEN_COLOR = "#97CD45";
/** A recording stops by itself at this length (see useRecorder). */
const MAX_SECONDS = 60;
/** In the box, the time shows from here on, so the one-minute stop isn't a surprise. */
const LIMIT_WARN_SECONDS = 50;
/** The typing box: one line at rest, grows to this many before it scrolls. */
const TYPE_LINE_PX = 20;
const TYPE_MAX_LINES = 8;
/** The textarea's py-1.5, top and bottom: scrollHeight and its border-box height include it. */
const TYPE_PAD_Y_PX = 12;
/**
 * The one-line pill's horizontal gaps that aren't buttons: gap-0.5 on each side
 * of the field and gap-2.5 between the mic and send. Kept in step with the
 * classes below, so the field's one-line width can be worked out in either layout.
 */
const PILL_GAPS_PX = 2 + 2 + 10;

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
    ? sendCommand(clip.transcript, signal, `live:${clip.id}`, clip.account, clip.reportId, undefined, clip.reportProjectId, clip.activeTeam)
    : sendVoice(clip.blob, signal, clip.id, clip.account, clip.reportId, clip.reportProjectId, clip.activeTeam);

/** The last words of a live transcript, so the newest text is what shows. */
function captionTail(text: string, max = 96): string {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  const space = cut.indexOf(" ");
  return `…${space > 0 && space < 24 ? cut.slice(space + 1) : cut}`;
}

const clipLength = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);

/** Live words joined onto what was already in the box, with one space between. */
function joinDictation(base: string, live: string): string {
  if (!live) return base;
  if (!base || /\s$/.test(base)) return base + live;
  return `${base} ${live}`;
}

/**
 * The live transcript after the words the box already holds. `seen` is the
 * live text at the user's last edit inside it; the words are counted rather
 * than matched, since the transcriber revises case and punctuation as it goes.
 */
const liveAfter = (live: string, seen: string) => words(live).slice(words(seen).length).join(" ");

/** Phones and tablets: focusing the box there opens the on-screen keyboard over half the screen. */
const isTouch = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;

const toAttachments = (files: { url: string; name: string; contentType?: string }[]): AssistantAttachment[] | undefined =>
  files.length
    ? files.map(({ url, name, contentType }) => ({ url, name, contentType: contentType || "application/octet-stream" }))
    : undefined;

/**
 * Speaking into the box. `base` is the text before the live words (the
 * user's own typing included), `seen` the live text already in `base`, and
 * `heard` the latest live text, kept for when the transcriber is cleared.
 */
type Dictation = { on: boolean; base: string; seen: string; heard: string };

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
  /** The report project workspace currently open on screen, if any. */
  reportProjectId?: string | null;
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
 * - Tap the orb (or V) to open the box with the mic on: your words stream into
 *   the text as you speak, and you can type, paste or attach files meanwhile.
 *   Tap the orb again (or send, or Enter) to send; the mic button stops it.
 * - Hold the orb to talk without the box, release to send. It grows while held.
 * - Press / to type with the mic off.
 * While listening or working, the bottom of the screen glows green.
 */
export function VoiceDock({
  ref,
  onApplied,
  onSettled,
  attachedReport,
  reportProjectId,
  onDetach,
  activeTeam,
  placeholder,
  container,
  hidden,
  shortcutsEnabled = true,
}: VoiceDockProps) {
  const recorder = useRecorder(MAX_SECONDS);
  const { liveText, start: startLive, finish: finishLive, cancel: cancelLive } = useLiveTranscriber();
  const [phase, setPhase] = useState<Phase>("idle");
  const [mode, setMode] = useState<Mode>("hold");
  const [pressed, setPressed] = useState(false);
  const [typing, setTyping] = useState(false);
  const [bubble, setBubble] = useState<Bubble>(null);
  /** Why the mic couldn't open, when the user can do something about it. */
  const [micProblem, setMicProblem] = useState<MicProblem | null>(null);
  const [unsent, setUnsent] = useState<Unsent | null>(null);
  /** The mic is being opened (the browser may be asking for it). */
  const [opening, setOpening] = useState(false);
  /** The mic was stopped in the box and its last words are being written in. */
  const [committing, setCommitting] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** The attach, mic and send buttons: their widths give the field's one-line width. */
  const clipRef = useRef<HTMLButtonElement>(null);
  const micRef = useRef<HTMLButtonElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  const [multiline, setMultiline] = useState(false);
  /** The report taken off with the chip's x, for the next command only. */
  const [detachedId, setDetachedId] = useState<string | null>(null);
  const attached = attachedReport && attachedReport.id !== detachedId ? attachedReport : null;
  const attachedRef = useRef(attached);
  attachedRef.current = attached;
  const activeTeamRef = useRef(activeTeam);
  activeTeamRef.current = activeTeam;
  const reportProjectIdRef = useRef(reportProjectId ?? undefined);
  reportProjectIdRef.current = reportProjectId ?? undefined;
  const abortRef = useRef<AbortController | null>(null);
  const bubbleTimer = useRef<number | null>(null);
  const holdTimer = useRef<number | null>(null);
  const startPromise = useRef<Promise<boolean> | null>(null);
  const keyDownAt = useRef(0);
  /** True from stopping the mic until its words are handled, so it can't be stopped or sent twice. */
  const finishing = useRef(false);
  /** Bumped by cancel, so a send still being prepared knows to stop. */
  const generation = useRef(0);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const liveTextRef = useRef(liveText);
  liveTextRef.current = liveText;
  const dictation = useRef<Dictation>({ on: false, base: "", seen: "", heard: "" });
  /** The caret to put back after live words land while the user edits earlier text. */
  const keepSelection = useRef<[number, number] | null>(null);
  const reduceMotion = useReducedMotion();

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
  /** The draft as it is now, for the steps that run after an await. */
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const textRef = useRef(text);
  textRef.current = text;
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** The file picker is open: the field's blur then doesn't close the box. */
  const picking = useRef(false);
  const [dragOver, setDragOver] = useState(false);

  /** Focuses the box. Unless `always`, not on touch screens, so speaking doesn't bring up the keyboard. */
  const focusInput = useCallback((always = false) => {
    if (!always && isTouch()) return;
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const addImages = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      draftRef.current.addFiles(files);
      setTyping(true);
      // While listening on a phone, the keyboard stays down: the words keep streaming in.
      focusInput(!dictation.current.on);
    },
    [focusInput]
  );

  // Speaking into the box: the live words follow what was there, and the
  // user's own edits (typed while it listens) are kept.
  useEffect(() => {
    const d = dictation.current;
    if (!d.on) return;
    if (liveText) d.heard = liveText;
    const next = joinDictation(d.base, liveAfter(liveText, d.seen));
    if (next === textRef.current) return;
    const el = inputRef.current;
    // Editing earlier text while words arrive: the caret stays where it is.
    if (el && document.activeElement === el && el.selectionEnd < el.value.length) {
      keepSelection.current = [el.selectionStart, el.selectionEnd];
    }
    setText(next);
  }, [liveText, setText]);

  /** The user changed the box: in the middle of dictation, rebase the live words on their edit. */
  const onTextChange = (value: string) => {
    const d = dictation.current;
    if (d.on) {
      const live = liveAfter(liveTextRef.current, d.seen);
      if (value.endsWith(live)) {
        // Edited before the live words: those still follow.
        d.base = value.slice(0, value.length - live.length);
      } else {
        // Edited the live words themselves (or typed after them): keep the edit as is,
        // and only words spoken from now on are added after it.
        d.base = value;
        d.seen = liveTextRef.current;
      }
    }
    setText(value);
  };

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
      if (phaseRef.current !== "idle" || startPromise.current || finishing.current) return;
      haptic("medium");
      setMode(how);
      modeRef.current = how;
      setUnsent((cur) => (cur ? { ...cur, open: false } : cur));
      showBubble(null);
      setMicProblem(null);
      const gen = generation.current;
      if (how === "compose") {
        // The words go after whatever is in the box already.
        dictation.current = { on: true, base: textRef.current, seen: "", heard: "" };
        setTyping(true);
        focusInput();
      }
      // Called straight from the tap, so iOS and installed apps let the mic open.
      const stream = recorder.start();
      // Words are transcribed while you speak; if this can't connect, the recording is uploaded instead.
      startLive(stream);
      setOpening(true);
      const p = stream
        .then(() => {
          // Cancelled while the mic was opening.
          if (gen !== generation.current) {
            recorder.cancel();
            return false;
          }
          setPhase("listening");
          return true;
        })
        .catch(async (err) => {
          dictation.current.on = false;
          cancelLive();
          const problem = await classifyMicError(err);
          if (problem === "missing") showBubble({ kind: "error", text: "no microphone found on this device" }, 6000);
          else if (problem === "busy") showBubble({ kind: "error", text: "another app is using the microphone" }, 6000);
          // The box stays open, so you can still type while the card explains.
          else setMicProblem(problem);
          return false;
        })
        .finally(() => {
          startPromise.current = null;
          setOpening(false);
        });
      startPromise.current = p;
    },
    [cancelLive, focusInput, recorder, showBubble, startLive]
  );

  /**
   * Saves a recording on this device, then sends it (as text when it was
   * transcribed live). It stays saved until it goes through, so a bad
   * connection can't lose it.
   */
  const sendRecording = useCallback(
    async (audio: Blob, seconds: number, transcript: Promise<string | null> | null, gen: number): Promise<Outcome> => {
      setPhase("thinking");
      const clip: SavedClip = {
        id: crypto.randomUUID(),
        blob: audio,
        seconds: Math.max(1, seconds),
        createdAt: Date.now(),
        reportId: attachedRef.current?.id,
        reportProjectId: reportProjectIdRef.current,
        activeTeam: activeTeamRef.current,
      };
      await saveClip(clip).catch(() => {});
      setUnsent(null);
      const text = await transcript;
      if (gen !== generation.current) {
        // Cancelled while the last words were coming in.
        void deleteClip(clip.id).catch(() => {});
        return "cancelled";
      }
      if (text) {
        clip.transcript = text;
        await saveClip(clip).catch(() => {});
      }
      if (!navigator.onLine) {
        cancelLive();
        setPhase("idle");
        setUnsent({ clip, reason: "You're offline.", open: true });
        return "error";
      }
      return run(sendClip(clip), clip);
    },
    [cancelLive, run]
  );

  /** Releasing a hold: sends what was said. */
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
      await sendRecording(audio, seconds, transcript, gen);
    } finally {
      finishing.current = false;
    }
  }, [cancelLive, finishLive, recorder, sendRecording, showBubble]);

  /**
   * Stops the mic in the box without sending: the last words are written in
   * and the box stays open to edit. If live transcription dropped, the
   * recording is transcribed instead, so nothing said is lost.
   */
  const stopVoice = useCallback(
    async ({ focus = true, closeIfEmpty = false, hint }: { focus?: boolean; closeIfEmpty?: boolean; hint?: string } = {}) => {
      if (finishing.current) return;
      finishing.current = true;
      haptic("light");
      const gen = generation.current;
      try {
        if (startPromise.current && !(await startPromise.current)) return;
        const seconds = recorder.elapsed;
        const final = finishLive();
        const audio = await recorder.stop();
        setPhase("idle");
        setCommitting(true);
        let spoken = await final;
        if (gen !== generation.current) return;
        const d = dictation.current;
        // Live transcription failed: transcribe the recording (skipped for a silent blip).
        if (spoken === null && audio && (seconds >= 1 || d.heard.trim())) {
          try {
            spoken = await reportsApi.transcribe(audio);
          } catch (err) {
            showBubble({ kind: "error", text: `Couldn't transcribe all of that. ${failureReason(err)} What was heard is in the box.` }, 8000);
          }
          if (gen !== generation.current) return;
        }
        d.on = false;
        const merged = joinDictation(d.base, liveAfter(spoken ?? d.heard, d.seen));
        cancelLive();
        setText(merged);
        if (closeIfEmpty && !merged.trim() && draftRef.current.images.length === 0) setTyping(false);
        else if (focus) focusInput(true);
        if (hint) showBubble({ kind: "hint", text: hint }, 5000);
      } finally {
        finishing.current = false;
        setCommitting(false);
      }
    },
    [cancelLive, finishLive, focusInput, recorder, setText, showBubble]
  );

  /**
   * Sends the typed command with its files. The draft stays until the
   * command worked: a failure or a cancel brings the box back exactly as it
   * was, with the same report attached, ready to retry.
   */
  const submitText = useCallback(async () => {
    const d = draftRef.current;
    const value = d.text.trim();
    const images = d.ready;
    if ((!value && images.length === 0) || d.uploading || phaseRef.current !== "idle" || finishing.current) return;
    setTyping(false);
    const reportId = attachedRef.current?.id;
    const projectId = reportProjectIdRef.current;
    const team = activeTeamRef.current;
    const outcome = await run((signal) => sendCommand(value, signal, undefined, undefined, reportId, toAttachments(images), projectId, team));
    if (outcome === "ok") {
      draftRef.current.clear();
      return;
    }
    setTyping(true);
    focusInput(true);
  }, [focusInput, run]);

  /**
   * Sends the box while the mic is on: the spoken words, what was typed
   * around them and the files, as one command. A failure or cancel brings
   * the box back with all of it, ready to retry.
   */
  const sendCompose = useCallback(async () => {
    if (phaseRef.current !== "listening" && !startPromise.current) return submitText();
    if (finishing.current) return;
    if (draftRef.current.uploading) {
      showBubble({ kind: "hint", text: "Waiting for your files to upload." }, 4000);
      return;
    }
    finishing.current = true;
    haptic("light");
    const gen = generation.current;
    try {
      if (startPromise.current && !(await startPromise.current)) return;
      const seconds = recorder.elapsed;
      const final = finishLive();
      const audio = await recorder.stop();
      setTyping(false);
      setPhase("thinking");
      const spoken = await final;
      const d = dictation.current;
      d.on = false;
      if (gen !== generation.current) {
        // Stopped while the last words came in: everything goes back in the box.
        setText(joinDictation(d.base, liveAfter(spoken ?? d.heard, d.seen)));
        setTyping(true);
        return;
      }
      const images = draftRef.current.ready;
      const attachments = toAttachments(images);
      const reportId = attachedRef.current?.id;
      const projectId = reportProjectIdRef.current;
      let outcome: Outcome;
      if (spoken !== null || !audio) {
        const value = joinDictation(d.base, liveAfter(spoken ?? d.heard, d.seen)).trim();
        if (!value && images.length === 0) {
          cancelLive();
          setPhase("idle");
          setText(d.base);
          showBubble({ kind: "hint", text: "didn't catch that" }, 4000);
          return;
        }
        setText(value);
        outcome = await run((signal) => sendCommand(value, signal, undefined, undefined, reportId, attachments, projectId, activeTeamRef.current));
      } else if (images.length > 0 || d.base.trim()) {
        // Live transcription dropped, with typed text or files: transcribe the recording and send it all together.
        setText(joinDictation(d.base, liveAfter(d.heard, d.seen)));
        outcome = await run(async (signal) => {
          const heard = await reportsApi.transcribe(audio, signal);
          const value = joinDictation(d.base, liveAfter(heard, d.seen)).trim();
          setText(value);
          return sendCommand(value, signal, undefined, undefined, reportId, attachments, projectId, activeTeamRef.current);
        });
      } else {
        // Only spoken, and live transcription dropped: the saved-recording path, safe offline.
        setText(d.base);
        if ((await sendRecording(audio, seconds, null, gen)) === "ok") draftRef.current.clear();
        return;
      }
      if (outcome === "ok") {
        draftRef.current.clear();
        return;
      }
      setTyping(true);
      focusInput(true);
    } finally {
      finishing.current = false;
    }
  }, [cancelLive, finishLive, focusInput, recorder, run, sendRecording, setText, showBubble, submitText]);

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
    dictation.current.on = false;
    if (phaseRef.current === "listening" || startPromise.current) recorder.cancel();
    cancelLive();
    abortRef.current?.abort();
    startPromise.current = null;
    setPhase("idle");
  }, [cancelLive, recorder]);

  /** Tapping the orb while the box listens: sends, or closes it if nothing was said, typed or attached. */
  const orbTapWhileListening = () => {
    const d = draftRef.current;
    const something = liveTextRef.current.trim() || d.text.trim() || d.images.length > 0 || recorder.elapsed >= 1;
    if (!something) {
      cancel();
      setText(dictation.current.base);
      setTyping(false);
      return;
    }
    if (d.uploading) {
      void stopVoice({ focus: false, hint: "Waiting for your files to upload. Send once they're in." });
      return;
    }
    void sendCompose();
  };

  // The recorder stops itself at one minute and drops that audio: stop a moment
  // before, so nothing is lost, and never stay "listening" once the mic is gone.
  useEffect(() => {
    if (phase !== "listening" || finishing.current) return;
    const ended = !recorder.recording;
    if (!ended && recorder.elapsed < MAX_SECONDS - 1) return;
    if (mode === "hold") void finishListening();
    else
      void stopVoice({
        focus: false,
        hint: ended ? "The mic stopped. Tap the mic to keep talking." : "That's a minute. Tap the mic to keep talking.",
      });
  }, [finishListening, mode, phase, recorder.elapsed, recorder.recording, stopVoice]);

  const openTyping = useCallback(() => {
    setTyping(true);
    showBubble(null);
    setMicProblem(null);
    focusInput(true);
  }, [focusInput, showBubble]);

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

  /** The box is the taller card: text on top, the buttons in a bar below it. */
  const expanded = multiline || draft.images.length > 0;

  // Grow with the text: one line at rest, up to TYPE_MAX_LINES, then scroll.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < TYPE_LINE_PX;
    el.style.height = "auto";
    // Whether the text needs more than one line is always measured at the
    // one-line pill's field width, whichever layout shows now. The card's field
    // is wider, so measuring it there would let a line that wraps in the pill
    // fit in the card, flip back to the pill, wrap again, and so on. Measured
    // one way, the layout can't bounce between the two.
    const row = el.parentElement;
    const buttons = (clipRef.current?.offsetWidth ?? 0) + (micRef.current?.offsetWidth ?? 0) + (sendRef.current?.offsetWidth ?? 0);
    const pillWidth = row ? row.clientWidth - buttons - PILL_GAPS_PX : 0;
    let wraps = el.scrollHeight - TYPE_PAD_Y_PX > TYPE_LINE_PX * 1.5;
    if (pillWidth > 0 && Math.abs(pillWidth - el.offsetWidth) > 0.5) {
      el.style.width = `${pillWidth}px`;
      wraps = el.scrollHeight - TYPE_PAD_Y_PX > TYPE_LINE_PX * 1.5;
      el.style.width = "";
    }
    setMultiline(wraps);
    const max = TYPE_LINE_PX * TYPE_MAX_LINES + TYPE_PAD_Y_PX;
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
    const sel = keepSelection.current;
    keepSelection.current = null;
    if (sel && document.activeElement === el) el.setSelectionRange(sel[0], sel[1]);
    // New words show at the bottom, unless the user scrolled up in the box to read.
    else if (dictation.current.on && (document.activeElement !== el || atBottom)) el.scrollTop = el.scrollHeight;
    // Re-run on a layout change too, so the height fits the field's new width.
  }, [text, typing, expanded]);

  /** From the "Allow microphone" button: a real tap, so the browser can prompt. */
  const allowMic = useCallback(async () => {
    const problem = await requestMic();
    if (!problem) {
      setMicProblem(null);
      // Straight to listening, in the box.
      startListening("compose");
    } else if (problem === "missing") {
      setMicProblem(null);
      showBubble({ kind: "error", text: "no microphone found on this device" }, 6000);
    } else if (problem === "busy") {
      setMicProblem(null);
      showBubble({ kind: "error", text: "another app is using the microphone" }, 6000);
    } else {
      setMicProblem(problem);
    }
  }, [showBubble, startListening]);

  /** The mic is on (or opening) in the box. */
  const voiceInBox = mode === "compose" && (phase === "listening" || opening);
  const canSend =
    !draft.uploading && !committing && (text.trim().length > 0 || draft.ready.length > 0 || voiceInBox);
  const send = () => {
    if (phaseRef.current === "listening" || startPromise.current) void sendCompose();
    else void submitText();
  };
  const toggleMic = () => {
    if (committing) return;
    if (voiceInBox) void stopVoice();
    else startListening("compose");
  };

  // ---- Orb gestures ------------------------------------------------------

  const clearTimers = () => {
    if (holdTimer.current) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (phase === "thinking" || committing) return;
    // Listening in the box: a tap sends (or closes it, if nothing was said yet).
    if (phase === "listening" && mode === "compose") {
      orbTapWhileListening();
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setPressed(true);
    clearTimers();
    // Holding talks without the box, so only from rest; with the box open, a press turns its mic on.
    if (typing || startPromise.current) return;
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      startListening("hold");
    }, HOLD_MS);
  };

  const onPointerUp = () => {
    if (!pressed) return;
    setPressed(false);
    if (holdTimer.current || (typing && phaseRef.current === "idle")) {
      // A tap: the box opens with the mic on, right away. Started inside this
      // gesture, so iOS Safari and installed apps let the mic open.
      clearTimers();
      startListening("compose");
      return;
    }
    // End of a hold: send.
    if (mode === "hold" && (phaseRef.current === "listening" || startPromise.current)) void finishListening();
  };

  const onPointerCancel = () => {
    setPressed(false);
    clearTimers();
    if (mode === "hold" && (phaseRef.current === "listening" || startPromise.current)) cancel();
  };

  // ---- Keyboard: V to talk in the box (hold to send on release), / to type, Esc --------

  useEffect(() => {
    const isTyping = (el: EventTarget | null) =>
      el instanceof HTMLElement &&
      (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);

    const onKeyDown = (e: KeyboardEvent) => {
      if (hidden) return;
      const typingNow = isTyping(e.target);
      const listening = phaseRef.current === "listening" || !!startPromise.current;
      const isV = e.key.toLowerCase() === "v";

      if (listening) {
        // V held down: its repeats would type into the box.
        if (isV && keyDownAt.current) {
          e.preventDefault();
          return;
        }
        if (modeRef.current === "hold") {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopImmediatePropagation();
            cancel();
          } else if (e.key === "Enter" || (!typingNow && !e.repeat && isV)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            void finishListening();
          }
          return;
        }
        // In the box its own keys apply (Enter sends, Esc stops the mic) and letters type as usual.
        if (e.target === inputRef.current) return;
        // Enter on one of the dock's own buttons (the mic, send) presses that button.
        const onDockButton = e.target instanceof HTMLElement && !!e.target.closest("[data-voice-dock] button");
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          void stopVoice({ closeIfEmpty: true });
        } else if (!typingNow && !e.repeat && ((e.key === "Enter" && !onDockButton) || isV)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          void sendCompose();
        } else if (!typingNow && e.key === "/") {
          e.preventDefault();
          inputRef.current?.focus();
        }
        return;
      }
      if (phaseRef.current === "thinking" && e.key === "Escape") {
        e.preventDefault();
        cancel();
        return;
      }
      if (!shortcutsEnabled || typingNow || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isV && !e.repeat && phaseRef.current === "idle") {
        e.preventDefault();
        e.stopImmediatePropagation();
        keyDownAt.current = Date.now();
        startListening("compose");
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
      // Held V: release sends. A quick press leaves the mic on in the box.
      if (held >= KEY_HOLD_MS && (phaseRef.current === "listening" || startPromise.current)) {
        void sendCompose();
      }
    };

    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("keyup", onKeyUp, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("keyup", onKeyUp, { capture: true });
    };
  }, [cancel, finishListening, hidden, openTyping, sendCompose, shortcutsEnabled, startListening, stopVoice]);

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
  // Holding swells the orb a touch; in the box it stays at rest so it never outgrows the tab bar.
  const orbScale = pressed || held ? 1.08 : 1;

  /** Inside a modal sheet the dock has to live in it, or the sheet's scrim and focus trap block it. */
  const wrap = (node: React.ReactNode) => (container ? createPortal(node, container) : node);

  const composeListening = phase === "listening" && mode === "compose";
  // In the box the mic button and the orb already show it's listening: the
  // time only shows near the one-minute stop. Working on it has its own pill.
  const status =
    phase === "listening"
      ? mode === "hold"
        ? `${mins}:${secs} · release to send`
        : recorder.elapsed >= LIMIT_WARN_SECONDS
          ? `${mins}:${secs} · stops at 1:00`
          : null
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
              {bubble && (!typing || bubble.kind !== "reply") && (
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
              {micProblem && phase === "idle" && (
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
                          ? "Orbit only listens after you tap the orb or the mic, or while you hold the orb."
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

            {/*
              The box: a slim field above the orb. A tap on the orb opens it with the mic on
              (words stream into the text), / opens it to type. One line is a pill with the
              buttons in a row; longer text (or files) makes it a card, the text across the
              full width and the buttons in a bar below.
            */}
            <AnimatePresence>
              {typing && phase !== "thinking" && (
                <motion.form
                  key="type"
                  onSubmit={(e) => {
                    e.preventDefault();
                    send();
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
                  className={`pointer-events-auto surface-z3 ${expanded ? "rounded-[20px] max-md:rounded-[22px]" : "rounded-full"} min-h-11 max-md:min-h-12 py-1.5 w-[min(400px,calc(100vw-32px))] max-md:w-full flex flex-col gap-1 px-1.5 transition-shadow ${dragOver ? "ring-2 ring-[var(--accent-primary)]" : ""}`}
                  initial={{ opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.97 }}
                  transition={SPRING}
                >
                  {/* Files ride along in one sideways row at the top; no row at all without them. */}
                  <ImageStrip images={draft.images} onRemove={draft.remove} className="pl-1.5 pr-1 pt-0.5" />
                  {/*
                    One grid, two arrangements (see .voice-compose in voice.css), so the field is
                    never remounted and keeps its focus and caret when the box changes shape.
                  */}
                  <div className="voice-compose" data-expanded={expanded || undefined}>
                    <button
                      ref={clipRef}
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
                      className="voice-compose-clip w-8 h-8 max-md:w-9 max-md:h-9 shrink-0 rounded-full inline-flex items-center justify-center text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation transition-colors"
                    >
                      <Paperclip className="w-4 h-4 max-md:w-[18px] max-md:h-[18px]" strokeWidth={1.75} />
                    </button>
                    <textarea
                      ref={inputRef}
                      rows={1}
                      value={text}
                      onChange={(e) => onTextChange(e.target.value)}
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
                          send();
                          return;
                        }
                        if (e.key === "Escape") {
                          e.preventDefault();
                          // Listening: Esc stops the mic and keeps the text. Otherwise it closes the box.
                          if (voiceInBox) {
                            void stopVoice({ closeIfEmpty: true });
                            return;
                          }
                          setTyping(false);
                          e.currentTarget.blur();
                        }
                      }}
                      onBlur={() => {
                        // Anything typed or attached keeps the box open, and so does the mic being on
                        // (tapping away while you speak) or the file picker.
                        if (picking.current || draftRef.current.hasContent || dictation.current.on || finishing.current || startPromise.current) return;
                        setTyping(false);
                      }}
                      placeholder={voiceInBox ? "listening…" : (placeholder ?? "tell orbit what to do")}
                      aria-label="Type a command"
                      enterKeyHint="send"
                      // 16px on phones: iOS Safari zooms the page into any focused field under 16px.
                      // The hint is smaller (13.5px, 13px on desktop) and stays on one line with an
                      // ellipsis. The 20px line, py-1.5 and px-1.5 stay the same in both layouts: the
                      // grow-with-text math above is measured in them. In the pill on phones, mb-0.5
                      // centres the 32px field on the 36px buttons.
                      className={`voice-compose-text min-w-0 py-1.5 px-1.5 ${expanded ? "" : "max-md:mb-0.5"} resize-none bg-transparent text-[14px] max-md:text-[16px] leading-5 text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] placeholder:text-[13.5px] md:placeholder:text-[13px] placeholder:leading-5 placeholder:whitespace-nowrap placeholder:overflow-hidden placeholder:text-ellipsis outline-none`}
                    />
                    {/* Mic and send keep apart (10px in the pill, 12px in the card), so one is never hit for the other. */}
                    <div className="voice-compose-actions">
                    {/* The mic: on, it streams your words into the box; off, it keeps them to edit. */}
                    <button
                      ref={micRef}
                      type="button"
                      data-haptic
                      data-on={voiceInBox || undefined}
                      aria-pressed={voiceInBox}
                      aria-busy={committing || undefined}
                      aria-label={committing ? "Writing in your last words" : voiceInBox ? "Stop voice input" : "Speak"}
                      title={voiceInBox ? "Stop listening (Esc). Keeps the text" : "Speak. Words go in the box"}
                      // Keeps the field focused, so the box doesn't close and the keyboard doesn't jump.
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={toggleMic}
                      className={`voice-mic relative w-8 h-8 max-md:w-9 max-md:h-9 shrink-0 rounded-full inline-flex items-center justify-center cursor-pointer touch-manipulation transition-colors ${voiceInBox ? "" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"}`}
                    >
                      {/* A soft green blob that slowly changes shape and swells a touch with your voice. */}
                      {voiceInBox && !committing && (
                        <motion.span
                          aria-hidden="true"
                          className="voice-mic-blob"
                          style={reduceMotion ? undefined : ({ "--mic-level": glowLevel } as unknown as React.CSSProperties)}
                        />
                      )}
                      {committing ? (
                        <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2} />
                      ) : (
                        <Mic className="relative w-4 h-4 max-md:w-[18px] max-md:h-[18px]" strokeWidth={voiceInBox ? 1.9 : 1.6} />
                      )}
                    </button>
                    <button
                      ref={sendRef}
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
                  </div>
                </motion.form>
              )}
            </AnimatePresence>

            {/* What's been heard so far, newest words last (a hold only: in the box the words are in the text). */}
            <AnimatePresence>
              {phase !== "idle" && liveText && mode === "hold" && !typing && (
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

            {/* Status while listening: the timer and what will send it, or the one-minute stop coming up. */}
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
                    data-haptic
                    onClick={composeListening ? () => void stopVoice() : cancel}
                    onPointerDown={(e) => e.preventDefault()}
                    aria-label={composeListening ? "Stop listening" : "Cancel"}
                    title={composeListening ? "Stop listening (Esc). Keeps the text" : "Cancel (Esc)"}
                    className="w-6 h-6 max-md:w-8 max-md:h-8 rounded-full inline-flex items-center justify-center text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation"
                  >
                    {composeListening ? (
                      <span aria-hidden="true" className="block w-2 h-2 rounded-[2px] bg-current" />
                    ) : (
                      <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/*
              Working on it: a glass pill whose 1px edge catches a slow green sheen, three
              small bars pulsing, and a round stop button. Esc stops it too.
            */}
            <AnimatePresence>
              {phase === "thinking" && (
                <motion.div
                  key="thinking"
                  className="voice-think surface-z3 pointer-events-auto rounded-full h-10 max-md:h-[42px] pl-3.5 pr-1.5 flex items-center gap-2.5"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 4 }}
                  transition={SPRING}
                  role="status"
                >
                  <span className="voice-think-bars" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="voice-think-text text-[13px] max-md:text-[13.5px] font-medium leading-[18px] tracking-[-0.01em]">
                    Working on it
                  </span>
                  <button
                    type="button"
                    data-haptic
                    onClick={cancel}
                    onPointerDown={(e) => e.preventDefault()}
                    aria-label="Stop"
                    title="Stop (Esc)"
                    className="voice-think-stop relative w-7 h-7 max-md:w-[30px] max-md:h-[30px] shrink-0 rounded-full inline-flex items-center justify-center text-[var(--text-primary)] active:scale-[0.94] transition-[transform,background-color] cursor-pointer touch-manipulation after:absolute after:-inset-[3px] after:content-['']"
                  >
                    <span aria-hidden="true" className="block w-2.5 h-2.5 rounded-[2.5px] bg-current" />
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
                  : typing
                    ? "Talk to Orbit"
                    : "Talk to Orbit. Tap to speak or type, hold to talk and release to send"
              }
              title={phase === "listening" && mode === "compose" ? "Tap to send" : "Tap to speak or type · hold to talk (V)"}
              data-haptic
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onContextMenu={(e) => e.preventDefault()}
              onKeyDown={(e) => {
                // Keyboard users: Enter or Space opens the box with the mic on, and again sends.
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                if (phase === "listening") void (mode === "hold" ? finishListening() : sendCompose());
                else if (phase === "idle") startListening("compose");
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
