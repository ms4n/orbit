import { useRef, useState, type ReactNode } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { Highlighter, ListChecks, Loader2, Paperclip, Table2 } from "../ui/Icon";
import { Popover, PopoverContent, PopoverTrigger, cn } from "../ui";
import { isImage, uploadAttachment } from "./attachments";

const BTN =
  "inline-flex shrink-0 items-center justify-center h-7 min-w-7 px-1.5 rounded-[7px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation disabled:opacity-40 disabled:cursor-default pointer-coarse:h-9 pointer-coarse:min-w-9 pointer-coarse:rounded-[var(--radius-row)]";
const BTN_ON = "text-[var(--text-primary)] bg-[var(--bg-active)]";
const MENU_ITEM =
  "w-full flex items-center justify-between gap-3 h-8 px-2.5 rounded-[7px] text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation pointer-coarse:h-10 pointer-coarse:text-[14.5px]";

/** Uploads a file and says where it is served from. */
export type UploadFn = (file: File) => Promise<{ url: string; name: string; contentType: string }>;

/** Inserts an uploaded file: images inline, anything else as a 📎 link. */
export async function insertAttachment(editor: Editor, file: File, pos?: number, upload: UploadFn = uploadAttachment) {
  const up = await upload(file);
  const chain = editor.chain().focus();
  if (pos !== undefined) chain.setTextSelection(pos);
  if (isImage(up.contentType)) {
    // Follow the image with a paragraph so the caret (and the next file) lands after it.
    chain
      .insertContent([
        { type: "image", attrs: { src: up.url, alt: up.name } },
        { type: "paragraph" },
      ])
      .run();
  } else {
    chain
      .insertContent([
        { type: "text", text: `📎 ${up.name}`, marks: [{ type: "link", attrs: { href: up.url } }] },
        { type: "text", text: " " },
      ])
      .run();
  }
}

