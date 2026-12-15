import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import type { Node as PmNode } from "@tiptap/pm/model";
import type { ViewMutationRecord } from "@tiptap/pm/view";
import type { Editor } from "@tiptap/react";
import { common, createLowlight } from "lowlight";
import { onThemeChange, renderMermaid } from "./mermaid";

const lowlight = createLowlight(common);

/** Short names AI-written reports tend to use, mapped to lowlight's. */
const ALIASES: Record<string, string> = { sh: "bash", shell: "bash", zsh: "bash", js: "javascript", ts: "typescript" };
for (const [alias, name] of Object.entries(ALIASES)) {
  if (!lowlight.registered(alias) && lowlight.registered(name)) lowlight.registerAlias(name, [alias]);
}

const RENDER_DELAY_MS = 300;

function isMermaid(node: PmNode): boolean {
  return String(node.attrs.language ?? "").toLowerCase() === "mermaid";
}

/** A plain code block: <pre data-language><code>, highlighted by lowlight's decorations. */
function codeView(node: PmNode) {
  const dom = document.createElement("pre");
  const contentDOM = document.createElement("code");
  const setLanguage = (lang: string | null) => {
    if (lang) {
      dom.dataset.language = lang;
      contentDOM.className = `language-${lang}`;
    } else {
      delete dom.dataset.language;
      contentDOM.removeAttribute("class");
    }
  };
  setLanguage(node.attrs.language);
  dom.append(contentDOM);
  return {
    dom,
    contentDOM,
    update(next: PmNode) {
      if (next.type !== node.type || isMermaid(next)) return false;
      setLanguage(next.attrs.language);
      return true;
    },
  };
}

/**
 * A ```mermaid block: shows the diagram, and (when editable) a button to
 * switch to the source and back. Invalid source shows the error and the code.
 */
function mermaidView(initial: PmNode, editor: Editor, getPos: () => number | undefined) {
  let node = initial;
  const editable = editor.isEditable;
  let mode: "diagram" | "source" = editable && !node.textContent.trim() ? "source" : "diagram";
  let rendered: string | null = null;
  let timer: number | null = null;
  let wasInside = false;
  let destroyed = false;

  const dom = document.createElement("div");
  dom.className = "orbit-mermaid";

  const bar = document.createElement("div");
  bar.className = "orbit-mermaid-bar";
  bar.contentEditable = "false";
  const label = document.createElement("span");
  label.textContent = "Diagram";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "orbit-mermaid-toggle";
  bar.append(label, toggle);

  const diagram = document.createElement("div");
  diagram.className = "orbit-mermaid-diagram";
  diagram.contentEditable = "false";

  const errorBox = document.createElement("div");
  errorBox.className = "orbit-mermaid-error";
  errorBox.contentEditable = "false";
  errorBox.setAttribute("role", "alert");

  const pre = document.createElement("pre");
  pre.dataset.language = "mermaid";
  const contentDOM = document.createElement("code");
  contentDOM.className = "language-mermaid";
  pre.append(contentDOM);

  if (editable) dom.append(bar);
  dom.append(diagram, errorBox, pre);

  const sync = () => {
    dom.dataset.mode = mode;
    toggle.textContent = mode === "diagram" ? "Edit" : "Done";
    toggle.title = mode === "diagram" ? "Edit the diagram's source" : "Show the diagram";
  };

  const render = async () => {
    const source = node.textContent;
    if (!source.trim()) {
      diagram.replaceChildren();
      errorBox.textContent = "";
      dom.classList.remove("has-error");
      rendered = source;
      return;
    }
    try {
      const svg = await renderMermaid(source);
      if (destroyed || node.textContent !== source) return;
      diagram.innerHTML = svg;
      errorBox.textContent = "";
      dom.classList.remove("has-error");
    } catch (err) {
      if (destroyed || node.textContent !== source) return;
      diagram.replaceChildren();
      const msg = err instanceof Error ? err.message : String(err);
      errorBox.textContent = `This diagram could not be drawn. ${msg}`.trim();
      dom.classList.add("has-error");
    }
    rendered = source;
  };

  const scheduleRender = (delay = RENDER_DELAY_MS) => {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      if (mode === "diagram") void render();
    }, delay);
  };

  const setMode = (next: "diagram" | "source") => {
    mode = next;
    sync();
    if (mode === "diagram" && rendered !== node.textContent) void render();
  };

  toggle.addEventListener("mousedown", (e) => e.preventDefault());
  toggle.addEventListener("click", () => {
    if (mode === "source") {
      setMode("diagram");
    } else {
      setMode("source");
      const pos = getPos();
      if (typeof pos === "number") editor.chain().focus().setTextSelection(pos + node.nodeSize - 1).run();
    }
  });
  if (editable) diagram.addEventListener("dblclick", () => setMode("source"));

  // Moving the caret into a diagram (arrow keys, clicking its edge) opens the source.
  const onSelection = () => {
    const pos = getPos();
    if (typeof pos !== "number") return;
    const { from, to } = editor.state.selection;
    const inside = from > pos && to < pos + node.nodeSize;
    if (inside && !wasInside && mode === "diagram" && editor.isEditable && editor.isFocused) setMode("source");
    wasInside = inside;
  };
  if (editable) editor.on("selectionUpdate", onSelection);

  const offTheme = onThemeChange(() => {
    rendered = null;
    if (mode === "diagram") void render();
  });

  sync();
  if (mode === "diagram") void render();

  return {
    dom,
    contentDOM,
    update(next: PmNode) {
      if (next.type !== node.type || !isMermaid(next)) return false;
      const changed = next.textContent !== node.textContent;
      node = next;
      if (changed && mode === "diagram") scheduleRender(0);
      return true;
    },
    stopEvent(event: Event) {
      return bar.contains(event.target as globalThis.Node) || diagram.contains(event.target as globalThis.Node);
    },
    ignoreMutation(mutation: ViewMutationRecord) {
      if (mutation.type === "selection") return false;
      return !contentDOM.contains(mutation.target);
    },
    destroy() {
      destroyed = true;
      if (timer) window.clearTimeout(timer);
      offTheme();
      if (editable) editor.off("selectionUpdate", onSelection);
    },
  };
}

/**
 * Fenced code with syntax highlighting (lowlight's common languages), and
 * ```mermaid fences drawn as diagrams. Markdown stays a plain fence with its
 * language, so nothing about the stored text changes.
 */
export const OrbitCodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ({ node, editor, getPos }) =>
      isMermaid(node) ? mermaidView(node, editor as Editor, getPos as () => number | undefined) : codeView(node);
  },
}).configure({ lowlight, defaultLanguage: null, enableTabIndentation: false });
