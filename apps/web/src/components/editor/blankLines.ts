import { Paragraph } from "@tiptap/extension-paragraph";
import { HardBreak } from "@tiptap/extension-hard-break";
import type { Slice } from "@tiptap/pm/model";
import { Fragment, Slice as PmSlice } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";

/**
 * Blank lines and line breaks that survive being saved as markdown.
 *
 * Markdown drops empty paragraphs and turns trailing-space line breaks into
 * plain spaces, so:
 * - an empty top-level paragraph is written as "&nbsp;", which the parser
 *   reads back as an empty paragraph;
 * - a Shift+Enter line break is written as a backslash before the newline
 *   (also standard markdown), which keeps runs of them and no stray spaces;
 * - line breaks at the very end of a paragraph (invisible) are left out.
 */
export const BLANK_LINE = "&nbsp;";

type MdNode = { type?: string; content?: MdNode[] };

export const BlankLineParagraph = Paragraph.extend({
  renderMarkdown(node, helpers, ctx) {
    const content: MdNode[] = Array.isArray(node?.content) ? [...node.content] : [];
    while (content.length > 0 && content[content.length - 1]?.type === "hardBreak") content.pop();
    const topLevel = !ctx?.parentType || ctx.parentType === "doc";
    if (content.length === 0) return topLevel ? BLANK_LINE : "";
    return this.parent?.({ ...node, content }, helpers, ctx) ?? "";
  },
});

export const BackslashHardBreak = HardBreak.extend({
  renderMarkdown: () => "\\\n",
});

export function trimTrailingBlankLines(markdown: string): string {
  return markdown.replace(/(?:\s*&nbsp;\s*)+$/, "").trimEnd();
}

/**
 * Pasted plain text keeps its blank lines: one paragraph per line, empty
 * lines included (the default parser merges runs of newlines).
 */
export function textToParagraphs(text: string, view: EditorView): Slice {
  const { schema } = view.state;
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  const nodes = lines.map((line) => schema.nodes.paragraph!.create(null, line ? schema.text(line) : null));
  return new PmSlice(Fragment.fromArray(nodes), 1, 1);
}
