import { useEffect, useRef, useState, type FocusEvent, type ReactNode } from "react";
import {
  REPORT_PRIORITIES,
  REPORT_STATUSES,
  REPORT_STATUS_LABELS,
  REPORT_TARGET_PRESETS,
  REPORT_TYPE_LABELS,
  type Report,
  type ReportPage,
  type ReportPriority,
  type ReportProject,
  type ReportUser,
  type UpdateReportInput,
} from "@orbit/shared";
import { NotesEditor } from "./editor/NotesEditor";
import { Button, FloatingPanel, Popover, PopoverContent, PopoverTrigger, ProgressiveBlurBackdrop, cn } from "./ui";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Flag,
  Globe,
  HelpCircle,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from "./ui/Icon";
import { NEEDS_INFO_STYLE } from "./ReportSignals";
import { OwnerStack, initials } from "../views/ReportBoardView";
import { cssColor } from "../lib/colors";
import { haptic } from "../lib/haptics";
import { publicReportUrl, reportsApi } from "../lib/reportsApi";
import { clearRawNotesExcept, clearTidyNote, firstLine, getTidyNote, sameText, setTidyNote, tidyKey, tidyUp, useTidyNoteFor, type TidyNote } from "../lib/reportTidy";
import { ReportTimeline } from "./ReportTimeline";

interface ReportPanelProps {
  /** "overlay" is the wide sheet over the board; "sheet" fills a phone BottomSheet. */
  variant?: "panel" | "overlay" | "sheet";
  report: Report;
  projects: ReportProject[];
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
  onClose: () => void;
}

const TITLE_SAVE_DELAY_MS = 700;
const PRIORITY_COLOR: Record<ReportPriority, string> = {
  urgent: "var(--p1-urgent)",
  high: "var(--p2-high)",
  medium: "var(--p3-normal)",
  low: "var(--p4-low)",
};

const pill =
  "h-6 max-md:h-9 pl-2 pr-1.5 max-md:pl-3 max-md:pr-2.5 inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12px] max-md:text-[13.5px] font-medium leading-none text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] active:bg-[var(--bg-hover)] max-md:active:scale-[0.97] transition-[color,background-color,border-color,transform] duration-150 cursor-pointer touch-manipulation select-none";
/** A pill without the picker's chevron, for on/off toggles. */
const pillToggle = pill.replace("pr-1.5", "pr-2").replace("max-md:pr-2.5", "max-md:pr-3");
const pillOn = "!text-[var(--accent-primary)] !bg-[var(--accent-soft)] !border-transparent";
const notesField =
  "w-full resize-none px-2 py-1.5 max-md:px-3 max-md:py-2 rounded-[7px] max-md:rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[12.5px] leading-[18px] max-md:text-[16px] max-md:leading-[22px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none disabled:opacity-60";
const NOTES_PLACEHOLDER = "Notes (optional). AI tidies them into the tab.";
const option =
  "w-full flex items-center gap-2 px-2.5 py-1.5 max-md:px-3 max-md:min-h-[42px] max-md:gap-2.5 rounded-[8px] text-[13px] max-md:text-[14.5px] text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation";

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
      <Globe className="w-3 h-3 shrink-0" strokeWidth={1.75} />
      <span>{on ? "Public" : "Private"}</span>
    </button>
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
          <ChevronDown className="w-3 h-3 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} />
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

const OVERVIEW = "overview";
const PAGE_SUGGESTIONS = ["Fix notes", "Proof", "Test results"];

interface Tab {
  id: string;
  title: string;
  isPublic?: boolean;
}

/** Overview first, unless a page is pinned as the readme: then that page leads. */
function orderTabs(pages: ReportPage[], pinnedId: string | null): Tab[] {
  const overview: Tab = { id: OVERVIEW, title: "Overview" };
  const pinned = pinnedId ? pages.find((p) => p.id === pinnedId) : undefined;
  return pinned ? [pinned, overview, ...pages.filter((p) => p !== pinned)] : [overview, ...pages];
}

