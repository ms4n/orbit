import { Fragment, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { BottomSheet, Button, Popover, PopoverContent, PopoverTrigger, cn } from "./ui";
import { Check, ChevronDown, ChevronLeft, ChevronRight, MoreHorizontal, Plus, Trash2 } from "./ui/Icon";

/** The chip look shared by the report pickers and the phone tab switcher. */
export const pill =
  "h-6 max-md:h-9 pl-2 pr-1.5 max-md:pl-3 max-md:pr-2.5 inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12px] max-md:text-[13.5px] font-medium leading-none text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] active:bg-[var(--bg-hover)] max-md:active:scale-[0.97] transition-[color,background-color,border-color,transform] duration-150 cursor-pointer touch-manipulation select-none";
/** One row in a picker or menu. */
export const option =
  "w-full flex items-center gap-2 px-2.5 py-1.5 max-md:px-3 max-md:min-h-[42px] max-md:gap-2.5 rounded-[8px] text-[13px] max-md:text-[14.5px] text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation";

export interface PageTab {
  id: string;
  title: string;
  isPublic?: boolean;
}

export interface PageTabsProps {
  /** Every tab in order, the main one (Overview, Notes) included. */
  tabs: PageTab[];
  /** The main tab's id: it can't be renamed, moved or deleted. */
  mainId: string;
  active: string;
  onSelect: (id: string) => void;
  /**
   * Rejects with a message to show (a duplicate name, too many tabs). With
   * `notesPlaceholder` set it also gets the notes typed for the new tab, and
   * a name may be left out when there are notes.
   */
  onAdd: (title: string, notes?: string) => Promise<void>;
  onRename: (pageId: string, title: string) => void;
  onDelete: (pageId: string) => void;
  /** Moves a page one place (-1: left or up, 1: right or down). Left out: no reordering. */
  onMove?: (pageId: string, direction: -1 | 1) => void;
  /** The main tab has a menu too (reports: to pin it back as the readme). */
  mainHasMenu?: boolean;
  /** Extra rows in a tab's menu (reports: pin and In the Works). */
  renderSettings?: (tab: PageTab, touch: boolean) => ReactNode;
  /** Wraps a tab's title (reports: a pin before it, a globe after it). */
  renderLabel?: (tab: PageTab, title: ReactNode) => ReactNode;
  /** Quick picks while adding a tab. */
  suggestions?: string[];
  /** Hover text on the + button. */
  addHint?: string;
  /** Hover text on the open tab, which opens its menu. */
  menuHint?: (isPage: boolean) => string;
  /** No more tabs past this many pages: the + goes away. */
  maxPages?: number;
  /** Turns on a notes field while adding a tab (reports: the AI tidies the notes). Left out: a name only. */
  notesPlaceholder?: string;
  /** View only (a cross-team public report): tabs can be read and switched, not added, renamed or deleted. */
  readOnly?: boolean;
}

const notesField =
  "w-full resize-none px-2 py-1.5 max-md:px-3 max-md:py-2 rounded-[7px] max-md:rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[12.5px] leading-[18px] max-md:text-[16px] max-md:leading-[22px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none disabled:opacity-60";

/**
 * The add-a-tab state both layouts share: the name, optional notes, and a
 * busy flag while onAdd runs (the notes may be going through the AI first).
 */
function useAddTab(onAdd: PageTabsProps["onAdd"], withNotes: boolean, done: () => void) {
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async (title: string) => {
    const next = title.trim();
    const text = withNotes ? notes : "";
    if ((!next && !text.trim()) || busy) return;
    setBusy(true);
    try {
      await (withNotes ? onAdd(next, text) : onAdd(next));
      setName("");
      setNotes("");
      setError(null);
      done();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add the tab.");
    } finally {
      setBusy(false);
    }
  };
  const reset = () => {
    setName("");
    setNotes("");
    setError(null);
  };
  /** Label for the Add button while it works. */
  const busyLabel = notes.trim() ? "Tidying up..." : "Adding...";
  return { name, setName, notes, setNotes, busy, error, setError, add, reset, busyLabel };
}

/**
 * Tabs over Markdown pages: the main body first, then extra pages. Desktop
 * gets a row of tabs, phones a chip that opens a bottom sheet (`dropdown`).
 * A tab's menu renames, moves or deletes it, plus whatever `renderSettings` adds.
 */
export function PageTabs(props: PageTabsProps & { dropdown?: boolean }) {
  return props.dropdown ? <PageDropdown {...props} /> : <PageTabRow {...props} />;
}

const plainLabel = (_tab: PageTab, title: ReactNode) => title;

/** Move buttons for a page's menu; nothing when it can't move either way. */
function MoveRow({
  index,
  count,
  onMove,
  vertical,
  className,
}: {
  /** The page's place among the pages (the main tab not counted). */
  index: number;
  count: number;
  onMove: (direction: -1 | 1) => void;
  vertical: boolean;
  className: string;
}) {
  if (count < 2) return null;
  // Phones list the tabs top to bottom: up and down there.
  const Back = vertical ? ChevronDown : ChevronLeft;
  const Forward = vertical ? ChevronDown : ChevronRight;
  const icon = vertical ? "w-4 h-4 shrink-0" : "w-3.5 h-3.5 shrink-0";
  return (
    <div className="flex gap-1">
      <button type="button" disabled={index <= 0} onClick={() => onMove(-1)} className={cn(className, "disabled:opacity-40 disabled:pointer-events-none")}>
        <Back className={cn(icon, vertical && "rotate-180")} strokeWidth={1.75} /> {vertical ? "Move up" : "Move left"}
      </button>
      <button
        type="button"
        disabled={index >= count - 1}
        onClick={() => onMove(1)}
        className={cn(className, "disabled:opacity-40 disabled:pointer-events-none")}
      >
        <Forward className={icon} strokeWidth={1.75} /> {vertical ? "Move down" : "Move right"}
      </button>
    </div>
  );
}

type SheetStep = { kind: "list" } | { kind: "tab"; id: string } | { kind: "add" };

/** The phone sheet's text field (rename, new tab name): 16px so iOS doesn't zoom in. */
const sheetField =
  "w-full h-10 px-3 rounded-[8px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none disabled:opacity-60";

/**
 * Phones: a chip that opens a bottom sheet, one step at a time. The list
 * switches tabs; a row's ... opens that tab's settings, and + New tab the
 * composer, each in the same sheet with a back arrow.
 */
function PageDropdown({
  tabs,
  mainId,
  active,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onMove,
  mainHasMenu = false,
  renderSettings,
  renderLabel = plainLabel,
  suggestions = [],
  maxPages,
  notesPlaceholder,
  readOnly = false,
}: PageTabsProps) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<SheetStep>({ kind: "list" });
  const withNotes = notesPlaceholder !== undefined;
  const { name, setName, notes, setNotes, busy, error, setError, add, reset, busyLabel } = useAddTab(onAdd, withNotes, () =>
    setOpen(false)
  );
  const [rename, setRename] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const current = tabs.find((t) => t.id === active) ?? tabs[0]!;
  const pages = tabs.filter((t) => t.id !== mainId);
  const used = new Set(pages.map((p) => p.title.toLowerCase()));
  const canAdd = !readOnly && (maxPages === undefined || pages.length < maxPages);
  // The tab whose settings are open; gone if it was deleted meanwhile.
  const editing = step.kind === "tab" ? tabs.find((t) => t.id === step.id) : undefined;
  const editingPage = !!editing && editing.id !== mainId;

  const commitRename = () => {
    const next = rename.trim();
    if (editing && editingPage && next && next !== editing.title) onRename(editing.id, next);
  };
  const show = () => {
    setStep({ kind: "list" });
    setConfirmDelete(false);
    reset();
    setOpen(true);
  };
  const close = () => {
    commitRename();
    setOpen(false);
  };
  const back = () => {
    commitRename();
    setConfirmDelete(false);
    setError(null);
    setStep({ kind: "list" });
  };
  const openSettings = (t: PageTab) => {
    setRename(t.title);
    setConfirmDelete(false);
    setStep({ kind: "tab", id: t.id });
  };

  const title = step.kind === "add" ? "New tab" : editing ? (editingPage ? "Tab settings" : editing.title) : "Tabs";
  const row = cn(option, "min-h-[44px] text-[14.5px]");

  return (
    <>
      <button
        type="button"
        data-haptic
        aria-label={`Page: ${current.title}. Switch page`}
        aria-haspopup="dialog"
        className={cn(pill, "max-w-full")}
        onClick={show}
      >
        {renderLabel(current, <span className="min-w-0 max-w-[200px] truncate text-[var(--text-primary)]">{current.title}</span>)}
        {pages.length > 0 && <span className="tabular-nums text-[var(--text-tertiary)]">{tabs.length}</span>}
        <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} />
      </button>

      <AnimatePresence>
        {open && (
          <BottomSheet key="page-tabs-sheet" label={title} onClose={close}>
            <div className={cn("shrink-0 flex items-center gap-1 pb-2", step.kind === "list" ? "px-5 pt-1" : "pl-2 pr-5")}>
              {step.kind !== "list" && (
                <Button variant="ghost" size="touch" data-haptic onClick={back} aria-label="Back to tabs">
                  <ChevronLeft className="w-[18px] h-[18px]" strokeWidth={1.75} />
                </Button>
              )}
              <h2 className="min-w-0 truncate text-[19px] font-semibold tracking-[-0.02em]">{title}</h2>
            </div>

            {step.kind === "list" && (
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 pb-2">
                <div role="listbox" aria-label="Pages" className="space-y-0.5">
                  {tabs.map((t) => {
                    const on = t.id === current.id;
                    const hasMenu = !readOnly && (t.id !== mainId || mainHasMenu);
                    return (
                      <div key={t.id} className="flex items-center gap-0.5">
                        <button
                          type="button"
                          role="option"
                          aria-selected={on}
                          data-haptic
                          className={cn(row, "flex-1 min-w-0")}
                          onClick={() => {
                            onSelect(t.id);
                            setOpen(false);
                          }}
                        >
                          {renderLabel(t, <span className="flex-1 truncate">{t.title}</span>)}
                          {on && <Check className="w-4 h-4 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.75} />}
                        </button>
                        {hasMenu ? (
                          <Button
                            variant="ghost"
                            size="touch"
                            data-haptic
                            onClick={() => openSettings(t)}
                            aria-label={`Settings for ${t.title}`}
                            className="shrink-0"
                          >
                            <MoreHorizontal className="w-[18px] h-[18px]" strokeWidth={1.75} />
                          </Button>
                        ) : (
                          <span className="w-10 shrink-0" aria-hidden />
                        )}
                      </div>
                    );
                  })}
                </div>
                {canAdd && (
                  <div className="mt-1 pt-1 border-t border-[var(--border-hairline)]">
                    <button
                      type="button"
                      data-haptic
                      className={cn(row, "text-[var(--text-secondary)]")}
                      onClick={() => {
                        setError(null);
                        setStep({ kind: "add" });
                      }}
                    >
                      <Plus className="w-4 h-4 shrink-0" strokeWidth={1.75} /> New tab
                    </button>
                  </div>
                )}
              </div>
            )}

            {step.kind === "tab" && editing && (
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pb-2 space-y-1">
                {editingPage && (
                  <input
                    value={rename}
                    maxLength={60}
                    aria-label="Tab name"
                    enterKeyHint="done"
                    onChange={(e) => setRename(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        back();
                      }
                    }}
                    className={cn(sheetField, "mb-1")}
                  />
                )}
                {renderSettings && <Fragment key={editing.id}>{renderSettings(editing, true)}</Fragment>}
                {editingPage && onMove && (
                  <MoveRow
                    index={pages.findIndex((p) => p.id === editing.id)}
                    count={pages.length}
                    onMove={(direction) => onMove(editing.id, direction)}
                    vertical
                    className={cn(option, "h-10 text-[14px] flex-1")}
                  />
                )}
                {editingPage && (
                  <div className="pt-1 border-t border-[var(--border-hairline)]">
                    {confirmDelete ? (
                      <div className="space-y-1.5 pt-1">
                        <p className="px-2.5 orbit-meta text-[var(--text-secondary)]">Delete “{editing.title}” and its notes?</p>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            className="flex-1 h-10 rounded-[8px] text-[14px] bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            data-haptic
                            onClick={() => {
                              setOpen(false);
                              onDelete(editing.id);
                            }}
                            className="flex-1 h-10 rounded-[8px] text-[14px] font-medium text-white cursor-pointer"
                            style={{ backgroundColor: "var(--p1-urgent)" }}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button type="button" onClick={() => setConfirmDelete(true)} className={cn(option, "h-10 text-[14px] text-[var(--p1-urgent)]")}>
                        <Trash2 className="w-4 h-4" strokeWidth={1.75} /> Delete this tab
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {step.kind === "add" && (
              <>
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pb-2 space-y-2">
                  <input
                    value={name}
                    maxLength={60}
                    placeholder="Tab name"
                    aria-label="New tab name"
                    enterKeyHint={withNotes ? "next" : "done"}
                    disabled={busy}
                    onChange={(e) => {
                      setName(e.target.value);
                      setError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !withNotes) {
                        e.preventDefault();
                        void add(name);
                      }
                    }}
                    className={sheetField}
                  />
                  {withNotes && (
                    <textarea
                      value={notes}
                      rows={4}
                      disabled={busy}
                      aria-label="New tab notes"
                      placeholder={notesPlaceholder}
                      onChange={(e) => {
                        setNotes(e.target.value);
                        setError(null);
                      }}
                      className={notesField}
                    />
                  )}
                  {suggestions.some((x) => !used.has(x.toLowerCase())) && (
                    <div className="flex flex-wrap gap-1.5">
                      {suggestions
                        .filter((x) => !used.has(x.toLowerCase()))
                        .map((x) => (
                          <button
                            key={x}
                            type="button"
                            data-haptic
                            disabled={busy}
                            onClick={() => void add(x)}
                            className="inline-flex items-center h-8 px-2.5 rounded-full text-[13px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)] cursor-pointer"
                          >
                            {x}
                          </button>
                        ))}
                    </div>
                  )}
                  {error && <p className="px-1 orbit-meta text-[var(--p1-urgent)]">{error}</p>}
                </div>
                {/* Outside the scroll, so the keyboard never pushes it away; the sheet's own padding clears the home indicator. */}
                <div className="shrink-0 px-5 pt-3 pb-1 border-t border-[var(--border-hairline)]">
                  <Button
                    variant="primary"
                    size="md"
                    data-haptic
                    className="w-full justify-center max-md:h-11 max-md:rounded-full max-md:text-[15px]"
                    disabled={busy || (!name.trim() && !(withNotes && notes.trim()))}
                    onClick={() => void add(name)}
                  >
                    {busy ? busyLabel : "Add tab"}
                  </Button>
                </div>
              </>
            )}
          </BottomSheet>
        )}
      </AnimatePresence>
    </>
  );
}

/** Desktop: a row of tabs; click the open tab again for its menu. */
function PageTabRow({
  tabs,
  mainId,
  active,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onMove,
  mainHasMenu = false,
  renderSettings,
  renderLabel = plainLabel,
  suggestions = [],
  addHint = "Add a tab",
  menuHint = () => "Rename or delete this tab",
  maxPages,
  notesPlaceholder,
  readOnly = false,
}: PageTabsProps) {
  const [adding, setAdding] = useState(false);
  const withNotes = notesPlaceholder !== undefined;
  const { name, setName, notes, setNotes, busy, error, setError, add, reset, busyLabel } = useAddTab(onAdd, withNotes, () =>
    setAdding(false)
  );
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [rename, setRename] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const addArea = useRef<HTMLDivElement>(null);
  const cancelAdd = () => {
    setAdding(false);
    reset();
  };
  // Closes the empty add form once focus leaves both the name and the notes.
  const blurAdd = (e: FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (to && (to === nameRef.current || addArea.current?.contains(to))) return;
    if (!name.trim() && !notes.trim() && !busy) setAdding(false);
  };
  const pages = tabs.filter((t) => t.id !== mainId);
  const used = new Set(pages.map((p) => p.title.toLowerCase()));
  const canAdd = !readOnly && (maxPages === undefined || pages.length < maxPages);

  return (
    <div className="space-y-1.5">
      <div role="tablist" aria-label="Pages" className="flex flex-wrap items-center gap-1.5">
        {tabs.map((t) => {
          const on = t.id === active;
          const isPage = t.id !== mainId;
          const hasMenu = !readOnly && (isPage || mainHasMenu);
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
              title={on && hasMenu ? menuHint(isPage) : undefined}
            >
              {renderLabel(t, <span className="truncate">{t.title}</span>)}
              {on && hasMenu && <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} />}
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
                {renderSettings?.(t, false)}
                {isPage && onMove && (
                  <MoveRow
                    index={pages.findIndex((p) => p.id === t.id)}
                    count={pages.length}
                    onMove={(direction) => onMove(t.id, direction)}
                    vertical={false}
                    className="flex-1 flex items-center gap-2 px-2 py-1.5 rounded-[7px] text-[13px] text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  />
                )}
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
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} /> Delete tab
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
          canAdd && (
            <Button size="icon" variant="ghost" onClick={() => setAdding(true)} aria-label="Add a tab" title={addHint}>
              <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
            </Button>
          )
        )}
      </div>
      {adding && (suggestions.length > 0 || withNotes) && (
        <div ref={addArea} className="space-y-1.5">
          {suggestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {suggestions
                .filter((s) => !used.has(s.toLowerCase()))
                .map((s) => (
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
          )}
          {withNotes && (
            <>
              <textarea
                value={notes}
                rows={3}
                disabled={busy}
                aria-label="New tab notes"
                placeholder={notesPlaceholder}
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
                    {busy ? busyLabel : "Add tab"}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {error && <p className="orbit-meta text-[var(--p1-urgent)]">{error}</p>}
    </div>
  );
}
