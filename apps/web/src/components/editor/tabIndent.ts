import { Extension, type Editor } from "@tiptap/react";

/** Visible indent for a plain line. Em spaces, not a tab or spaces, so markdown never reads it as a code block. */
const INDENT = "  ";

function listItemType(editor: Editor): "taskItem" | "listItem" | null {
  if (editor.isActive("taskItem")) return "taskItem";
  if (editor.isActive("listItem")) return "listItem";
  return null;
}

/**
 * Tab and Shift-Tab always stay inside the notes editor, like Apple Notes:
 * list items indent/outdent, plain lines get an indent, tables move between
 * cells. Runs after the list and table extensions' own Tab handling (low
 * priority) and catches whatever they leave. Esc leaves the editor, so
 * keyboard users still have a way out.
 */
export const TabIndent = Extension.create({
  name: "tabIndent",
  priority: 10,

  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        const item = listItemType(editor);
        if (item) {
          editor.commands.sinkListItem(item);
          return true;
        }
        if (editor.isActive("table")) {
          if (!editor.commands.goToNextCell()) editor.chain().addRowAfter().goToNextCell().run();
          return true;
        }
        if (editor.isActive("codeBlock")) return editor.commands.insertContent("\t");
        return editor.commands.insertContent(INDENT);
      },
      "Shift-Tab": ({ editor }) => {
        const item = listItemType(editor);
        if (item) {
          editor.commands.liftListItem(item);
          return true;
        }
        if (editor.isActive("table")) {
          editor.commands.goToPreviousCell();
          return true;
        }
        // Remove one indent at the start of the line, if there is one.
        const { $from, empty } = editor.state.selection;
        if (empty) {
          const lineStart = $from.start();
          const lead = $from.parent.textContent.slice(0, INDENT.length);
          if (lead === INDENT) {
            editor.commands.deleteRange({ from: lineStart, to: lineStart + INDENT.length });
          }
        }
        return true;
      },
    };
  },
});