/**
 * Tabs over a report's markdown: Overview (the report itself), then any
 * pages added for fix notes, proof and so on. The open tab's menu renames,
 * pins, shares or deletes it.
 */
function PageTabs(props: PageTabsProps & { dropdown?: boolean }) {
  return props.dropdown ? <PageDropdown {...props} /> : <PageTabRow {...props} />;
}

interface PageTabsProps {
  pages: ReportPage[];
  active: string;
  /** The pinned page (an existing one), or null for Overview. */
  pinnedId: string | null;
  /** The project is public, so pages can be switched on for In the Works. */
  canPublish: boolean;
  /** The report itself is kept off In the Works. */
  reportHidden: boolean;
  onSelect: (id: string) => void;
  /** A name, notes, or both; notes are tidied by the AI before saving. */
  onAdd: (title: string, notes: string) => Promise<void>;
  onRename: (pageId: string, title: string) => void;
  onDelete: (pageId: string) => void;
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
}: Pick<PageTabsProps, "pinnedId" | "canPublish" | "reportHidden" | "onPin" | "onSetPublic"> & { tab: Tab; touch?: boolean }) {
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
          <Pin className={icon} strokeWidth={1.5} /> Pin as readme
        </button>
      )}
      {pinned && isPage && (
        <button type="button" className={row} onClick={() => void run(() => onPin(null))}>
          <PinOff className={icon} strokeWidth={1.5} /> Unpin
        </button>
      )}
      {isPage &&
        (canPublish ? (
          <>
            <div className={cn(touch ? "px-2.5 py-1" : "px-2 py-1", "flex items-center justify-between gap-2")}>
              <span className={cn("text-[var(--text-secondary)]", touch ? "text-[14px]" : "text-[13px]")}>In the Works</span>
              <PublicToggle
                on={!!tab.isPublic}
                onToggle={() => void run(() => onSetPublic(tab.id, !tab.isPublic))}
                label="Show this tab on In the Works"
                title={tab.isPublic ? "This tab shows on In the Works. Click to make it private." : "Only Orbit users see this tab. Click to show it on In the Works."}
              />
            </div>
            {tab.isPublic && reportHidden && <p className={note}>Shows once the report is on In the Works.</p>}
          </>
        ) : (
          <p className={note}>The project isn&apos;t public, so this tab stays private.</p>
        ))}
      {error && <p className={cn(note, "!text-[var(--p1-urgent)]")}>{error}</p>}
    </div>
  );
}

