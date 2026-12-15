import { Extension, type Editor } from "@tiptap/react";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/** Someone a note can mention as `@email`. Without a name, the chip shows the part before the email's @. */
export interface PersonUser {
  email: string;
  name?: string;
}

/** "@" + an email, not itself part of a longer word or email. */
const MENTION = /(^|[^\w@.+-])@([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;

interface Mention {
  from: number;
  to: number;
  email: string;
}

function findMentions(doc: PmNode): Mention[] {
  const found: Mention[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    // One string per paragraph, so marks splitting the text (an autolinked email) don't matter.
    // Inline code and non-text nodes become filler of the same length.
    let text = "";
    node.forEach((child) => {
      if (child.isText) {
        const t = child.text ?? "";
        text += child.marks.some((m) => m.type.spec.code) ? " ".repeat(t.length) : t;
      } else {
        text += "￼".repeat(child.nodeSize);
      }
    });
    for (const m of text.matchAll(MENTION)) {
      const start = pos + 1 + (m.index ?? 0) + m[1]!.length;
      found.push({ from: start, to: start + 1 + m[2]!.length, email: m[2]! });
    }
    return false;
  });
  return found;
}

const key = new PluginKey<Mention[]>("orbitPersonChips");

export interface PersonChipsOptions {
  /** Read on every redraw, so it can return the latest list. */
  getUsers: () => PersonUser[] | undefined;
}

/**
 * Shows `@dev@company.com` as a small chip ("dev", or the person's name).
 * A decoration only: the stored markdown keeps the plain `@email` text.
 * While the caret is in or next to a mention, its text shows as typed.
 */
export const PersonChips = Extension.create<PersonChipsOptions>({
  name: "personChips",

  addOptions() {
    return { getUsers: () => undefined };
  },

  addProseMirrorPlugins() {
    const getUsers = () => this.options.getUsers();
    const decorations = (state: EditorState) => {
      const mentions = key.getState(state) ?? [];
      if (mentions.length === 0) return DecorationSet.empty;
      const names = new Map<string, string>();
      for (const u of getUsers() ?? []) if (u.name) names.set(u.email.toLowerCase(), u.name);
      const { from, to } = state.selection;
      const editing = this.editor.isEditable && this.editor.isFocused;
      const decos: Decoration[] = [];
      for (const m of mentions) {
        if (editing && from <= m.to && to >= m.from) {
          decos.push(Decoration.inline(m.from, m.to, { class: "orbit-person-raw" }));
          continue;
        }
        const label = names.get(m.email.toLowerCase()) ?? m.email.split("@")[0]!;
        decos.push(
          Decoration.widget(
            m.from,
            () => {
              const chip = document.createElement("span");
              chip.className = "orbit-person";
              chip.textContent = label;
              chip.title = m.email;
              return chip;
            },
            { side: -1, key: `person:${m.email}:${label}`, ignoreSelection: true },
          ),
          Decoration.inline(m.from, m.to, { class: "orbit-person-src" }),
        );
      }
      return DecorationSet.create(state.doc, decos);
    };

    return [
      new Plugin<Mention[]>({
        key,
        state: {
          init: (_, state) => findMentions(state.doc),
          apply: (tr, prev) => (tr.docChanged || tr.getMeta(key) ? findMentions(tr.doc) : prev),
        },
        props: { decorations },
      }),
    ];
  },
});

/** Redraws the chips, after the list of known people changes. */
export function refreshPersonChips(editor: Editor) {
  if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(key, true));
}
