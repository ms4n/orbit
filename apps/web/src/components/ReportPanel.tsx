import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useQueryClient } from "@tanstack/react-query";
import {
  REPORT_PRIORITIES,
  REPORT_STATUSES,
  REPORT_STATUS_LABELS,
  REPORT_TARGET_PRESETS,
  REPORT_TYPE_LABELS,
  reportProjectIds,
  reportTeamIds,
  type ReportsPayload,
  type Report,
  type ReportPage,
  type ReportPriority,
  type ReportProject,
  type ReportTeam,
  type ReportUser,
  type UpdateReportInput,
} from "@orbit/shared";
import { REPORTS_KEY } from "../hooks/useReports";
import { NotesEditor } from "./editor/NotesEditor";
import { MarkdownView } from "./editor/MarkdownView";
import { Button, FloatingPanel, Popover, PopoverContent, PopoverTrigger, ProgressiveBlurBackdrop, cn } from "./ui";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Flag,
  Globe,
  GlobeOff,
  HelpCircle,
  Link,
  Lock,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from "./ui/Icon";
import { NEEDS_INFO_STYLE } from "./ReportSignals";
import { OwnerStack, initials } from "../views/ReportBoardView";
import { cssColor } from "../lib/colors";
import { haptic } from "../lib/haptics";
import { publicReportUrl, reportsApi } from "../lib/reportsApi";
import { clearRawNotesExcept, clearTidyNote, firstLine, getTidyNote, sameText, setTidyNote, tidyKey, tidyUp, useTidyNoteFor, type TidyNote } from "../lib/reportTidy";
import { ReportTimeline } from "./ReportTimeline";
import { PageTabs, option, pill, type PageTab } from "./PageTabs";
import { CommentJumpChip, NotesCommentsToggle, OVERVIEW_TAB, ReportComments, type ReportPaneMode } from "./ReportComments";
import { useReportSaveState, type UnsavedEdit } from "../hooks/useReports";

interface ReportPanelProps {
  /** "overlay" is the wide sheet over the board; "sheet" fills a phone BottomSheet. */
  variant?: "panel" | "overlay" | "sheet";
  report: Report;
  projects: ReportProject[];
  /** Anyone can tag a report with teams; only the owner makes them (Settings, Reports). */
  teams: ReportTeam[];
  users: ReportUser[];
  onUpdate: (id: string, data: UpdateReportInput) => void;
  onDelete: (id: string) => void;
  onMakeTask: (report: Report) => void;
  /** Pinned reports stay open until closed with the X (the wide overlay only). */
  pinned?: boolean;
  onTogglePin?: () => void;
  /** Extra markdown tabs: add (resolves with the new page id), edit, delete. */
  onAddPage: (reportId: string, title: string, body?: string) => Promise<string>;
  onUpdatePage: (reportId: string, pageId: string, data: { title?: string; body?: string }) => void;
  onDeletePage: (reportId: string, pageId: string) => void;
  /** Pins a page as the readme (null: Overview again); rejects with the server's message. */
  onPinPage: (reportId: string, pageId: string | null) => Promise<void>;
  /** Shows a page on In the Works or hides it; rejects with the server's message. */
  onSetPagePublic: (reportId: string, pageId: string, isPublic: boolean) => Promise<void>;
  /** Makes a report project and resolves with its id. */
  onCreateProject: (name: string) => Promise<string>;
  /** Opens the assistant's typing box with this report attached. */
  onAskAI?: (report: Report) => void;
  /** Switches to this tab once the report has it (after the assistant adds or edits one); bump seq to repeat. */
  focusPage?: { reportId: string; pageId: string; seq: number } | null;
  /**
   * A cross-team public item (not in the viewer's team, not theirs): it can be
   * read and commented on, never edited or deleted. The server enforces it too.
   */
  readOnly?: boolean;
  onClose: () => void;
}

const TITLE_SAVE_DELAY_MS = 700;
const PRIORITY_COLOR: Record<ReportPriority, string> = {
  urgent: "var(--p1-urgent)",
  high: "var(--p2-high)",
  medium: "var(--p3-normal)",
  low: "var(--p4-low)",
};

/** A pill without the picker's chevron, for on/off toggles. */
const pillToggle = pill.replace("pr-1.5", "pr-2").replace("max-md:pr-2.5", "max-md:pr-3");
const pillOn = "!text-[var(--accent-primary)] !bg-[var(--accent-soft)] !border-transparent";

/** Public or Private, as a chip beside the pickers (and in a tab's menu). */
export function PublicToggle({ on, onToggle, title, label }: { on: boolean; onToggle: () => void; title: string; label: string }) {
  return (
    <button
      type="button"
      data-haptic
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={title}
      onClick={onToggle}
      className={cn(pillToggle, on && pillOn)}
    >
      <Globe className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
      <span>{on ? "Public" : "Private"}</span>
    </button>
  );
}

/**
 * Phones: public or private as one icon in the header. A globe while it shows
 * on In the Works, a crossed globe while private. `blocked` says why it can't
 * go public: then a tap only shows that reason.
 */
function PublicIconToggle({ on, onToggle, blocked }: { on: boolean; onToggle: () => void; blocked: string | null }) {
  if (blocked) {
    return (
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="touch" aria-disabled aria-label="Private" title={blocked} className="opacity-40">
            <GlobeOff className="w-[18px] h-[18px]" strokeWidth={1.75} />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" collisionPadding={16} className="max-w-[240px] orbit-meta text-[var(--text-secondary)]">
          {blocked}
        </PopoverContent>
      </Popover>
    );
  }
  const label = on ? "Public on In the Works" : "Private";
  return (
    <Button
      variant="ghost"
      size="touch"
      data-haptic
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={on ? "Public on In the Works. Tap to make it private." : "Private. Tap to show it on In the Works."}
      onClick={onToggle}
      className={on ? "!text-[var(--accent-primary)] bg-[var(--accent-soft)]" : undefined}
    >
      {on ? <Globe className="w-[18px] h-[18px]" strokeWidth={1.75} /> : <GlobeOff className="w-[18px] h-[18px]" strokeWidth={1.75} />}
    </Button>
  );
}

