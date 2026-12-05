import { Paragraph } from "@tiptap/extension-paragraph";

/** How an empty paragraph (a blank line) is written in the stored markdown. */
export const BLANK_LINE = "&nbsp;";

/**
 * Paragraphs that keep blank lines.
 *
 * In markdown, any run of empty lines is just one paragraph break, so a blank
 * line typed between two paragraphs would vanish on the next load. TipTap
 * only marks the second blank line in a row; this marks every one, at the top
 * level of the notes (`&nbsp;`, which TipTap already reads back as an empty
 * paragraph). Inside lists and tables it keeps TipTap's own behaviour.
 */
export const BlankLineParagraph = Paragraph.extend({
  renderMarkdown(node, helpers, ctx) {
    const content = Array.isArray(node?.content) ? node.content : [];
    const topLevel = !ctx?.parentType || ctx.parentType === "doc";
    if (content.length === 0 && topLevel) return BLANK_LINE;
    return this.parent?.(node, helpers, ctx) ?? "";
  },
});

/** Blank lines at the very end of the notes aren't worth keeping. */
export function trimTrailingBlankLines(markdown: string): string {
  return markdown.replace(/(?:\s*&nbsp;\s*)+$/, "").trimEnd();
}
