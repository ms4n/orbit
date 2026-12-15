import { useEffect, useRef } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { markdownExtensions } from "./extensions";
import { refreshPersonChips, type PersonUser } from "./personChips";
import "./notes-editor.css";

interface MarkdownViewProps {
  markdown: string;
  /** Known people, so `@email` chips can show names. */
  users?: PersonUser[];
  /** Added to the rendered document (the `.orbit-notes` element). */
  className?: string;
}

/**
 * Read-only markdown, drawn exactly like the notes editor (same extensions
 * and CSS) but with no toolbar: links open in a new tab, checklists show
 * their state but can't be ticked, Mermaid fences show their diagrams.
 */
export function MarkdownView({ markdown, users, className }: MarkdownViewProps) {
  const usersRef = useRef(users);
  usersRef.current = users;
  const cls = ["orbit-notes", "orbit-notes-readonly", className].filter(Boolean).join(" ");

  const editor = useEditor({
    editable: false,
    extensions: markdownExtensions({ editable: false, getUsers: () => usersRef.current }),
    content: markdown,
    contentType: "markdown",
    editorProps: { attributes: { class: cls } },
  });

  const shown = useRef(markdown);
  useEffect(() => {
    if (!editor || shown.current === markdown) return;
    shown.current = markdown;
    editor.commands.setContent(markdown, { contentType: "markdown", emitUpdate: false });
  }, [editor, markdown]);

  useEffect(() => {
    if (editor) editor.setOptions({ editorProps: { attributes: { class: cls } } });
  }, [editor, cls]);

  useEffect(() => {
    if (editor) refreshPersonChips(editor);
  }, [editor, users]);

  if (!editor) return null;
  return <EditorContent editor={editor} />;
}