function Picker({
  label,
  trigger,
  children,
  width = 220,
  title,
}: {
  label: string;
  trigger: ReactNode;
  children: (close: () => void) => ReactNode;
  width?: number;
  /** Hover text, when it should say more than the label. */
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) haptic("light");
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" data-haptic aria-label={label} title={title ?? label} className={pill}>
          {trigger}
          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="p-1.5 max-w-[calc(100vw-2rem)]" align="start" collisionPadding={16}>
        {/* Clamped to the phone's width; momentum scroll that never drags the sheet behind. */}
        <div style={{ width }} className="max-w-full max-h-[300px] max-md:max-h-[min(380px,55dvh)] overflow-y-auto overscroll-contain">
          {children(() => setOpen(false))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const OVERVIEW = OVERVIEW_TAB;
const PAGE_SUGGESTIONS = ["Fix notes", "Proof", "Test results"];

type Tab = PageTab;

/** Overview first, unless a page is pinned as the readme: then that page leads. */
function orderTabs(pages: ReportPage[], pinnedId: string | null): Tab[] {
  const overview: Tab = { id: OVERVIEW, title: "Overview" };
  const pinned = pinnedId ? pages.find((p) => p.id === pinnedId) : undefined;
  return pinned ? [pinned, overview, ...pages.filter((p) => p !== pinned)] : [overview, ...pages];
}

interface ReportTabSettingsProps {
  /** The pinned page (an existing one), or null for Overview. */
  pinnedId: string | null;
  /** A project of the report is public, so pages can be switched on for In the Works. */
  canPublish: boolean;
  /** The report itself is kept off In the Works. */
  reportHidden: boolean;
  /** null pins Overview again. */
  onPin: (pageId: string | null) => Promise<void>;
  onSetPublic: (pageId: string, isPublic: boolean) => Promise<void>;
}

/** Pin and public settings for one tab, inside its menu. */
function TabSettings({
  tab,
  pinnedId,
  canPublish,
  reportHidden,
  onPin,
  onSetPublic,
  touch,
}: ReportTabSettingsProps & { tab: Tab; touch?: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that.");
    }
  };
  const isPage = tab.id !== OVERVIEW;
  const pinned = isPage ? pinnedId === tab.id : pinnedId === null;
  const row = touch
    ? cn(option, "h-10 text-[14px]")
    : "w-full flex items-center gap-2 px-2 py-1.5 rounded-[7px] text-[13px] text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer";
  const icon = touch ? "w-4 h-4 shrink-0" : "w-3.5 h-3.5 shrink-0";
  const note = cn("orbit-meta text-[var(--text-tertiary)]", touch ? "px-2.5 py-1" : "px-2 py-1");

  return (
    <div className="space-y-0.5">
      {!pinned && (
        <button type="button" className={row} onClick={() => void run(() => onPin(isPage ? tab.id : null))}>
          <Pin className={icon} strokeWidth={1.75} /> Pin as readme
        </button>
      )}
      {pinned && isPage && (
        <button type="button" className={row} onClick={() => void run(() => onPin(null))}>
          <PinOff className={icon} strokeWidth={1.75} /> Unpin
        </button>
      )}
      {isPage &&
        (canPublish ? (
          <>
            {touch ? (
              // Phones: one row that flips it, the icon saying which it is.
              <button
                type="button"
                data-haptic
                role="switch"
                aria-checked={!!tab.isPublic}
                aria-label="Show this tab on In the Works"
                className={row}
                onClick={() => void run(() => onSetPublic(tab.id, !tab.isPublic))}
              >
                {tab.isPublic ? (
                  <Globe className={cn(icon, "text-[var(--accent-primary)]")} strokeWidth={1.75} />
                ) : (
                  <GlobeOff className={icon} strokeWidth={1.75} />
                )}
                <span className="flex-1">{tab.isPublic ? "Public on In the Works" : "Private"}</span>
              </button>
            ) : (
            <div className={cn(touch ? "px-2.5 py-1" : "px-2 py-1", "flex items-center justify-between gap-2")}>
              <span className={cn("text-[var(--text-secondary)]", touch ? "text-[14px]" : "text-[13px]")}>In the Works</span>
              <PublicToggle
                on={!!tab.isPublic}
                onToggle={() => void run(() => onSetPublic(tab.id, !tab.isPublic))}
                label="Show this tab on In the Works"
                title={tab.isPublic ? "This tab shows on In the Works. Click to make it private." : "Only Orbit users see this tab. Click to show it on In the Works."}
              />
            </div>
            )}
            {tab.isPublic && reportHidden && <p className={note}>Shows once the report is on In the Works.</p>}
          </>
        ) : (
          <p className={note}>No public project, so this tab stays private.</p>
        ))}
      {error && <p className={cn(note, "!text-[var(--p1-urgent)]")}>{error}</p>}
    </div>
  );
}

/** A pin before a pinned tab's title, a globe after a public one. */
function TabMarks({ tab, pinnedId, shown, children }: { tab: Tab; pinnedId: string | null; shown: boolean; children: ReactNode }) {
  return (
    <>
      {tab.id === pinnedId && <Pin className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} aria-label="Pinned" />}
      {children}
      {shown && tab.isPublic && (
        <Globe className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} aria-label="On In the Works" />
      )}
    </>
  );
}

