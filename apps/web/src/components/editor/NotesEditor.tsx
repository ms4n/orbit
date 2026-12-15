import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { NotesToolbar, insertAttachment, type UploadFn } from "./NotesToolbar";
import { useStoredHeight } from "./useStoredHeight";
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
}

/** Saves once typing pauses this long (and always on blur or when the app is put away). */
const SAVE_DELAY_MS = 1200;

/**
 * Apple Notes-style rich text for a task's notes. Content is kept as markdown,
 * so "- " starts a dashed list, Tab/Shift-Tab indent list items, "[ ] " starts
 * a checklist, and the text stays readable by the assistant and the API.
 */
export function NotesEditor({ value, onChange, upload, autoHeight = false, placeholder, users }: NotesEditorProps) {
  const [error, setError] = useState<string | null>(null);
  const lastSaved = useRef(value);
  const saveTimer = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const uploadRef = useRef(upload);
  uploadRef.current = upload;
  const usersRef = useRef(users);
  usersRef.current = users;
  const { height, dragging, gripProps } = useStoredHeight("orbit_notes_height", 240, 120, 900);

  const flush = (editor: Editor) => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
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
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (moved || files.length === 0 || !editorRef.current) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        void uploadAll(editorRef.current, files, pos);
        return true;
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length === 0 || !editorRef.current) return false;
        event.preventDefault();
        void uploadAll(editorRef.current, files);
        return true;
      },
    },
    onUpdate: ({ editor: e }) => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => flush(e), SAVE_DELAY_MS);
    },
    onBlur: ({ editor: e }) => flush(e),
  });
  const editorRef = useRef<Editor | null>(editor);
  editorRef.current = editor;

  const uploadAll = async (e: Editor, files: File[], pos?: number) => {
    setError(null);
    try {
      for (const f of files) await insertAttachment(e, f, pos, uploadRef.current);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    }
  };

  // Redraw the person chips when the list of known people changes.
  useEffect(() => {
    if (editor) refreshPersonChips(editor);
  }, [editor, users]);

  // Pick up changes made elsewhere (the assistant, another device) while not typing.
  useEffect(() => {
    if (!editor || editor.isFocused || value === lastSaved.current) return;
    lastSaved.current = value;
    editor.commands.setContent(value, { contentType: "markdown", emitUpdate: false });
  }, [editor, value]);

  // Save anything pending when the panel closes or switches task, or when the
  // app is put away (home screen, app switcher), where timers stop running.
  useEffect(() => {
    const flushPending = () => {
      if (editorRef.current && saveTimer.current) flush(editorRef.current);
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

  return (
    <div className="relative rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] focus-within:border-[var(--border-strong)] transition-colors">
      <NotesToolbar editor={editor} onError={setError} upload={upload} />
      <div
        className={autoHeight ? "cursor-text" : "overflow-y-auto cursor-text"}
        style={autoHeight ? { minHeight: 120 } : { height }}
        onMouseDown={(e) => {
          // Clicking the empty area under the text puts the caret at the end.
          if (e.target === e.currentTarget) {
            e.preventDefault();
            editor.commands.focus("end");
          }
        }}
      >
        <EditorContent editor={editor} />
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