/** A pin before a pinned tab's title, a globe after a public one. */
function TabMarks({ tab, pinnedId, shown, children }: { tab: Tab; pinnedId: string | null; shown: boolean; children: ReactNode }) {
  return (
    <>
      {tab.id === pinnedId && <Pin className="w-3 h-3 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} aria-label="Pinned" />}
      {children}
      {shown && tab.isPublic && (
        <Globe className="w-3 h-3 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} aria-label="On In the Works" />
      )}
    </>
  );
}

/** Phones: one dropdown holds every tab, plus rename, pin, share, delete and add. */
function PageDropdown({
  pages,
  active,
  pinnedId,
  canPublish,
  reportHidden,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onPin,
  onSetPublic,
}: PageTabsProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [rename, setRename] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tabs = orderTabs(pages, pinnedId);
  const current = tabs.find((t) => t.id === active) ?? tabs[0]!;
  const isPage = current.id !== OVERVIEW;
  const used = new Set(pages.map((p) => p.title.toLowerCase()));
  const shown = canPublish && !reportHidden;

  const commitRename = () => {
    const next = rename.trim();
    if (isPage && next && next !== current.title) onRename(current.id, next);
  };
  const add = async (title: string) => {
    const next = title.trim();
    if ((!next && !notes.trim()) || busy) return;
    setBusy(true);
    try {
      await onAdd(next, notes);
      setName("");
      setNotes("");
      setError(null);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add the tab.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) {
          setRename(current.title);
          setConfirmDelete(false);
          setError(null);
        } else commitRename();
        setOpen(o);
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" data-haptic aria-label={`Page: ${current.title}. Switch page`} className={pill}>
          <TabMarks tab={current} pinnedId={pinnedId} shown={shown}>
            <span className="max-w-[200px] truncate text-[var(--text-primary)]">{current.title}</span>
          </TabMarks>
          {pages.length > 0 && <span className="tabular-nums text-[var(--text-tertiary)]">{tabs.length}</span>}
          <ChevronDown className="w-3 h-3 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[280px] max-w-[calc(100vw-2rem)] p-1.5">
        <div role="listbox" aria-label="Pages" className="max-h-[220px] overflow-y-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="option"
              aria-selected={t.id === current.id}
              className={cn(option, "h-10")}
              onClick={() => {
                commitRename();
                onSelect(t.id);
                setOpen(false);
              }}
            >
              <TabMarks tab={t} pinnedId={pinnedId} shown={shown}>
                <span className="flex-1 truncate text-[14px]">{t.title}</span>
              </TabMarks>
              {t.id === current.id && <Check className="w-4 h-4 text-[var(--accent-primary)]" strokeWidth={2} />}
            </button>
          ))}
        </div>

        {(isPage || pinnedId) && (
          <div className="mt-1 pt-1.5 border-t border-[var(--border-hairline)] space-y-1">
            {isPage && (
              <input
                value={rename}
                maxLength={60}
                aria-label="Rename this tab"
                onChange={(e) => setRename(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitRename();
                    setOpen(false);
                  }
                }}
                className="w-full h-10 px-3 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[16px] text-[var(--text-primary)] outline-none"
              />
            )}
            <TabSettings
              key={current.id}
              tab={current}
              pinnedId={pinnedId}
              canPublish={canPublish}
              reportHidden={reportHidden}
              onPin={onPin}
              onSetPublic={onSetPublic}
              touch
            />
            {isPage &&
              (confirmDelete ? (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="flex-1 h-9 rounded-[8px] text-[13px] bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onDelete(current.id);
                    }}
                    className="flex-1 h-9 rounded-[8px] text-[13px] font-medium text-white cursor-pointer"
                    style={{ backgroundColor: "var(--p1-urgent)" }}
                  >
                    Delete “{current.title}”
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className={cn(option, "h-10 text-[var(--p1-urgent)]")}
                >
                  <Trash2 className="w-4 h-4" strokeWidth={1.5} /> Delete this tab
                </button>
              ))}
          </div>
        )}

        <div className="mt-1 pt-1.5 border-t border-[var(--border-hairline)] space-y-1.5">
          <div className="flex items-center gap-2 h-10 px-2.5">
            <Plus className="w-4 h-4 text-[var(--text-tertiary)] shrink-0" strokeWidth={1.75} />
            <input
              value={name}
              maxLength={60}
              placeholder="New tab"
              aria-label="New tab name"
              enterKeyHint="done"
              disabled={busy}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void add(name);
                }
              }}
              className="flex-1 min-w-0 bg-transparent text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
            />
          </div>
          <div className="px-1">
            <textarea
              value={notes}
              rows={3}
              disabled={busy}
              aria-label="New tab notes"
              placeholder={NOTES_PLACEHOLDER}
              onChange={(e) => {
                setNotes(e.target.value);
                setError(null);
              }}
              className={notesField}
            />
          </div>
          {(name.trim() || notes.trim()) && (
            <div className="flex justify-end px-1">
              <Button variant="primary" className="h-9 px-4 text-[13.5px] rounded-full" disabled={busy} onClick={() => void add(name)}>
                {busy ? (notes.trim() ? "Tidying up..." : "Adding...") : "Add tab"}
              </Button>
            </div>
          )}
          <div className="flex flex-wrap gap-1.5 px-2.5 pb-1">
            {PAGE_SUGGESTIONS.filter((x) => !used.has(x.toLowerCase())).map((x) => (
              <button
                key={x}
                type="button"
                disabled={busy}
                onClick={() => void add(x)}
                className="inline-flex items-center h-8 px-2.5 rounded-full text-[13px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)] cursor-pointer"
              >
                {x}
              </button>
            ))}
          </div>
          {error && <p className="px-2.5 orbit-meta text-[var(--p1-urgent)]">{error}</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Desktop: a row of tabs; click the open tab again to rename, pin, share or delete it. */
function PageTabRow({
  pages,
  active,
  pinnedId,
  canPublish,
  reportHidden,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onPin,
  onSetPublic,
}: PageTabsProps) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [rename, setRename] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const addArea = useRef<HTMLDivElement>(null);

  const add = async (title: string) => {
    const next = title.trim();
    if ((!next && !notes.trim()) || busy) return;
    setBusy(true);
    try {
      await onAdd(next, notes);
      setAdding(false);
      setName("");
      setNotes("");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add the tab.");
    } finally {
      setBusy(false);
    }
  };
  const cancelAdd = () => {
    setAdding(false);
    setName("");
    setNotes("");
    setError(null);
  };
  // Closes the empty add form once focus leaves both the name and the notes.
  const blurAdd = (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && (to === nameRef.current || addArea.current?.contains(to))) return;
    if (!name.trim() && !notes.trim() && !busy) setAdding(false);
  };
  const tabs = orderTabs(pages, pinnedId);
  const used = new Set(pages.map((p) => p.title.toLowerCase()));
  const shown = canPublish && !reportHidden;

  return (
    <div className="space-y-1.5">
      <div role="tablist" aria-label="Pages" className="flex flex-wrap items-center gap-1.5">
        {tabs.map((t) => {
          const on = t.id === active;
          const isPage = t.id !== OVERVIEW;
          // Overview has a menu only when another tab is pinned (to pin it back).
          const hasMenu = isPage || pinnedId !== null;
          const tabButton = (
            <Button
              key={t.id}
              role="tab"
              aria-selected={on}
              size="sm"
              variant={on ? "subtle" : "ghost"}
              className="shrink-0 whitespace-nowrap max-md:h-8 max-w-[180px]"
              onClick={() => {
                if (on && hasMenu) {
                  setRename(t.title);
                  setConfirmDelete(false);
                  setMenuFor(t.id);
                } else onSelect(t.id);
              }}
              title={on && hasMenu ? (isPage ? "Rename, pin, share or delete this tab" : "Pin as readme") : undefined}
            >
              <TabMarks tab={t} pinnedId={pinnedId} shown={shown}>
                <span className="truncate">{t.title}</span>
              </TabMarks>
              {on && hasMenu && <ChevronDown className="w-3 h-3 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} />}
            </Button>
          );
          if (!hasMenu) return tabButton;
          return (
            <Popover
              key={t.id}
              open={menuFor === t.id}
              onOpenChange={(o) => {
                if (!o) {
                  const next = rename.trim();
                  if (isPage && next && next !== t.title) onRename(t.id, next);
                  setMenuFor(null);
                }
              }}
            >
              <PopoverTrigger asChild>{tabButton}</PopoverTrigger>
              <PopoverContent align="start" className="w-[240px] max-w-[calc(100vw-2rem)] space-y-2">
                {isPage && (
                  <input
                    value={rename}
                    maxLength={60}
                    aria-label="Tab name"
                    onChange={(e) => setRename(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const next = rename.trim();
                        if (next && next !== t.title) onRename(t.id, next);
                        setMenuFor(null);
                      }
                    }}
                    className="w-full px-2 py-1.5 max-md:h-10 max-md:px-3 rounded-[7px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[13px] max-md:text-[16px] text-[var(--text-primary)] outline-none"
                  />
                )}
                <TabSettings
                  tab={t}
                  pinnedId={pinnedId}
                  canPublish={canPublish}
                  reportHidden={reportHidden}
                  onPin={onPin}
                  onSetPublic={onSetPublic}
                />
                {isPage && (
                  <div className="pt-2 border-t border-[var(--border-hairline)]">
                    {confirmDelete ? (
                      <div className="space-y-1.5">
                        <p className="px-1 orbit-meta text-[var(--text-secondary)]">Delete “{t.title}” and its notes?</p>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            className="flex-1 px-2 py-1 rounded-[7px] text-[12.5px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMenuFor(null);
                              onDelete(t.id);
                            }}
                            className="flex-1 px-2 py-1 rounded-[7px] text-[12.5px] font-medium text-white cursor-pointer"
                            style={{ backgroundColor: "var(--p1-urgent)" }}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="w-full flex items-center gap-2 px-2 py-1.5 rounded-[7px] text-[13px] text-[var(--p1-urgent)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} /> Delete tab
                      </button>
                    )}
                  </div>
                )}
              </PopoverContent>
            </Popover>
          );
        })}
        {adding ? (
          <input
            ref={nameRef}
            autoFocus
            value={name}
            maxLength={60}
            disabled={busy}
            aria-label="New tab name"
            placeholder="Tab name"
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void add(name);
              }
              if (e.key === "Escape") {
                e.stopPropagation();
                cancelAdd();
              }
            }}
            onBlur={blurAdd}
            className="h-7 max-md:h-9 w-[140px] max-md:w-[168px] px-2 max-md:px-3 rounded-[7px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[12px] max-md:text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
          />
        ) : (
          <Button size="icon" variant="ghost" onClick={() => setAdding(true)} aria-label="Add a tab" title="Add a tab (fix notes, proof…)">
            <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
          </Button>
        )}
      </div>
      {adding && (
        <div ref={addArea} className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {PAGE_SUGGESTIONS.filter((s) => !used.has(s.toLowerCase())).map((s) => (
              <button
                key={s}
                type="button"
                disabled={busy}
                // Keeps the name field focused, so it doesn't close first.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void add(s)}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)] cursor-pointer"
              >
                {s}
              </button>
            ))}
          </div>
          <textarea
            value={notes}
            rows={3}
            disabled={busy}
            aria-label="New tab notes"
            placeholder={NOTES_PLACEHOLDER}
            onChange={(e) => {
              setNotes(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void add(name);
              }
              if (e.key === "Escape") {
                e.stopPropagation();
                cancelAdd();
              }
            }}
            onBlur={blurAdd}
            className={notesField}
          />
          {(name.trim() || notes.trim()) && (
            <div className="flex justify-end gap-1.5">
              <Button size="sm" variant="ghost" disabled={busy} onClick={cancelAdd}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void add(name)}>
                {busy ? (notes.trim() ? "Tidying up..." : "Adding...") : "Add tab"}
              </Button>
            </div>
          )}
        </div>
      )}
      {error && <p className="orbit-meta text-[var(--p1-urgent)]">{error}</p>}
    </div>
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
      <HelpCircle className="w-3 h-3 shrink-0" strokeWidth={1.75} />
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
          {t === value && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={2} />}
        </button>
      ))}
      <div className="mt-1 pt-1 border-t border-[var(--border-hairline)]">
        <div className="flex items-center gap-2 h-8 px-2.5 max-md:h-[42px] max-md:px-3 max-md:gap-2.5">
          <Pencil className="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" strokeWidth={1.5} />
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
          {custom && text.trim() === custom && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" strokeWidth={2} />}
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
/** "Tidied by AI · Undo" under a report or tab the AI just wrote, or a note that it couldn't. */
function TidyLine({ note, onUndo }: { note: TidyNote | undefined; onUndo: () => void }) {
  if (!note) return null;
  return (
    <p aria-live="polite" className="flex items-center gap-1.5 orbit-meta text-[var(--text-tertiary)]">
      <Sparkles className="w-3 h-3 shrink-0" strokeWidth={1.75} />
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

  // ---- Title autosave, as in the task inspector ----------------------------
  const draft = useRef({ id: report.id, title: report.title, saved: report.title });
  const timer = useRef<number | null>(null);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const saveTitle = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const d = draft.current;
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

  const project = projects.find((p) => p.id === report.projectId);
  const sheet = variant === "sheet";
  const wide = variant === "overlay";
  const Shell = sheet ? "div" : FloatingPanel;
  const actionSize = sheet ? "touch" : "icon";
  const actionIcon = sheet ? "w-5 h-5" : "w-4 h-4";
  const update = (data: UpdateReportInput) => {
    haptic("light");
    onUpdate(report.id, data);
  };

  const page = pages.find((p) => p.id === tab) ?? null;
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
  const addTab = async (name: string, notes: string) => {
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

  const onInTheWorks = !!project?.isPublic && !report.hiddenFromPublic;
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
            <span>·</span>
            <span className="truncate">{REPORT_TYPE_LABELS[report.type].one}</span>
          </div>
          <div className="shrink-0 flex items-center gap-1">
            {onAskAI && (
              <Button
                variant="ghost"
                size={actionSize}
                onClick={() => onAskAI(report)}
                aria-label="Ask AI about this report"
                title="Ask AI: update or add to this report"
              >
                <Sparkles className={actionIcon} strokeWidth={1.5} />
              </Button>
            )}
            <Button variant="ghost" size={actionSize} onClick={copy} aria-label="Copy as markdown" title="Copy as markdown">
              {copied ? <Check className={actionIcon} strokeWidth={1.75} /> : <Copy className={actionIcon} strokeWidth={1.5} />}
            </Button>
            {/* A disabled button gets no hover, so the reason sits on its wrapper. */}
            <span
              className="inline-flex"
              title={
                onInTheWorks
                  ? linkCopied
                    ? "Public link copied"
                    : "Copy public link"
                  : project?.isPublic
                    ? "Hidden from In the Works, so there's no public link"
                    : "The project isn't public, so there's no public link"
              }
            >
              <Button variant="ghost" size={actionSize} onClick={copyLink} disabled={!onInTheWorks} aria-label="Copy public link">
                {linkCopied ? <Check className={actionIcon} strokeWidth={1.75} /> : <Globe className={actionIcon} strokeWidth={1.5} />}
              </Button>
            </span>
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
                <Plus className={actionIcon} strokeWidth={1.5} />
              )}
            </Button>
            {confirmDelete ? (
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
                <Trash2 className={actionIcon} strokeWidth={1.5} />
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
                {pinned ? <PinOff className={actionIcon} strokeWidth={1.5} /> : <Pin className={actionIcon} strokeWidth={1.5} />}
              </Button>
            )}
            <Button variant="ghost" size={actionSize} onClick={onClose} aria-label="Close">
              <X className={actionIcon} strokeWidth={1.5} />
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
          onChange={(e) => {
            forgetTidy(tidyKey.report(report.id));
            setTitle(e.target.value);
            draft.current.title = e.target.value;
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
          className="block w-full resize-none bg-transparent text-[17px] max-md:!text-[19px] leading-[1.35] font-semibold tracking-[-0.015em] text-[var(--text-primary)] outline-none"
        />

        {/* Stage */}
        <div role="radiogroup" aria-label="Stage" className="flex flex-wrap items-center gap-1.5">
          {REPORT_STATUSES.map((s) => {
            const on = report.status === s;
            return (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => !on && update({ status: s })}
                className={cn(
                  "shrink-0 inline-flex items-center gap-1.5 h-7 max-md:h-9 px-2.5 max-md:px-3.5 rounded-full text-[12.5px] max-md:text-[13.5px] font-medium leading-none cursor-pointer touch-manipulation max-md:active:scale-[0.97] transition-[color,background-color,transform] duration-150 select-none",
                  on
                    ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                    : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                )}
              >
                {REPORT_STATUS_LABELS[s]}
              </button>
            );
          })}
        </div>

        {/* Project, priority, owners */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Picker
            label="Project"
            trigger={
              <>
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: project ? cssColor(project.color) : "var(--border-strong)" }} />
                <span className="max-w-[140px] truncate">{project?.name ?? "No project"}</span>
                {project?.isPublic && <Globe className="w-3 h-3 opacity-70" strokeWidth={1.75} aria-label="Public" />}
              </>
            }
          >
            {(close) => (
              <>
                {[{ id: null as string | null, name: "No project", color: "" }, ...projects].map((p) => (
                  <button
                    key={p.id ?? "none"}
                    type="button"
                    className={option}
                    onClick={() => {
                      close();
                      if (p.id !== report.projectId) update({ project: p.id });
                    }}
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: p.color ? cssColor(p.color) : "var(--border-strong)" }} />
                    <span className="flex-1 truncate">{p.name}</span>
                    {"isPublic" in p && p.isPublic && <Globe className="w-3 h-3 text-[var(--text-tertiary)]" strokeWidth={1.75} />}
                    {p.id === report.projectId && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={2} />}
                  </button>
                ))}
                <NewProjectRow
                  onCreate={async (name) => {
                    const id = await onCreateProject(name);
                    close();
                    update({ project: id });
                  }}
                />
              </>
            )}
          </Picker>

          <Picker
            label="Priority"
            width={170}
            trigger={
              <>
                <Flag className="w-3 h-3 shrink-0" strokeWidth={1.75} style={{ color: report.priority ? PRIORITY_COLOR[report.priority] : undefined }} />
                <span className="capitalize">{report.priority ?? "No priority"}</span>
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
                  {p === report.priority && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={2} />}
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
                  <span>Assign</span>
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
                    {on && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={2} />}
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
                  className="w-3 h-3 shrink-0"
                  strokeWidth={1.75}
                  style={{ color: report.target ? undefined : "var(--text-tertiary)" }}
                />
                <span className={cn("max-w-[140px] truncate", report.target && "text-[var(--text-primary)]")}>
                  {report.target ?? "Target"}
                </span>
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

          {project?.isPublic && (
            <PublicToggle
              on={!report.hiddenFromPublic}
              onToggle={() => update({ hiddenFromPublic: !report.hiddenFromPublic })}
              label="Show on In the Works"
              title={`${report.hiddenFromPublic ? "Hidden from In the Works" : "Shown on In the Works"}. Owners and emails always stay private.`}
            />
          )}
        </div>


        {meta && <p className="orbit-meta text-[var(--text-tertiary)]">{meta}</p>}

        <ReportTimeline report={report} />

        <div className="pt-2.5 border-t border-[var(--border-hairline)] space-y-2">
          <PageTabs
            dropdown={sheet}
            pages={pages}
            active={tab}
            pinnedId={pinnedId}
            canPublish={!!project?.isPublic}
            reportHidden={report.hiddenFromPublic}
            onSelect={setTab}
            onAdd={addTab}
            onRename={(pageId, title) => {
              forgetTidy(tidyKey.page(report.id, pageId));
              onUpdatePage(report.id, pageId, { title });
            }}
            onDelete={(pageId) => {
              setTab(pinnedId && pinnedId !== pageId ? pinnedId : OVERVIEW);
              onDeletePage(report.id, pageId);
            }}
            onPin={(pageId) => {
              haptic("light");
              return onPinPage(report.id, pageId);
            }}
            onSetPublic={(pageId, isPublic) => {
              haptic("light");
              return onSetPagePublic(report.id, pageId, isPublic);
            }}
          />
          <TidyLine note={tidyNote} onUndo={undoTidy} />
          {page ? (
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
            />
          )}
        </div>
      </div>
    </Shell>
  );
}
