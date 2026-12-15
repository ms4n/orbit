import { useRef, type KeyboardEvent } from "react";
import type { Editor } from "@tiptap/react";
import { Code, Flowchart, Heading, ImageIcon, List, ListChecks, Loader2, Table2, type IconComponent } from "../ui/Icon";
import { haptic } from "../../lib/haptics";

/**
 * The quick-insert rail beside the notes editor: the Markdown blocks people
 * reach for most, one tap each. Works on the rich editor and on the raw
 * Markdown source alike. Laid out by CSS (notes-editor.css): a slim column
 * beside the canvas when there is room, a single scrolling row above it when
 * narrow, so it never squeezes or covers the writing.
 */

export type QuickInsertKind = "section" | "dashed" | "checklist" | "table" | "code" | "mermaid";

const MERMAID_SAMPLE = "flowchart LR\n  A[Reported] --> B[In progress] --> C[Done]";

const ITEMS: { kind: QuickInsertKind; label: string; hint: string; icon: IconComponent }[] = [
  { kind: "section", label: "Section", hint: "##", icon: Heading },
  { kind: "dashed", label: "Dashed list", hint: "-", icon: List },
  { kind: "checklist", label: "Checklist", hint: "[ ]", icon: ListChecks },
  { kind: "table", label: "Table", hint: "3×3", icon: Table2 },
  { kind: "code", label: "Code", hint: "```", icon: Code },
  { kind: "mermaid", label: "Diagram", hint: "mermaid", icon: Flowchart },
];

/**
 * Moves the caret to an empty top-level line: the current one when it is
 * already empty, else a new paragraph right after the block it is in. Blocks
 * then land there instead of turning the text being written into a heading.
 * When the editor is not being written in (a tap straight on the rail, as on
 * a phone), the block goes at the end of the document instead.
 */
function freshLine(editor: Editor) {
  const { selection, doc } = editor.state;
  if (!editor.isFocused) {
    const last = doc.lastChild;
    const end = doc.content.size;
    if (last && last.type.name === "paragraph" && last.content.size === 0) {
      return editor.chain().focus().setTextSelection(end - 1);
    }
    return editor.chain().focus().insertContentAt(end, { type: "paragraph" }).setTextSelection(end + 1);
  }
  const { $from, empty } = selection;
  const chain = editor.chain().focus();
  if (empty && $from.depth === 1 && $from.parent.type.name === "paragraph" && $from.parent.content.size === 0) return chain;
  const after = $from.depth >= 1 ? $from.after(1) : selection.to;
  return chain.insertContentAt(after, { type: "paragraph" }).setTextSelection(after + 1);
}

/** Inserts a block into the rich editor. */
export function insertRich(editor: Editor, kind: QuickInsertKind) {
  const line = freshLine(editor);
  switch (kind) {
    case "section":
      return line.setHeading({ level: 2 }).run();
    case "dashed":
      return line.toggleBulletList().run();
    case "checklist":
      return line.toggleTaskList().run();
    case "table":
      return line.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    case "code":
      return line.setCodeBlock().run();
    case "mermaid":
      // With its sample in place it opens as a drawn diagram; its Edit button shows the source.
      return line
        .insertContent({ type: "codeBlock", attrs: { language: "mermaid" }, content: [{ type: "text", text: MERMAID_SAMPLE }] })
        .run();
  }
}

/** The same blocks as Markdown text, with the part worth retyping selected. */
const SNIPPETS: Record<QuickInsertKind, { text: string; select: [number, number] }> = {
  section: { text: "## Section", select: [3, 10] },
  dashed: { text: "- ", select: [2, 2] },
  checklist: { text: "- [ ] ", select: [6, 6] },
  table: { text: "| Column | Column | Column |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |", select: [2, 8] },
  code: { text: "```\n\n```", select: [4, 4] },
  mermaid: {
    text: "```mermaid\n" + MERMAID_SAMPLE + "\n```",
    select: [11, 11 + MERMAID_SAMPLE.length],
  },
};

/**
 * Puts `text` into Markdown source as its own block (blank lines around it
 * where needed). Returns the new source and the selection to set.
 */
export function insertSourceBlock(
  source: string,
  start: number,
  end: number,
  text: string,
  select: [number, number] = [text.length, text.length]
): { value: string; selection: [number, number] } {
  const before = source.slice(0, start);
  const after = source.slice(end);
  const lead = before === "" || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const tail = after === "" || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  const at = before.length + lead.length;
  return { value: before + lead + text + tail + after, selection: [at + select[0], at + select[1]] };
}

export function sourceSnippet(kind: QuickInsertKind) {
  return SNIPPETS[kind];
}

export function QuickInsertRail({
  id,
  uploading,
  canUpload,
  onInsert,
  onFiles,
  onClose,
}: {
  id: string;
  uploading: boolean;
  /** False hides the image/file action (no upload available). */
  canUpload: boolean;
  onInsert: (kind: QuickInsertKind) => void;
  onFiles: (files: File[]) => void;
  /** Escape: tuck the rail away again. */
  onClose: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Arrow keys walk the items (roving focus), Escape tucks the rail away.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => {
      e.preventDefault();
      items[(n + items.length) % items.length]?.focus();
    };
    if (e.key === "ArrowDown" || e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <div id={id} className="orbit-quick-rail">
      <div ref={listRef} role="toolbar" aria-label="Quick insert" className="orbit-quick-list" onKeyDown={onKeyDown}>
        <span className="orbit-quick-title" aria-hidden>
          Insert
        </span>
        {ITEMS.map(({ kind, label, hint, icon: Icon }) => (
          <button
            key={kind}
            type="button"
            className="orbit-quick-item"
            data-haptic
            // Keeps the caret where it is in the editor or the source.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              haptic("light");
              onInsert(kind);
            }}
            title={`Insert ${label.toLowerCase()}`}
          >
            <Icon strokeWidth={1.6} />
            <span>{label}</span>
            <span className="orbit-quick-hint" aria-hidden>
              {hint}
            </span>
          </button>
        ))}
        {canUpload && (
          <button
            type="button"
            className="orbit-quick-item"
            data-haptic
            disabled={uploading}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              haptic("light");
              fileRef.current?.click();
            }}
            title="Upload an image or a file (PDF, logs…)"
          >
            {uploading ? <Loader2 className="animate-spin" strokeWidth={1.6} /> : <ImageIcon strokeWidth={1.6} />}
            <span>{uploading ? "Uploading…" : "Image or file"}</span>
          </button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </div>
  );
}