/** Waiting on the reporter: one click to flag it, one to clear it. Warm amber while on. */
function NeedsInfoToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      data-haptic
      role="switch"
      aria-checked={on}
      aria-label="Needs info from the reporter"
      title={on ? "Waiting on the reporter. Click when the details are in." : "Flag as waiting on more information from the reporter"}
      onClick={onToggle}
      className={cn(pillToggle, on && "!border-transparent")}
      style={on ? NEEDS_INFO_STYLE : undefined}
    >
      <HelpCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
      <span>Needs info</span>
    </button>
  );
}

const TARGET_MAX = 60;

/** The target picker's list: the presets, a short custom window, and Clear. */
function TargetOptions({ value, onPick }: { value: string | null; onPick: (target: string | null) => void }) {
  const presets: readonly string[] = REPORT_TARGET_PRESETS;
  const custom = value && !presets.includes(value) ? value : "";
  const [text, setText] = useState(custom);
  const submit = () => {
    const next = text.trim().slice(0, TARGET_MAX);
    if (next) onPick(next);
  };
  return (
    <>
      <p className="px-2.5 pt-1 pb-1.5 orbit-meta text-[var(--text-tertiary)]">When engineering plans to pick it up</p>
      {presets.map((t) => (
        <button key={t} type="button" className={option} onClick={() => onPick(t)}>
          <span className="flex-1">{t}</span>
          {t === value && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={1.75} />}
        </button>
      ))}
      <div className="mt-1 pt-1 border-t border-[var(--border-hairline)]">
        <div className="flex items-center gap-2 h-8 px-2.5 max-md:h-[42px] max-md:px-3 max-md:gap-2.5">
          <Pencil className="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" strokeWidth={1.75} />
          <input
            value={text}
            maxLength={TARGET_MAX}
            placeholder="Custom, e.g. Before launch"
            aria-label="Custom target"
            enterKeyHint="done"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
            className="flex-1 min-w-0 bg-transparent text-[13px] max-md:text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
          />
          {custom && text.trim() === custom && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" strokeWidth={1.75} />}
        </div>
      </div>
      {value && (
        <div className="mt-1 pt-1 border-t border-[var(--border-hairline)]">
          <button type="button" className={cn(option, "text-[var(--text-secondary)]")} onClick={() => onPick(null)}>
            <X className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
            <span className="flex-1">Clear target</span>
          </button>
        </div>
      )}
    </>
  );
}

/** The last row of the project picker: type a name to make a project and use it. */
function NewProjectRow({ onCreate }: { onCreate: (name: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const next = name.trim();
    if (!next) return;
    try {
      await onCreate(next);
      setName("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add it.");
    }
  };
  return (
    <div className="mt-1 pt-1 border-t border-[var(--border-hairline)]">
      <div className="flex items-center gap-2 h-8 px-2.5 max-md:h-[42px] max-md:px-3 max-md:gap-2.5">
        <Plus className="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" strokeWidth={1.75} />
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
          maxLength={80}
          placeholder="New project"
          aria-label="New project name"
          className="flex-1 min-w-0 bg-transparent text-[13px] max-md:text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
        />
      </div>
      {error && <p className="px-2.5 pb-1 orbit-meta text-[var(--p1-urgent)]">{error}</p>}
    </div>
  );
}

function userLabel(users: ReportUser[], email: string) {
  return users.find((u) => u.email === email)?.name || email.split("@")[0];
}

/**
 * One bug report or feature request, opened from the board: the markdown
 * rendered in Orbit's notes style and editable in place, plus its stage,
 * priority, project and owners.
 */
/** How long "Saved" stays after a save lands. */
const SAVED_SHOWN_MS = 1800;

/**
 * Quiet save state in the header, beside the number: "Saving…" while typed
 * text waits or is on its way, "Saved" with a check for a moment after, and
 * "Not saved" with Retry when the server said no. Takes no space when idle.
 */
function SaveIndicator({
  busy,
  failed,
  onRetry,
  touch,
}: {
  busy: boolean;
  failed: UnsavedEdit[];
  onRetry: () => void;
  touch: boolean;
}) {
  const [justSaved, setJustSaved] = useState(false);
  const wasBusy = useRef(false);
  const hasFailed = failed.length > 0;
  useEffect(() => {
    if (busy) {
      wasBusy.current = true;
      setJustSaved(false);
      return;
    }
    if (!wasBusy.current) return;
    wasBusy.current = false;
    if (hasFailed) return;
    setJustSaved(true);
    const t = window.setTimeout(() => setJustSaved(false), SAVED_SHOWN_MS);
    return () => window.clearTimeout(t);
  }, [busy, hasFailed]);

  const state = hasFailed ? "failed" : busy ? "saving" : justSaved ? "saved" : null;
  return (
    <AnimatePresence mode="wait" initial={false}>
      {state && (
        <motion.span
          key={state}
          role="status"
          aria-live="polite"
          className="min-w-0 inline-flex items-center gap-1"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: state === "saved" ? 0.18 : 0.12 }}
        >
          <span aria-hidden>·</span>
          {state === "saving" && <span className="truncate">Saving…</span>}
          {state === "saved" && (
            <>
              <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">Saved</span>
            </>
          )}
          {state === "failed" && (
            <>
              <span className="truncate text-[var(--p1-urgent)]" title={failed[0]?.error ?? undefined}>
                Not saved
              </span>
              <button
                type="button"
                data-haptic
                onClick={onRetry}
                title="Save it again, exactly as typed"
                className={cn(
                  "shrink-0 ml-0.5 inline-flex items-center rounded-full bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)] font-medium cursor-pointer touch-manipulation",
                  touch ? "h-7 px-2.5 text-[12.5px]" : "h-5 px-2 text-[11.5px]"
                )}
              >
                Retry
              </button>
            </>
          )}
        </motion.span>
      )}
    </AnimatePresence>
  );
}