export function NotesToolbar({
  editor,
  onError,
  upload,
  disabled = false,
  trailing,
}: {
  editor: Editor;
  onError: (msg: string) => void;
  /** Replaces the notes attachment upload. */
  upload?: UploadFn;
  /** Formatting is off (while the raw Markdown source is shown). */
  disabled?: boolean;
  /** Quiet controls at the right end: the quick-insert and source toggles. */
  trailing?: ReactNode;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);

  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      title: e.isActive("heading", { level: 1 }),
      heading: e.isActive("heading", { level: 2 }),
      subheading: e.isActive("heading", { level: 3 }),
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      checklist: e.isActive("taskList"),
      highlight: e.isActive("highlight"),
      inTable: e.isActive("table"),
    }),
  });

  const run = (fn: (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => fn(editor.chain().focus()).run();

  const styles: Array<[string, boolean, () => void, string]> = [
    ["Title", s.title, () => run((c) => c.setHeading({ level: 1 })), "text-[17px] font-bold"],
    ["Heading", s.heading, () => run((c) => c.setHeading({ level: 2 })), "text-[15px] font-semibold"],
    ["Subheading", s.subheading, () => run((c) => c.setHeading({ level: 3 })), "text-[13px] font-semibold"],
    ["Body", !s.title && !s.heading && !s.subheading, () => run((c) => c.setParagraph()), "text-[13px]"],
  ];

  return (
    <div className="orbit-notes-toolbar flex items-center gap-0.5 px-1.5 py-1 border-b border-[var(--border-hairline)]">
      {/* One fieldset, so the raw source view can switch every format control off at once.
          It scrolls sideways on a narrow phone; the trailing toggles stay pinned at the right. */}
      <fieldset
        disabled={disabled}
        aria-label="Format"
        className="orbit-notes-toolbar-scroll flex-1 min-w-0 m-0 p-0 border-0 flex items-center gap-0.5"
      >
      <Popover open={formatOpen} onOpenChange={setFormatOpen}>
        <PopoverTrigger asChild>
          <button type="button" className={cn(BTN, "font-medium text-[13px] tracking-[-0.01em]")} title="Format" aria-label="Format">
            Aa
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[220px] p-1.5" align="start">
          <div className="space-y-px">
            {styles.map(([label, active, apply, cls]) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  apply();
                  setFormatOpen(false);
                }}
                className={cn(MENU_ITEM, active && "bg-[var(--bg-active)]")}
              >
                <span className={cls}>{label}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 mt-1.5 pt-1.5 border-t border-[var(--border-hairline)]">
            {(
              [
                ["B", "Bold", s.bold, () => run((c) => c.toggleBold()), "font-bold"],
                ["I", "Italic", s.italic, () => run((c) => c.toggleItalic()), "italic font-serif"],
                ["U", "Underline", s.underline, () => run((c) => c.toggleUnderline()), "underline"],
                ["S", "Strikethrough", s.strike, () => run((c) => c.toggleStrike()), "line-through"],
              ] as const
            ).map(([glyph, label, active, apply, cls]) => (
              <button
                key={label}
                type="button"
                title={label}
                aria-label={label}
                aria-pressed={active}
                onClick={apply}
                className={cn(BTN, "flex-1 h-8 text-[14px]", cls, active && BTN_ON)}
              >
                {glyph}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 mt-1 pt-1 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => run((c) => c.toggleBulletList())}
              className={cn(MENU_ITEM, "flex-1 justify-center", s.bullet && "bg-[var(--bg-active)]")}
            >
              – Dashed
            </button>
            <button
              type="button"
              onClick={() => run((c) => c.toggleOrderedList())}
              className={cn(MENU_ITEM, "flex-1 justify-center", s.ordered && "bg-[var(--bg-active)]")}
            >
              1. Numbered
            </button>
          </div>
        </PopoverContent>
      </Popover>

      <button
        type="button"
        title="Checklist"
        aria-label="Checklist"
        aria-pressed={s.checklist}
        onClick={() => run((c) => c.toggleTaskList())}
        className={cn(BTN, s.checklist && BTN_ON)}
      >
        <ListChecks className="w-4 h-4" strokeWidth={1.6} />
      </button>

      {s.inTable ? (
        <Popover open={tableOpen} onOpenChange={setTableOpen}>
          <PopoverTrigger asChild>
            <button type="button" title="Table" aria-label="Table options" className={cn(BTN, BTN_ON)}>
              <Table2 className="w-4 h-4" strokeWidth={1.6} />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-[200px] p-1.5" align="start">
            {(
              [
                ["Add row", () => run((c) => c.addRowAfter())],
                ["Add column", () => run((c) => c.addColumnAfter())],
                ["Delete row", () => run((c) => c.deleteRow())],
                ["Delete column", () => run((c) => c.deleteColumn())],
                ["Delete table", () => run((c) => c.deleteTable())],
              ] as const
            ).map(([label, apply]) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  apply();
                  setTableOpen(false);
                }}
                className={cn(MENU_ITEM, label === "Delete table" && "text-[var(--p1-urgent)]")}
              >
                {label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
      ) : (
        <button
          type="button"
          title="Table"
          aria-label="Insert table"
          onClick={() => run((c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }))}
          className={BTN}
        >
          <Table2 className="w-4 h-4" strokeWidth={1.6} />
        </button>
      )}

      <button
        type="button"
        title="Highlight"
        aria-label="Highlight"
        aria-pressed={s.highlight}
        onClick={() => run((c) => c.toggleHighlight())}
        className={cn(BTN, s.highlight && BTN_ON)}
      >
        <Highlighter className="w-4 h-4" strokeWidth={1.6} />
      </button>

      <button
        type="button"
        title="Attach a file"
        aria-label="Attach a file"
        disabled={uploading}
        onClick={() => fileRef.current?.click()}
        className={BTN}
      >
        {uploading ? (
          <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.6} />
        ) : (
          <Paperclip className="w-4 h-4" strokeWidth={1.6} />
        )}
      </button>
      <input
        ref={fileRef}
        type="file"
        multiple
        className="hidden"
        onChange={async (e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length === 0) return;
          setUploading(true);
          try {
            for (const f of files) await insertAttachment(editor, f, undefined, upload);
          } catch (err) {
            onError(err instanceof Error ? err.message : "Upload failed.");
          } finally {
            setUploading(false);
          }
        }}
      />
      </fieldset>
      {trailing && <div className="ml-auto shrink-0 flex items-center gap-0.5">{trailing}</div>}
    </div>
  );
}
