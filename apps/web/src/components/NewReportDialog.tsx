import { useEffect, useRef, useState } from "react";
import { REPORT_TYPE_LABELS, type ReportProject, type ReportType } from "@orbit/shared";
import { Button, Kbd, Popover, PopoverContent, PopoverTrigger, ProjectDot, SpotlightDialog } from "./ui";
import { Check, ChevronDown, Loader2, Mic, Square } from "./ui/Icon";
import { PublicToggle } from "./ReportPanel";
import { haptic } from "../lib/haptics";
import { reportsApi } from "../lib/reportsApi";
import { firstLine, setTidyNote, tidyKey, tidyUp, type TidyNote } from "../lib/reportTidy";
import { useRecorder } from "../features/assistant/useRecorder";
import { classifyMicError, micSettingsSteps } from "../features/assistant/micPermission";

interface NewReportDialogProps {
  type: ReportType | null;
  projects: ReportProject[];
  /**
   * Pre-tags the new report with this project each time the dialog opens
   * (a project workspace's + New). Left out, the last pick stays.
   */
  defaultProjectId?: string | null;
  /** Resolves with the new report's id; the board then opens it. */
  onCreate: (input: {
    type: ReportType;
    title: string;
    body: string;
    project: string | null;
    hiddenFromPublic: boolean;
  }) => Promise<string>;
  onClose: () => void;
}

/** Longer text than this is saved as written: it's past what the tidy-up takes. */
const COMPOSE_MAX_CHARS = 20_000;
/** Dictation stops itself here (well under the server's 10 MB audio limit). */
const MAX_DICTATION_SECONDS = 180;

const MIC_MESSAGES = {
  ask: "Allow the microphone to dictate.",
  missing: "No microphone found on this device.",
  busy: "Another app is using the microphone.",
  insecure: "Voice needs a secure (https) connection.",
} as const;

const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;

/**
 * A quick way to file a report by hand, laid out like Quick Capture. Type or
 * dictate; on save the AI tidies the text into a report (Undo in the sheet).
 */
