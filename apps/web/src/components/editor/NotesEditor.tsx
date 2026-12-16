import { useEffect, useId, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { NotesToolbar, insertAttachment, type UploadFn } from "./NotesToolbar";
import { QuickInsertRail, insertRich, insertSourceBlock, sourceSnippet, type QuickInsertKind } from "./QuickInsert";
import { isImage, uploadAttachment } from "./attachments";
import { Plus } from "../ui/Icon";
import { filesFromTransfer } from "../ImageAttachments";
import { cn } from "../ui";
import { useStoredHeight } from "./useStoredHeight";
import { haptic } from "../../lib/haptics";
import { textToParagraphs, trimTrailingBlankLines } from "./blankLines";
import { markdownExtensions } from "./extensions";
import { refreshPersonChips, type PersonUser } from "./personChips";
import "./notes-editor.css";

interface NotesEditorProps {
  /** Markdown stored in the task's description. */
  value: string;
  /** Called with the new markdown (debounced, and on blur). */
  onChange: (markdown: string) => void;
  /** Uploads files from the toolbar, paste and drop. Defaults to the notes attachment upload. */
  upload?: UploadFn;
  /** Grow with the content (for a side panel) instead of a fixed, user-resizable height. */
  autoHeight?: boolean;
  placeholder?: string;
  /** Known people, so `@email` chips can show names. */
  users?: PersonUser[];
  /** True while typed text waits for its debounced save, false once it is handed to onChange. */
  onPendingChange?: (pending: boolean) => void;
}

/** Saves once typing pauses this long (and always on blur or when the app is put away). */
const SAVE_DELAY_MS = 1200;

const RAIL_KEY = "orbit_quick_insert_open";
const TOGGLE =
  "inline-flex shrink-0 items-center justify-center h-7 min-w-7 px-1.5 rounded-[7px] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation transition-colors duration-150 pointer-coarse:h-9 pointer-coarse:min-w-9 pointer-coarse:rounded-[var(--radius-row)]";
const TOGGLE_ON = "!text-[var(--text-primary)] bg-[var(--bg-active)]";

/** Remembers whether the quick-insert rail is out, across notes and reports. */
function useRailOpen() {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(RAIL_KEY) === "1";
    } catch {
      return false;
    }
  });
  const set = (next: boolean) => {
    setOpen(next);
    try {
      localStorage.setItem(RAIL_KEY, next ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
  };
  return [open, set] as const;
}

/** Markdown for an uploaded file: inline image, or a file link (shown as a chip). */
function attachmentMarkdown(up: { url: string; name: string; contentType: string }): string {
  const name = up.name.replace(/[[\]]/g, "");
  return isImage(up.contentType) ? `![${name}](${up.url})` : `[📎 ${name}](${up.url})`;
}

/**
 * Apple Notes-style rich text for a task's notes. Content is kept as markdown,
 * so "- " starts a dashed list, Tab/Shift-Tab indent list items, "[ ] " starts
 * a checklist, and the text stays readable by the assistant and the API.
 */
export function NotesEditor({ value, onChange, upload, autoHeight = false, placeholder, users, onPendingChange }: NotesEditorProps) {
  const [error, setError] = useState<string | null>(null);
  const lastSaved = useRef(value);
  const saveTimer = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onPendingRef = useRef(onPendingChange);
  onPendingRef.current = onPendingChange;
  /** Starts (or restarts) the debounced save, and says a save is waiting. */
  const schedule = (save: () => void) => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    else onPendingRef.current?.(true);
    saveTimer.current = window.setTimeout(save, SAVE_DELAY_MS);
  };
  /** Stops the debounce: the save is happening now. */
  const stopTimer = () => {
    if (!saveTimer.current) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    onPendingRef.current?.(false);
  };
  const uploadRef = useRef(upload);
  uploadRef.current = upload;
  const usersRef = useRef(users);
  usersRef.current = users;
  const { height, dragging, gripProps } = useStoredHeight("orbit_notes_height", 240, 120, 900);
  const railId = useId();
  const [railOpen, setRailOpen] = useRailOpen();
  const railToggleRef = useRef<HTMLButtonElement>(null);
  const [uploading, setUploading] = useState(false);
  /** The raw Markdown while the source view is on; null shows the rich editor. */
  const [source, setSource] = useState<string | null>(null);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  /** A selection to put back in the source once React has drawn the new text. */
  const pendingSelection = useRef<[number, number] | null>(null);

  const saveSource = (md: string) => {
    stopTimer();
    const next = trimTrailingBlankLines(md.trim());
    if (next !== lastSaved.current) {
      lastSaved.current = next;
      onChangeRef.current(next);
    }
  };
  const scheduleSourceSave = (md: string) => schedule(() => saveSource(md));

  const flush = (editor: Editor) => {
    stopTimer();
    if (editor.isDestroyed) return;
    const md = editor.isEmpty ? "" : trimTrailingBlankLines(editor.getMarkdown().trim());
    if (md !== lastSaved.current) {
      lastSaved.current = md;
      onChangeRef.current(md);
    }
  };

  const editor = useEditor({
    extensions: markdownExtensions({ editable: true, placeholder, getUsers: () => usersRef.current }),
    content: value,
    contentType: "markdown",
    editorProps: {
      attributes: {
        class: "orbit-notes",
        "aria-label": "Notes",
        "aria-multiline": "true",
        // Tab indents inside the editor, so say how to move on.
        "aria-description": "Tab indents. Press Escape, then Tab, to leave the notes.",
      },
      // Plain-text paste (no HTML on the clipboard) keeps its blank lines.
      clipboardTextParser: (text, _context, _plain, view) => textToParagraphs(text, view),
      handleDrop: (view, event, _slice, moved) => {
        const files = filesFromTransfer(event.dataTransfer);
        if (moved || files.length === 0 || !editorRef.current) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        void uploadAll(editorRef.current, files, pos);
        return true;
      },
      handlePaste: (_view, event) => {
        const files = filesFromTransfer(event.clipboardData);
        if (files.length === 0 || !editorRef.current) return false;
        event.preventDefault();
        void uploadAll(editorRef.current, files);
        return true;
      },
    },
    onUpdate: ({ editor: e }) => schedule(() => flush(e)),
    onBlur: ({ editor: e }) => flush(e),
  });
  const editorRef = useRef<Editor | null>(editor);
  editorRef.current = editor;

  /**
   * Uploads and inserts files one after another, in order. Only the first goes
   * to the drop point; the rest follow it from the caret, so several files
   * don't land on the same spot. One that fails doesn't stop the others.
   */
  const uploadAll = async (e: Editor, files: File[], pos?: number) => {
    setError(null);
    setUploading(true);
    const failed: string[] = [];
    let lastError = "";
    try {
      for (const [i, f] of files.entries()) {
        try {
          if (sourceRef.current !== null) {
            const up = await (uploadRef.current ?? uploadAttachment)(f);
            insertIntoSource(attachmentMarkdown(up));
          } else {
            await insertAttachment(e, f, i === 0 ? pos : undefined, uploadRef.current);
          }
        } catch (err) {
          failed.push(f.name || "A file");
          lastError = err instanceof Error && err.message ? err.message : "Upload failed.";
        }
      }
    } finally {
      setUploading(false);
    }
    if (failed.length === 1) setError(files.length === 1 ? lastError : `${failed[0]} didn't upload: ${lastError}`);
    else if (failed.length > 1) setError(`${failed.length} files didn't upload: ${lastError}`);
  };

  // ---- Raw Markdown source -------------------------------------------------
  /** Puts a block into the source at the caret and selects the part worth retyping. */
  const insertIntoSource = (text: string, select?: [number, number]) => {
    const el = textareaRef.current;
    const current = sourceRef.current ?? "";
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const { value: next, selection } = insertSourceBlock(current, start, end, text, select);
    sourceRef.current = next;
    setSource(next);
    pendingSelection.current = selection;
    scheduleSourceSave(next);
  };
  useEffect(() => {
    const el = textareaRef.current;
    const sel = pendingSelection.current;
    if (!el || !sel) return;
    pendingSelection.current = null;
    el.focus();
    el.setSelectionRange(sel[0], sel[1]);
  });

  const showSource = (on: boolean) => {
    if (!editor) return;
    if (on) {
      flush(editor);
      setSource(lastSaved.current);
      pendingSelection.current = [0, 0];
    } else {
      const md = sourceRef.current ?? "";
      saveSource(md);
      editor.commands.setContent(md, { contentType: "markdown", emitUpdate: false });
      setSource(null);
      requestAnimationFrame(() => editor.commands.focus("start"));
    }
  };

  const quickInsert = (kind: QuickInsertKind) => {
    if (!editor) return;
    if (sourceRef.current !== null) {
      const { text, select } = sourceSnippet(kind);
      insertIntoSource(text, select);
    } else {
      insertRich(editor, kind);
    }
  };

  // Redraw the person chips when the list of known people changes.
  useEffect(() => {
    if (editor) refreshPersonChips(editor);
  }, [editor, users]);

  // Pick up changes made elsewhere (the assistant, another device) while not typing.
  useEffect(() => {
    if (!editor || value === lastSaved.current) return;
    if (sourceRef.current !== null) {
      // Never pull text out from under someone typing in the source.
      if (document.activeElement === textareaRef.current || saveTimer.current) return;
      setSource(value);
    } else if (editor.isFocused) return;
    lastSaved.current = value;
    editor.commands.setContent(value, { contentType: "markdown", emitUpdate: false });
  }, [editor, value]);

  // Save anything pending when the panel closes, the tab or task switches, a
  // phone sheet is swiped away, or the app is put away (home screen, app
  // switcher, a closing tab), where timers stop running. The last second of
  // typing is never left behind.
  useEffect(() => {
    const flushPending = () => {
      if (!saveTimer.current) return;
      try {
        if (sourceRef.current !== null) saveSource(sourceRef.current);
        else if (editorRef.current) flush(editorRef.current);
      } catch {
        stopTimer();
      }
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flushPending();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flushPending);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flushPending);
      flushPending();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!editor) return null;
  const sourceOn = source !== null;

  return (
    <div className="orbit-editor-shell relative rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] focus-within:border-[var(--border-strong)] transition-colors">
      <NotesToolbar
        editor={editor}
        onError={setError}
        upload={upload}
        disabled={sourceOn}
        trailing={
          <>
            <button
              ref={railToggleRef}
              type="button"
              aria-expanded={railOpen}
              aria-controls={railOpen ? railId : undefined}
              aria-label="Quick insert"
              title={railOpen ? "Hide quick insert" : "Quick insert: sections, lists, tables, code, diagrams, files"}
              data-haptic
              onClick={() => {
                haptic("light");
                setRailOpen(!railOpen);
              }}
              className={cn(TOGGLE, railOpen && TOGGLE_ON)}
            >
              <Plus
                className="w-4 h-4 transition-transform duration-200 ease-[var(--ease-orbit)]"
                style={{ transform: railOpen ? "rotate(45deg)" : undefined }}
                strokeWidth={1.6}
              />
            </button>
            <button
              type="button"
              aria-pressed={sourceOn}
              aria-label="Markdown source"
              title={sourceOn ? "Back to rich text" : "Edit the Markdown source"}
              data-haptic
              onClick={() => {
                haptic("light");
                showSource(!sourceOn);
              }}
              className={cn(TOGGLE, "text-[10.5px] font-semibold tracking-[0.04em]", sourceOn && TOGGLE_ON)}
            >
              MD
            </button>
          </>
        }
      />
      <div className="orbit-editor-body">
        {railOpen && (
          <QuickInsertRail
            id={railId}
            uploading={uploading}
            canUpload
            onInsert={quickInsert}
            onFiles={(files) => void uploadAll(editor, files)}
            onClose={() => {
              setRailOpen(false);
              railToggleRef.current?.focus();
            }}
          />
        )}
        <div
          className={cn("orbit-editor-canvas", autoHeight ? "cursor-text" : "overflow-y-auto cursor-text")}
          style={autoHeight ? { minHeight: 120 } : { height }}
          onMouseDown={(e) => {
            // Clicking the empty area under the text puts the caret at the end.
            if (e.target !== e.currentTarget) return;
            e.preventDefault();
            if (sourceOn) textareaRef.current?.focus();
            else editor.commands.focus("end");
          }}
        >
          <div hidden={sourceOn}>
            <EditorContent editor={editor} />
          </div>
          {sourceOn && (
            <textarea
              ref={(el) => {
                textareaRef.current = el;
                // Grows with the text in a side panel; fills the fixed height otherwise.
                if (el && autoHeight) {
                  el.style.height = "auto";
                  el.style.height = `${el.scrollHeight}px`;
                }
              }}
              value={source}
              spellCheck={false}
              aria-label="Markdown source"
              placeholder={"## Section\n- dashed item\n- [ ] checklist item"}
              // Files pasted or dropped into the source (any type, several at once) upload too.
              onPaste={(e) => {
                const files = filesFromTransfer(e.clipboardData);
                if (files.length === 0) return;
                e.preventDefault();
                void uploadAll(editor, files);
              }}
              onDrop={(e) => {
                const files = filesFromTransfer(e.dataTransfer);
                if (files.length === 0) return;
                e.preventDefault();
                void uploadAll(editor, files);
              }}
              onChange={(e) => {
                const next = e.target.value;
                sourceRef.current = next;
                setSource(next);
                scheduleSourceSave(next);
              }}
              onBlur={(e) => saveSource(e.target.value)}
              onKeyDown={(e) => {
                // Escape hands focus back, as in the rich editor.
                if (e.key === "Escape") e.currentTarget.blur();
              }}
              className="orbit-md-source"
              style={autoHeight ? undefined : { height: "100%" }}
            />
          )}
        </div>
      </div>
      {error && (
        <div role="alert" className="px-3 pb-2 text-[12px] text-[var(--p1-urgent)]">
          {error}
        </div>
      )}
      {!autoHeight && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize notes (drag, or double-click to reset)"
          {...gripProps}
          data-active={dragging || undefined}
          className="absolute right-0.5 bottom-0.5 w-4 h-4 cursor-ns-resize text-[var(--text-tertiary)] opacity-50 hover:opacity-100 data-[active]:opacity-100"
        >
          <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
            <path d="M12.5 7.5 7.5 12.5M12.5 10.5l-2 2" />
          </svg>
        </div>
      )}
    </div>
  );
}
