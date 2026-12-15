import type { Extensions } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import Highlight from "@tiptap/extension-highlight";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import { Placeholder } from "@tiptap/extensions";
import { TabIndent } from "./tabIndent";
import { BackslashHardBreak, BlankLineParagraph } from "./blankLines";
import { OrbitCodeBlock } from "./codeBlock";
import { PersonChips, type PersonUser } from "./personChips";

export const DEFAULT_NOTES_PLACEHOLDER = "Notes, context or links…  Type - for a list, [ ] for a checklist";

/**
 * Links whose text is their own address (a bare URL or email that markdown
 * autolinked) are written back bare, so `dev@company.com` or
 * `https://example.com` stay as typed instead of becoming `[x](x)`.
 */
const BareLink = Link.extend({
  renderMarkdown(node, h, ctx) {
    const href: string = node.attrs?.href ?? "";
    const title: string = node.attrs?.title ?? "";
    const text = h.renderChildren(node);
    // Marks are rendered around a placeholder; the real text comes in ctx.meta.markText.
    const shown = (ctx?.meta as { markText?: string } | undefined)?.markText ?? text;
    if (!title && /^(https?:\/\/\S+|[^\s@]+@[^\s@]+\.[A-Za-z]{2,})$/.test(shown)) {
      if (href === shown || href === `mailto:${shown}`) return text;
    }
    return title ? `[${text}](${href} "${title}")` : `[${text}](${href})`;
  },
});

interface Options {
  editable: boolean;
  placeholder?: string;
  getUsers?: () => PersonUser[] | undefined;
}

/** The one extension list behind both the notes editor and the read-only MarkdownView. */
export function markdownExtensions({ editable, placeholder, getUsers }: Options): Extensions {
  return [
    StarterKit.configure({
      // Replaced by BlankLineParagraph, which keeps blank lines.
      paragraph: false,
      hardBreak: false,
      // Replaced by OrbitCodeBlock (highlighting and diagrams) and BareLink.
      codeBlock: false,
      link: false,
      // h4 is not in the toolbar, but kept so reports with #### round-trip.
      heading: { levels: [1, 2, 3, 4] },
    }),
    BareLink.configure({ openOnClick: true, autolink: editable, linkOnPaste: editable }),
    BlankLineParagraph,
    BackslashHardBreak,
    OrbitCodeBlock,
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    Highlight,
    Image.configure({ inline: false, allowBase64: false }),
    ...(editable ? [Placeholder.configure({ placeholder: placeholder ?? DEFAULT_NOTES_PLACEHOLDER }), TabIndent] : []),
    PersonChips.configure({ getUsers: getUsers ?? (() => undefined) }),
    Markdown,
  ];
}