export function NewReportDialog({ type, projects, defaultProjectId, onCreate, onClose }: NewReportDialogProps) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);
  /** Only matters in a public project: shown on In the Works or not. Starts private. */
  const [isPublic, setIsPublic] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tidying, setTidying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  // ---- Voice: tap to record, tap to stop; the words go into the description ----
  const recorder = useRecorder(MAX_DICTATION_SECONDS + 5);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const transcribeAbort = useRef<AbortController | null>(null);
  const stopVoice = () => {
    recorder.cancel();
    transcribeAbort.current?.abort();
    transcribeAbort.current = null;
    setTranscribing(false);
  };

  // ---- One submit at a time: closing the dialog (or a new one opening) makes an older submit stale ----
  const submitToken = useRef(0);
  const composeAbort = useRef<AbortController | null>(null);
  const cancelSubmit = () => {
    submitToken.current += 1;
    composeAbort.current?.abort();
    composeAbort.current = null;
  };
  /** Public reports: the tidied text waits in the fields until the person publishes it. */
  const [review, setReview] = useState<{ raw: { title: string; body: string } | null; failed: boolean } | null>(null);

  useEffect(() => {
    cancelSubmit();
    if (!type) {
      stopVoice();
      return;
    }
    setReview(null);
    setTitle("");
    setBody("");
    setError(null);
    setVoiceError(null);
    setSaving(false);
    setTidying(false);
    setIsPublic(false);
    if (defaultProjectId !== undefined) setProjectId(defaultProjectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  /** Set while the mic is starting or stopping, so a quick second tap waits. */
  const micBusy = useRef(false);
  const toggleVoice = async () => {
    if (transcribing || micBusy.current) return;
    setVoiceError(null);
    if (!recorder.recording) {
      haptic("medium");
      micBusy.current = true;
      try {
        await recorder.start();
      } catch (err) {
        const problem = await classifyMicError(err);
        setVoiceError(problem === "denied" ? `Microphone is off for Orbit. ${micSettingsSteps()}` : MIC_MESSAGES[problem]);
      } finally {
        micBusy.current = false;
      }
      return;
    }
    haptic("light");
    micBusy.current = true;
    const audio = await recorder.stop().finally(() => {
      micBusy.current = false;
    });
    if (!audio) {
      setVoiceError("Didn't catch that. Try again.");
      return;
    }
    const ctrl = new AbortController();
    transcribeAbort.current = ctrl;
    setTranscribing(true);
    try {
      const text = (await reportsApi.transcribe(audio, ctrl.signal)).trim();
      if (ctrl.signal.aborted) return;
      if (!text) setVoiceError("Didn't catch that. Try again.");
      else {
        setBody((cur) => (cur.trim() ? `${cur.trimEnd()}\n\n${text}` : text));
        bodyRef.current?.focus();
      }
    } catch (e) {
      if (!ctrl.signal.aborted) setVoiceError(e instanceof Error ? e.message : "Couldn't transcribe that. Try again.");
    } finally {
      if (transcribeAbort.current === ctrl) {
        transcribeAbort.current = null;
        setTranscribing(false);
      }
    }
  };

  // Stops at the limit itself, keeping the audio (the recorder's own cutoff would drop it).
  useEffect(() => {
    if (recorder.recording && recorder.elapsed >= MAX_DICTATION_SECONDS) void toggleVoice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recorder.recording, recorder.elapsed]);

  const project = projects.find((p) => p.id === projectId) ?? null;
  const publishing = !!(project?.isPublic && isPublic);
  const canSave = !!(title.trim() || body.trim()) && !saving && !recorder.recording && !transcribing;

  const create = async (token: number, draft: { title: string; body: string }, note: TidyNote | null) => {
    if (!type) return;
    try {
      const id = await onCreate({
        type,
        title: draft.title,
        body: draft.body,
        project: projectId,
        hiddenFromPublic: !publishing,
      });
      if (note) setTidyNote(tidyKey.report(id), note);
      // A stale submit never closes or resets a newer dialog.
      if (token === submitToken.current) onClose();
    } catch (e) {
      if (token !== submitToken.current) return;
      setError(e instanceof Error ? e.message : "Couldn't save it. Try again.");
      setSaving(false);
    }
  };

  const submit = async () => {
    if (!type || !canSave) return;
    const token = ++submitToken.current;
    const raw = { title: title.trim(), body: body.trim() };
    // Untitled: the description's first line stands in until (or unless) the AI names it.
    const asWritten = { title: raw.title || firstLine(raw.body, 120, "Untitled report"), body: raw.body };
    setSaving(true);
    setError(null);

    // Already tidied and checked by the person: save the fields as they are.
    if (review) return create(token, asWritten, null);

    let draft = asWritten;
    let note: TidyNote | null = null;
    // Nothing to tidy without a description; never block saving on the AI.
    if (raw.body && raw.body.length <= COMPOSE_MAX_CHARS) {
      const ctrl = new AbortController();
      composeAbort.current = ctrl;
      setTidying(true);
      const tidied = await tidyUp({ kind: "report", type, ...(raw.title ? { title: raw.title } : {}), text: raw.body }, ctrl.signal);
      // Closed meanwhile: create nothing, touch nothing.
      if (token !== submitToken.current) return;
      composeAbort.current = null;
      setTidying(false);
      if (!tidied) note = { kind: "raw" };
      else {
        draft = { title: tidied.title.slice(0, 300), body: tidied.body };
        if (tidied.changed) note = { kind: "tidied", raw: asWritten, tidied: draft };
      }
    }

    // Only people publish, after seeing the text: a public report stops here for review.
    if (publishing && raw.body && raw.body.length <= COMPOSE_MAX_CHARS) {
      setTitle(draft.title);
      setBody(draft.body);
      setReview({ raw: note?.kind === "tidied" ? asWritten : null, failed: note?.kind === "raw" });
      setSaving(false);
      return;
    }
    return create(token, draft, note);
  };

  /** Puts the text as written back in the fields, still to be published by hand. */
  const restoreWritten = () => {
    if (!review?.raw) return;
    setTitle(review.raw.title);
    setBody(review.raw.body);
    setReview({ raw: null, failed: false });
  };

  const label = type ? REPORT_TYPE_LABELS[type].one : "Report";
  return (
    <SpotlightDialog open={!!type} onOpenChange={(next) => !next && onClose()} title={`New ${label.toLowerCase()}`}>
      <div className="px-4 pt-4 pb-3 space-y-2 max-md:px-5 max-md:pt-5 max-md:space-y-3">
        <input
          ref={inputRef}
          autoFocus
          type="text"
          value={title}
          readOnly={saving}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
          enterKeyHint="done"
          placeholder={type === "feature" ? "What should Orbit do?" : "What went wrong?"}
          className="w-full bg-transparent text-[15px] leading-[22px] max-md:text-[16px] max-md:leading-[24px] max-md:py-1 text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
        />
        <textarea
          ref={bodyRef}
          value={body}
          readOnly={saving}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void submit();
            }
          }}
          rows={4}
          placeholder="Details in markdown (optional). You can add screenshots after saving."
          className="w-full resize-none bg-transparent text-[13.5px] leading-[20px] max-md:text-[16px] max-md:leading-[23px] text-[var(--text-secondary)] placeholder:text-[var(--text-tertiary)] outline-none"
        />
        {review && (
          <p aria-live="polite" className="orbit-meta text-[var(--text-tertiary)]">
            {review.failed
              ? "AI tidy-up isn't available right now. Check the text, then publish."
              : review.raw
                ? "Tidied by AI. Check it, then publish."
                : "Check the text, then publish."}
            {review.raw && (
              <>
                {" · "}
                <button
                  type="button"
                  onClick={restoreWritten}
                  disabled={saving}
                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer touch-manipulation"
                >
                  Undo
                </button>
              </>
            )}
          </p>
        )}
        {(recorder.recording || transcribing) && (
          <p aria-live="polite" className="orbit-meta text-[var(--text-tertiary)] tabular-nums">
            {recorder.recording ? `Listening ${clock(recorder.elapsed)}. Tap stop when you're done.` : "Transcribing..."}
          </p>
        )}
        {voiceError && (
          <p role="alert" className="orbit-meta text-[var(--p1-urgent)]">
            {voiceError}
          </p>
        )}
        {error && (
          <p role="alert" className="orbit-meta text-[var(--p1-urgent)]">
            {error}
          </p>
        )}
      </div>

      <div
        className="flex items-center justify-between gap-3 px-4 py-2.5 max-md:px-4 max-md:py-3 orbit-meta text-[var(--text-secondary)]"
        style={{ borderTop: "1px solid var(--border-hairline)" }}
      >
        <div className="flex flex-1 items-center gap-3 max-md:gap-2 min-w-0">
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger asChild disabled={saving}>
              <button
                type="button"
                title="Project"
                data-haptic
                // On a phone it takes the room the row has and truncates only when truly out of it.
                className="inline-flex items-center gap-1.5 min-w-0 max-w-[160px] max-md:max-w-[240px] px-2 py-1 max-md:px-3 max-md:h-9 max-md:text-[13.5px] max-md:rounded-full -ml-1 rounded-[7px] text-[12px] font-medium text-[var(--text-primary)] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation"
              >
                {project && <ProjectDot color={project.color} />}
                <span className="truncate">{project?.name ?? "No project"}</span>
                <ChevronDown className="w-3 h-3 text-[var(--text-tertiary)] shrink-0" strokeWidth={1.75} />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-[210px] max-md:w-[260px] max-w-[calc(100vw-2rem)] p-1 max-h-[280px] max-md:max-h-[min(360px,50dvh)] overflow-y-auto overscroll-contain">
              {[{ id: null as string | null, name: "No project", color: null as string | null }, ...projects].map((p) => (
                <button
                  key={p.id ?? "none"}
                  type="button"
                  onClick={() => {
                    haptic("light");
                    setProjectId(p.id);
                    setPickerOpen(false);
                    inputRef.current?.focus();
                  }}
                  className="w-full flex items-center gap-2 px-2 py-1.5 max-md:px-3 max-md:min-h-[42px] max-md:text-[14.5px] max-md:gap-2.5 rounded-[7px] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation"
                >
                  {p.color ? <ProjectDot color={p.color} /> : <span className="w-2 h-2" />}
                  <span className="truncate flex-1 text-left">{p.name}</span>
                  {projectId === p.id && <Check className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={2} />}
                </button>
              ))}
            </PopoverContent>
          </Popover>
          {project?.isPublic && (
            <span className="shrink-0 inline-flex">
              <PublicToggle
                on={isPublic}
                onToggle={() => !saving && setIsPublic((on) => !on)}
                label="Show on In the Works"
                title={
                  isPublic
                    ? "Shown on In the Works, the public board. Click to keep it private."
                    : "Only Orbit users see it. Click to show it on In the Works."
                }
              />
            </span>
          )}
          <span className="max-md:hidden">
            <Kbd>↵</Kbd> Save
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 max-md:gap-2">
          <Button
            variant={recorder.recording ? "subtle" : "ghost"}
            size="icon"
            className="max-md:h-9 max-md:w-9 max-md:rounded-full"
            onClick={() => void toggleVoice()}
            disabled={transcribing || saving}
            aria-pressed={recorder.recording}
            aria-label={recorder.recording ? "Stop dictating" : "Dictate the description"}
            title={recorder.recording ? "Stop dictating" : "Dictate the description"}
          >
            {transcribing ? (
              <Loader2 className="w-3.5 h-3.5 max-md:w-4 max-md:h-4 animate-spin" strokeWidth={1.75} />
            ) : recorder.recording ? (
              <Square className="w-3.5 h-3.5 max-md:w-4 max-md:h-4 text-[var(--p1-urgent)]" strokeWidth={1.75} />
            ) : (
              <Mic className="w-3.5 h-3.5 max-md:w-4 max-md:h-4" strokeWidth={1.75} />
            )}
          </Button>
          <Button
            variant="primary"
            size="sm"
            className="max-md:h-9 max-md:px-4 max-md:text-[13.5px] max-md:rounded-full"
            onClick={() => void submit()}
            disabled={!canSave}
          >
            {tidying ? "Tidying up..." : review && publishing ? "Publish" : `Add ${label}`}
          </Button>
        </div>
      </div>
    </SpotlightDialog>
  );
}