/** "Tidied by AI · Undo" under a report or tab the AI just wrote, or a note that it couldn't. */
function TidyLine({ note, onUndo }: { note: TidyNote | undefined; onUndo: () => void }) {
  if (!note) return null;
  return (
    <p aria-live="polite" className="flex items-center gap-1.5 orbit-meta text-[var(--text-tertiary)]">
      <Sparkles className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
      {note.kind === "tidied" ? (
        <>
          Tidied by AI ·
          <button
            type="button"
            onClick={onUndo}
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline-offset-2 hover:underline cursor-pointer touch-manipulation max-md:py-1"
          >
            Undo
          </button>
        </>
      ) : (
        "Saved as written. AI tidy-up isn't available right now."
      )}
    </p>
  );
}

export function ReportPanel({
  variant = "panel",
  report,
  projects,
  teams,
  users,
  onUpdate,
  onDelete,
  onMakeTask,
  onCreateProject,
  onAddPage,
  onUpdatePage,
  onDeletePage,
  onPinPage,
  onSetPagePublic,
  pinned,
  onTogglePin,
  onAskAI,
  focusPage,
  readOnly = false,
  onClose,
}: ReportPanelProps) {
  const [title, setTitle] = useState(report.title);
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [madeTask, setMadeTask] = useState(false);
  const pages = report.pages ?? [];
  // Older servers send no pinnedPageId; a pin to a deleted page means Overview.
  const pinnedId = report.pinnedPageId && pages.some((p) => p.id === report.pinnedPageId) ? report.pinnedPageId : null;
  /** The open tab: OVERVIEW (the main body) or a page id. Opens on the pinned one. */
  const [tab, setTab] = useState<string>(pinnedId ?? OVERVIEW);
  /** Phones: the open tab's notes or its comments, one at a time so the notes get the whole height. */
  const [pane, setPane] = useState<ReportPaneMode>("notes");
  const commentsRef = useRef<HTMLElement>(null);

  // ---- Save state: typing not yet sent, saves in flight, saves that failed ----
  const [editorPending, setEditorPending] = useState(false);
  const [titlePending, setTitlePending] = useState(false);
  const saveState = useReportSaveState(report.id);
  // A failed edit to a tab deleted since can't be saved anywhere: don't keep offering it.
  const failedEdits = saveState.failed.filter((e) => e.pageId === null || (report.pages ?? []).some((p) => p.id === e.pageId));
  const saveBusy = editorPending || titlePending || saveState.saving;
  const retrySaves = () => {
    haptic("light");
    const byTarget = new Map<string | null, { title?: string; body?: string }>();
    for (const e of failedEdits) byTarget.set(e.pageId, { ...byTarget.get(e.pageId), [e.field]: e.value });
    for (const [pageId, data] of byTarget) {
      if (pageId) onUpdatePage(report.id, pageId, data);
      else onUpdate(report.id, data);
    }
  };
  // Closing the tab or window while text is unsaved asks first.
  const unsafe = saveBusy || failedEdits.length > 0;
  useEffect(() => {
    if (!unsafe) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsafe]);

  // ---- Title autosave, as in the task inspector ----------------------------
  const draft = useRef({ id: report.id, title: report.title, saved: report.title });
  const timer = useRef<number | null>(null);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const saveTitle = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const d = draft.current;
    setTitlePending(false);
    const trimmed = d.title.trim();
    if (!trimmed || trimmed === d.saved) return;
    d.saved = trimmed;
    onUpdateRef.current(d.id, { title: trimmed });
  };
  useEffect(() => {
    draft.current = { id: report.id, title: report.title, saved: report.title };
    setTitle(report.title);
    setConfirmDelete(false);
    setMadeTask(false);
    setPane("notes");
    // Opened to show a tab the assistant just wrote: start there.
    const focused = focusPage && pages.some((p) => p.id === focusPage.pageId) ? focusPage.pageId : null;
    setTab(focused ?? pinnedId ?? OVERVIEW);
    return saveTitle;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report.id]);
  useEffect(() => {
    const d = draft.current;
    if (d.id !== report.id || timer.current || d.title.trim() !== d.saved || report.title === d.saved) return;
    d.title = d.saved = report.title;
    setTitle(report.title);
  }, [report.id, report.title]);

  const projectIds = reportProjectIds(report);
  const teamIds = reportTeamIds(report);
  /** Its projects that still exist, primary first. */
  const reportProjects = projectIds.flatMap((id) => projects.find((p) => p.id === id) ?? []);
  const reportTeams = teams.filter((t) => teamIds.includes(t.id));
  const project = reportProjects[0];
  /** In the Works shows it when any of its projects is public. */
  const anyPublic = reportProjects.some((p) => p.isPublic);
  const sheet = variant === "sheet";
  const wide = variant === "overlay";
  const Shell = sheet ? "div" : FloatingPanel;
  const actionSize = sheet ? "touch" : "icon";
  const actionIcon = sheet ? "w-5 h-5" : "w-4 h-4";
  const update = (data: UpdateReportInput) => {
    if (readOnly) return;
    haptic("light");
    onUpdate(report.id, data);
  };
  const qc = useQueryClient();
  /** Ticks a project or team on or off from the cached lists, so quick clicks build on each other. */
  const toggle = (field: "projects" | "teams", id: string) => {
    const now = qc.getQueryData<ReportsPayload>(REPORTS_KEY)?.reports.find((r) => r.id === report.id) ?? report;
    const ids = field === "projects" ? reportProjectIds(now) : reportTeamIds(now);
    update({ [field]: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] });
  };

  const page = pages.find((p) => p.id === tab) ?? null;
  /** The open tab's comment thread: "overview" or the page id. */
  const commentTab = page ? page.id : OVERVIEW;
  const commentCount = report.commentCounts?.[commentTab] ?? 0;
  // A tab the assistant just wrote: open it once it's in the report.
  const focusedSeq = useRef<number | null>(null);
  useEffect(() => {
    if (!focusPage || focusedSeq.current === focusPage.seq) return;
    if (!pages.some((p) => p.id === focusPage.pageId)) return;
    focusedSeq.current = focusPage.seq;
    setTab(focusPage.pageId);
  }, [focusPage, pages]);
  // A tab deleted elsewhere falls back to the readme.
  useEffect(() => {
    if (tab !== OVERVIEW && !pages.some((p) => p.id === tab)) setTab(pinnedId ?? OVERVIEW);
  }, [tab, pages, pinnedId]);

  // ---- AI tidy-up: a quiet line with Undo, this session only (lib/reportTidy) ----
  const tidyNoteKey = page ? tidyKey.page(report.id, page.id) : tidyKey.report(report.id);
  // Gone as soon as the saved text is no longer what the AI wrote (an edit here, a teammate, MCP, another device).
  const tidyNote = useTidyNoteFor(tidyNoteKey, page ?? report);
  /** The user's own edit hides the line; the editor echoing the AI's text (spacing only) doesn't. */
  const forgetTidy = (key: string, body?: string) => {
    const note = getTidyNote(key);
    if (!note) return;
    if (note.kind === "tidied" && body !== undefined && sameText(body, note.tidied.body)) return;
    clearTidyNote(key);
  };
  const undoTidy = () => {
    const note = getTidyNote(tidyNoteKey);
    if (note?.kind !== "tidied") return;
    clearTidyNote(tidyNoteKey);
    // Never put the old text over a change made since.
    const saved = page ?? report;
    if (!sameText(saved.title, note.tidied.title) || !sameText(saved.body, note.tidied.body)) return;
    haptic("light");
    if (page) onUpdatePage(report.id, page.id, { title: note.raw.title, body: note.raw.body });
    else onUpdate(report.id, { title: note.raw.title, body: note.raw.body });
  };
  // "Saved as written" is said once: it goes when another report opens.
  useEffect(() => clearRawNotesExcept(report.id), [report.id]);
  /** A new tab: its notes are tidied first; on any failure they're saved as written. */
  const addTab = async (name: string, notes = "") => {
    const raw = { title: name.trim(), body: notes.trim() };
    const asWritten = { title: raw.title || firstLine(raw.body, 60, "New tab"), body: raw.body };
    let draft = asWritten;
    let note: TidyNote | null = null;
    if (raw.body && raw.body.length <= 20_000) {
      const tidied = await tidyUp({ kind: "page", ...(raw.title ? { title: raw.title } : {}), text: raw.body });
      if (!tidied) note = { kind: "raw" };
      else {
        draft = { title: tidied.title.slice(0, 60).trim() || asWritten.title, body: tidied.body };
        if (tidied.changed) note = { kind: "tidied", raw: asWritten, tidied: draft };
      }
    }
    const pageId = await onAddPage(report.id, draft.title, draft.body);
    if (note) setTidyNote(tidyKey.page(report.id, pageId), note);
    setTab(pageId);
  };

  const copy = async () => {
    const text = page ? `# ${report.title}: ${page.title}\n\n${page.body}` : `# ${report.title}\n\n${report.body}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard refused */
    }
  };

  const onInTheWorks = anyPublic && !report.hiddenFromPublic;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicReportUrl(report.number));
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 1500);
    } catch {
      /* clipboard refused */
    }
  };

  const createdBy = report.reporter || (report.createdBy.startsWith("api:") ? null : report.createdBy.split("@")[0]);
  const meta = [
    sheet && REPORT_TYPE_LABELS[report.type].one,
    createdBy && `by ${createdBy}`,
    report.source && report.source !== "orbit" && `via ${report.source}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Shell
      aria-label={sheet ? undefined : REPORT_TYPE_LABELS[report.type].one}
      className={sheet ? "flex-1 min-h-0 flex flex-col overflow-hidden" : "w-full h-full rounded-[12px] shrink-0"}
    >
      <div className={sheet ? "shrink-0 pl-5 pr-2.5 pb-1" : cn("progressive-blur-top py-3", wide ? "pl-6 pr-3" : "px-4")}>
        {!sheet && <ProgressiveBlurBackdrop direction="top" />}
        <div className="relative z-20 flex items-center justify-between gap-2">
          <div className={cn("min-w-0 flex items-center gap-1.5 text-[var(--text-tertiary)]", sheet ? "text-[13px]" : "text-[12px]")}>
            <span className="tabular-nums">#{report.number}</span>
            {/* Phones: the header is all actions, so the type moves to the line under the chips. */}
            {!sheet && (
              <>
                <span>·</span>
                <span className="truncate">{REPORT_TYPE_LABELS[report.type].one}</span>
              </>
            )}
            {readOnly && (
              <span
                className="shrink-0 inline-flex items-center gap-1 h-[var(--ctrl-chip-h)] max-md:h-6 px-2 rounded-full bg-[var(--bg-hover)] text-[11.5px] font-medium text-[var(--text-secondary)] whitespace-nowrap"
                title="This item belongs to another team's public workspace. You can read it and comment, but not edit it."
              >
                <Lock style={{ width: "var(--icon-sm)", height: "var(--icon-sm)" }} strokeWidth={1.75} aria-hidden />
                Read-only · Public team
              </span>
            )}
            <SaveIndicator busy={saveBusy} failed={failedEdits} onRetry={retrySaves} touch={sheet} />
          </div>
          <div className={cn("shrink-0 flex items-center", sheet ? "gap-0" : "gap-1")}>
            {onAskAI && (
              <Button
                variant="ghost"
                size={actionSize}
                onClick={() => onAskAI(report)}
                aria-label="Ask AI about this report"
                title="Ask AI: update or add to this report"
              >
                <Sparkles className={actionIcon} strokeWidth={1.75} />
              </Button>
            )}
            <Button variant="ghost" size={actionSize} onClick={copy} aria-label="Copy as markdown" title="Copy as markdown">
              {copied ? <Check className={actionIcon} strokeWidth={1.75} /> : <Copy className={actionIcon} strokeWidth={1.75} />}
            </Button>
            {sheet ? (
              // Phones: a link to copy only while there is one; the globe toggle beside Delete says why not.
              onInTheWorks && (
                <Button variant="ghost" size={actionSize} onClick={copyLink} aria-label="Copy public link" title="Copy public link">
                  {linkCopied ? <Check className={actionIcon} strokeWidth={1.75} /> : <Link className={actionIcon} strokeWidth={1.75} />}
                </Button>
              )
            ) : (
            /* A disabled button gets no hover, so the reason sits on its wrapper. */
            <span
              className="inline-flex"
              title={
                onInTheWorks
                  ? linkCopied
                    ? "Public link copied"
                    : "Copy public link"
                  : anyPublic
                    ? "Hidden from In the Works, so there's no public link"
                    : "No public project, so there's no public link"
              }
            >
              <Button variant="ghost" size={actionSize} onClick={copyLink} disabled={!onInTheWorks} aria-label="Copy public link">
                {linkCopied ? <Check className={actionIcon} strokeWidth={1.75} /> : <Globe className={actionIcon} strokeWidth={1.75} />}
              </Button>
            </span>
            )}
            <Button
              variant="ghost"
              size={actionSize}
              onClick={() => {
                if (madeTask) return;
                onMakeTask(report);
                setMadeTask(true);
              }}
              aria-label="Make a task in my Inbox"
              title={madeTask ? "Added to your Inbox" : "Make a task in my Inbox"}
            >
              {madeTask ? (
                <CheckCircle2 className={cn(actionIcon, "text-[var(--status-success)]")} strokeWidth={1.75} />
              ) : (
                <Plus className={actionIcon} strokeWidth={1.75} />
              )}
            </Button>
            {sheet && !readOnly && (
              <PublicIconToggle
                on={onInTheWorks}
                onToggle={() => update({ hiddenFromPublic: !report.hiddenFromPublic })}
                blocked={
                  anyPublic
                    ? null
                    : reportProjects.length === 1 && project
                      ? `Project “${project.name}” isn't public, so this report stays private.`
                      : project
                        ? "None of its projects is public, so this report stays private."
                        : "No project, so this report stays private."
                }
              />
            )}
            {readOnly ? null : confirmDelete ? (
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  onDelete(report.id);
                  onClose();
                }}
                onBlur={() => setConfirmDelete(false)}
                autoFocus
              >
                Delete for everyone
              </Button>
            ) : (
              <Button variant="danger" size={actionSize} onClick={() => setConfirmDelete(true)} aria-label="Delete report" title="Delete">
                <Trash2 className={actionIcon} strokeWidth={1.75} />
              </Button>
            )}
            {onTogglePin && (
              <Button
                variant="ghost"
                size={actionSize}
                onClick={onTogglePin}
                aria-pressed={!!pinned}
                aria-label={pinned ? "Unpin" : "Pin open"}
                title={pinned ? "Pinned: only the X closes it. Click to unpin." : "Pin open, so Escape or a click outside won't close it"}
                className={pinned ? "!text-[var(--accent-primary)] bg-[var(--accent-soft)]" : undefined}
              >
                {pinned ? <PinOff className={actionIcon} strokeWidth={1.75} /> : <Pin className={actionIcon} strokeWidth={1.75} />}
              </Button>
            )}
            <Button variant="ghost" size={actionSize} onClick={onClose} aria-label="Close">
              <X className={actionIcon} strokeWidth={1.75} />
            </Button>
          </div>
        </div>
      </div>

      <div
        className={cn(
          "flex-1 overflow-y-auto space-y-3.5",
          // On a phone the last lines of the notes scroll clear of the voice orb and the home indicator.
          sheet ? "px-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] overscroll-contain [-webkit-overflow-scrolling:touch]" : "pb-10",
          sheet ? null : wide ? "px-6 md:px-12 pt-2 [&>*]:max-w-[760px] [&>*]:mx-auto" : "px-4"
        )}
      >
        <textarea
          value={title}
          rows={1}
          readOnly={readOnly}
          aria-readonly={readOnly || undefined}
          onChange={(e) => {
            if (readOnly) return;
            forgetTidy(tidyKey.report(report.id));
            setTitle(e.target.value);
            draft.current.title = e.target.value;
            setTitlePending(true);
            if (timer.current) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(saveTitle, TITLE_SAVE_DELAY_MS);
          }}
          onBlur={saveTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
          ref={(el) => {
            if (el) {
              el.style.height = "auto";
              el.style.height = `${el.scrollHeight}px`;
            }
          }}
          className={cn(
            "block w-full resize-none bg-transparent text-[17px] max-md:!text-[19px] leading-[1.35] font-semibold tracking-[-0.015em] text-[var(--text-primary)] outline-none",
            // Phones: three lines at most before the rest; longer titles scroll in place.
            sheet && "max-h-[calc(3*1.35em)] overflow-y-auto overscroll-contain"
          )}
        />

        {/* Stage (phones: a chip in the row below) */}
        {!sheet && (
        <div role="radiogroup" aria-label="Stage" className="flex flex-wrap items-center gap-1.5">
          {REPORT_STATUSES.map((s) => {
            const on = report.status === s;
            return (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={readOnly}
                onClick={() => !on && update({ status: s })}
                className={cn(
                  "shrink-0 inline-flex items-center gap-1.5 h-7 max-md:h-9 px-2.5 max-md:px-3.5 rounded-full text-[12.5px] max-md:text-[13.5px] font-medium leading-none cursor-pointer touch-manipulation max-md:active:scale-[0.97] transition-[color,background-color,transform] duration-150 select-none",
                  on
                    ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                    : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                  readOnly && "cursor-default disabled:opacity-60 disabled:hover:text-[var(--text-secondary)]"
                )}
              >
                {REPORT_STATUS_LABELS[s]}
              </button>
            );
          })}
        </div>
        )}

        {/* Project, priority, owners. Read-only: the fieldset disables every picker at once. */}
        <fieldset
          disabled={readOnly}
          className={cn("m-0 p-0 border-0 min-w-0 flex flex-wrap items-center gap-1.5", readOnly && "[&_button]:cursor-default [&_button]:opacity-80")}
        >
          {sheet && (
            <Picker label="Stage" width={190} trigger={<span className="text-[var(--text-primary)]">{REPORT_STATUS_LABELS[report.status]}</span>}>
              {(close) =>
                REPORT_STATUSES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    role="menuitemradio"
                    aria-checked={st === report.status}
                    className={option}
                    onClick={() => {
                      close();
                      if (st !== report.status) update({ status: st });
                    }}
                  >
                    <span className="flex-1">{REPORT_STATUS_LABELS[st]}</span>
                    {st === report.status && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={1.75} />}
                  </button>
                ))
              }
            </Picker>
          )}
          <Picker
            label="Projects"
            title={reportProjects.length > 1 ? `Projects: ${reportProjects.map((p) => p.name).join(", ")}` : undefined}
            trigger={
              <>
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: project ? cssColor(project.color) : "var(--border-strong)" }} />
                <span className="max-w-[140px] truncate">{project?.name ?? "No project"}</span>
                {reportProjects.length > 1 && <span className="tabular-nums text-[var(--text-tertiary)]">+{reportProjects.length - 1}</span>}
                {anyPublic && <Globe className="w-3.5 h-3.5 opacity-70" strokeWidth={1.75} aria-label="Public" />}
              </>
            }
          >
            {(close) => (
              <>
                {/* Several can be on; the first one picked stays the primary. */}
                {projects.map((p) => {
                  const on = projectIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={on}
                      className={option}
                      onClick={() => toggle("projects", p.id)}
                    >
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cssColor(p.color) }} />
                      <span className="flex-1 truncate">{p.name}</span>
                      {p.isPublic && <Globe className="w-3.5 h-3.5 text-[var(--text-tertiary)]" strokeWidth={1.75} />}
                      {on && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={1.75} />}
                    </button>
                  );
                })}
                <NewProjectRow
                  onCreate={async (name) => {
                    const id = await onCreateProject(name);
                    close();
                    toggle("projects", id);
                  }}
                />
              </>
            )}
          </Picker>

          {teams.length > 0 && (
            <Picker
              label="Teams"
              title={reportTeams.length > 0 ? `Teams: ${reportTeams.map((t) => t.name).join(", ")}` : "Pick the teams that handle it"}
              trigger={
                reportTeams.length > 0 ? (
                  <>
                    <Users className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} style={{ color: cssColor(reportTeams[0]!.color) }} />
                    {/* Phones: the team's colour and a count, so a tagged report adds no row of chips. */}
                    {!sheet && <span className="max-w-[140px] truncate text-[var(--text-primary)]">{reportTeams[0]!.name}</span>}
                    {(reportTeams.length > 1 || sheet) && (
                      <span className="tabular-nums text-[var(--text-tertiary)]">
                        {sheet ? reportTeams.length : `+${reportTeams.length - 1}`}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <Users className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} style={{ color: "var(--text-tertiary)" }} />
                    {/* Phones: an unset picker is just its icon, so the chips fit two rows. */}
                    {!sheet && <span>Team</span>}
                  </>
                )
              }
            >
              {() =>
                teams.map((t) => {
                  const on = teamIds.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={on}
                      className={option}
                      onClick={() => toggle("teams", t.id)}
                    >
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cssColor(t.color) }} />
                      <span className="flex-1 truncate">{t.name}</span>
                      {on && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={1.75} />}
                    </button>
                  );
                })
              }
            </Picker>
          )}

          <Picker
            label="Priority"
            width={170}
            trigger={
              <>
                <Flag className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} style={{ color: report.priority ? PRIORITY_COLOR[report.priority] : undefined }} />
                {/* Phones: an unset picker is just its icon, so the chips fit two rows. */}
                {(report.priority || !sheet) && <span className="capitalize">{report.priority ?? "No priority"}</span>}
              </>
            }
          >
            {(close) =>
              [...[...REPORT_PRIORITIES].reverse(), null].map((p) => (
                <button
                  key={p ?? "none"}
                  type="button"
                  className={option}
                  onClick={() => {
                    close();
                    if (p !== report.priority) update({ priority: p });
                  }}
                >
                  <Flag className="w-3.5 h-3.5" strokeWidth={1.75} style={{ color: p ? PRIORITY_COLOR[p] : "var(--text-tertiary)" }} />
                  <span className="flex-1 capitalize">{p ?? "No priority"}</span>
                  {p === report.priority && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={1.75} />}
                </button>
              ))
            }
          </Picker>

          <Picker
            label="Owners"
            width={250}
            trigger={
              report.owners.length > 0 ? (
                <>
                  <OwnerStack owners={report.owners} users={users} size={18} />
                  <span className="max-w-[140px] truncate">
                    {report.owners.length === 1 ? userLabel(users, report.owners[0] ?? "") : `${report.owners.length} owners`}
                  </span>
                </>
              ) : (
                <>
                  <UserPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                  {!sheet && <span>Assign</span>}
                </>
              )
            }
          >
            {() =>
              users.map((u) => {
                const on = report.owners.includes(u.email);
                return (
                  <button
                    key={u.email}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={on}
                    className={option}
                    onClick={() =>
                      update({ owners: on ? report.owners.filter((e) => e !== u.email) : [...report.owners, u.email] })
                    }
                  >
                    <span className="w-6 h-6 shrink-0 inline-flex items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] text-[10px] font-semibold">
                      {initials(u)}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block truncate">{u.name || u.email.split("@")[0]}</span>
                      <span className="block truncate orbit-meta text-[var(--text-tertiary)]">{u.email}</span>
                    </span>
                    {on && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={1.75} />}
                  </button>
                );
              })
            }
          </Picker>

          <Picker
            label="Target"
            width={232}
            title={report.target ? `Target: ${report.target}` : "Set a target pickup window"}
            trigger={
              <>
                <CalendarDays
                  className="w-3.5 h-3.5 shrink-0"
                  strokeWidth={1.75}
                  style={{ color: report.target ? undefined : "var(--text-tertiary)" }}
                />
                {(report.target || !sheet) && (
                  <span className={cn("max-w-[140px] truncate", report.target && "text-[var(--text-primary)]")}>
                    {report.target ?? "Target"}
                  </span>
                )}
              </>
            }
          >
            {(close) => (
              <TargetOptions
                value={report.target ?? null}
                onPick={(target) => {
                  close();
                  if (target !== (report.target ?? null)) update({ target });
                }}
              />
            )}
          </Picker>

          <NeedsInfoToggle on={!!report.needsInfo} onToggle={() => update({ needsInfo: !report.needsInfo })} />

          {!sheet && anyPublic && !readOnly && (
            <PublicToggle
              on={!report.hiddenFromPublic}
              onToggle={() => update({ hiddenFromPublic: !report.hiddenFromPublic })}
              label="Show on In the Works"
              title={`${report.hiddenFromPublic ? "Hidden from In the Works" : "Shown on In the Works"}. Owners and emails always stay private.`}
            />
          )}
        </fieldset>


        {meta && <p className="orbit-meta text-[var(--text-tertiary)]">{meta}</p>}

        <ReportTimeline report={report} />

        <div className="pt-2.5 border-t border-[var(--border-hairline)] space-y-2">
          {/* One row: the tab picker, and beside it Notes | Comments on phones or a jump to the comments on wide screens. */}
          <div className={cn("flex justify-between gap-2", sheet ? "items-center" : "items-start")}>
            <div className="min-w-0 flex-1">
              <PageTabs
                dropdown={sheet}
                readOnly={readOnly}
                tabs={orderTabs(pages, pinnedId)}
                mainId={OVERVIEW}
                active={tab}
                mainHasMenu={pinnedId !== null}
                suggestions={PAGE_SUGGESTIONS}
                addHint="Add a tab (fix notes, proof…)"
                menuHint={(isPage) => (isPage ? "Rename, pin, share or delete this tab" : "Pin as readme")}
                renderLabel={(t, title) => (
                  <TabMarks tab={t} pinnedId={pinnedId} shown={anyPublic && !report.hiddenFromPublic}>
                    {title}
                  </TabMarks>
                )}
                renderSettings={(t, touch) => (
                  <TabSettings
                    tab={t}
                    pinnedId={pinnedId}
                    canPublish={anyPublic}
                    reportHidden={report.hiddenFromPublic}
                    onPin={(pageId) => {
                      haptic("light");
                      return onPinPage(report.id, pageId);
                    }}
                    onSetPublic={(pageId, isPublic) => {
                      haptic("light");
                      return onSetPagePublic(report.id, pageId, isPublic);
                    }}
                    touch={touch}
                  />
                )}
                onSelect={setTab}
                notesPlaceholder="Notes (optional). AI tidies them into the tab."
                onAdd={addTab}
                onRename={(pageId, title) => {
                  forgetTidy(tidyKey.page(report.id, pageId));
                  onUpdatePage(report.id, pageId, { title });
                }}
                onDelete={(pageId) => {
                  // Phones can delete a tab that isn't open: then stay where you are.
                  if (tab === pageId) setTab(pinnedId && pinnedId !== pageId ? pinnedId : OVERVIEW);
                  onDeletePage(report.id, pageId);
                }}
              />
            </div>
            {sheet ? (
              <NotesCommentsToggle value={pane} onChange={setPane} count={commentCount} />
            ) : (
              <CommentJumpChip count={commentCount} targetRef={commentsRef} />
            )}
          </div>
          {/* The notes stay mounted while comments show, so nothing typed is dropped and the caret comes back. */}
          <div hidden={sheet && pane === "comments"} className="space-y-2">
            {!readOnly && <TidyLine note={tidyNote} onUndo={undoTidy} />}
            {readOnly ? (
              (page ? page.body : report.body).trim() ? (
                <MarkdownView key={`${report.id}:${page?.id ?? "overview"}`} markdown={page ? page.body : report.body} users={users} />
              ) : (
                <p className="orbit-meta text-[var(--text-tertiary)]">Nothing written here yet.</p>
              )
            ) : page ? (
              <NotesEditor
                key={`${report.id}:${page.id}`}
                value={page.body}
                onChange={(body) => {
                  forgetTidy(tidyKey.page(report.id, page.id), body);
                  onUpdatePage(report.id, page.id, { body });
                }}
                upload={reportsApi.uploadFile}
                autoHeight
                placeholder="Write it down: what was fixed, how it was tested, screenshots as proof…"
                users={users}
                onPendingChange={setEditorPending}
              />
            ) : (
              <NotesEditor
                key={report.id}
                value={report.body}
                onChange={(body) => {
                  forgetTidy(tidyKey.report(report.id), body);
                  onUpdate(report.id, { body });
                }}
                upload={reportsApi.uploadFile}
                autoHeight
                placeholder="Describe it in markdown: steps, expected, actual, screenshots…"
                users={users}
                onPendingChange={setEditorPending}
              />
            )}
          </div>
          {sheet && pane === "comments" && (
            <ReportComments key={commentTab} report={report} tabKey={commentTab} users={users} compact />
          )}
        </div>

        {/* Wide screens: this tab's comments under its notes, past a hairline. */}
        {!sheet && <ReportComments key={commentTab} report={report} tabKey={commentTab} users={users} compact={false} sectionRef={commentsRef} />}
      </div>
    </Shell>
  );
}
