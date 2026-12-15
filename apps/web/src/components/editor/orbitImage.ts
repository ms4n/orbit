import Image from "@tiptap/extension-image";
import type { Node as PmNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";

export type ImageAlign = "left" | "center" | "right";

export interface ImageLayout {
  /** Pixel width (120..1200) or null for full container width. */
  width: number | null;
  align: ImageAlign;
  /** Optional caption parsed from title (excluding layout tokens). */
  caption: string;
}

const MIN_WIDTH = 120;
const MAX_WIDTH = 1200;
const FILENAME_ONLY = /^[\w .()-]+\.(png|jpe?g|gif|webp|avif)$/i;

/**
 * Parses layout metadata encoded inside a standard Markdown image title, e.g.:
 *   ![Checkout error](url "w=520 align=center")
 * Keeping it in `title` preserves standard Markdown everywhere.
 */
export function parseImageLayout(title: string | null | undefined): ImageLayout {
  let width: number | null = null;
  let align: ImageAlign = "left";
  const rest: string[] = [];
  for (const part of String(title ?? "").trim().split(/\s+/).filter(Boolean)) {
    const wMatch = /^w=(\d{2,4})$/i.exec(part);
    if (wMatch) {
      const n = Number(wMatch[1]);
      if (Number.isFinite(n)) width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(n)));
      continue;
    }
    const aMatch = /^align=(left|center|right)$/i.exec(part);
    if (aMatch) {
      align = aMatch[1]!.toLowerCase() as ImageAlign;
      continue;
    }
    rest.push(part);
  }
  return { width, align, caption: rest.join(" ") };
}

export function formatImageTitle(layout: ImageLayout): string | null {
  const parts: string[] = [];
  if (layout.width !== null) {
    parts.push(`w=${Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(layout.width)))}`);
  }
  if (layout.align !== "left") {
    parts.push(`align=${layout.align}`);
  }
  if (layout.caption.trim()) {
    parts.push(layout.caption.trim());
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

function visibleCaption(alt: string | null | undefined, layoutCaption: string): string {
  if (layoutCaption.trim()) return layoutCaption.trim();
  const cleanAlt = String(alt ?? "").trim();
  if (!cleanAlt || FILENAME_ONLY.test(cleanAlt)) return "";
  return cleanAlt;
}

const SVG_NS = "http://www.w3.org/2000/svg";

/** A 14px line glyph (stroke paths on a 16px grid), drawn in currentColor like Orbit's icons. */
function glyph(paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.4");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

const GLYPHS = {
  alignLeft: ["M2.5 4h11", "M2.5 7h7", "M2.5 10h11", "M2.5 13h7"],
  alignCenter: ["M2.5 4h11", "M4.5 7h7", "M2.5 10h11", "M4.5 13h7"],
  alignRight: ["M2.5 4h11", "M6.5 7h7", "M2.5 10h11", "M6.5 13h7"],
  expand: ["M9.5 2.5h4v4", "M13.5 2.5 9.5 6.5", "M6.5 13.5h-4v-4", "M2.5 13.5l4-4"],
};

/** Shared accessible lightbox overlay for clicking any image to inspect full size. */
let activeLightbox: (() => void) | null = null;

function openLightbox(src: string, caption: string) {
  if (activeLightbox) activeLightbox();
  // Focus goes back to whatever opened it (the image or its zoom button).
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const overlay = document.createElement("div");
  overlay.className = "orbit-lightbox";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", caption || "Image preview");

  const bar = document.createElement("div");
  bar.className = "orbit-lightbox-bar";

  const titleEl = document.createElement("span");
  titleEl.className = "orbit-lightbox-title";
  titleEl.textContent = caption;

  const actions = document.createElement("div");
  actions.className = "orbit-lightbox-actions";

  const openLink = document.createElement("a");
  openLink.className = "orbit-lightbox-btn";
  openLink.href = src;
  openLink.target = "_blank";
  openLink.rel = "noopener noreferrer";
  openLink.textContent = "Open original";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "orbit-lightbox-btn";
  closeBtn.textContent = "Close";
  closeBtn.setAttribute("aria-label", "Close preview");

  actions.append(openLink, closeBtn);
  bar.append(titleEl, actions);

  const stage = document.createElement("div");
  stage.className = "orbit-lightbox-stage";

  const img = document.createElement("img");
  img.src = src;
  img.alt = caption;
  img.className = "orbit-lightbox-img";
  stage.append(img);

  overlay.append(bar, stage);

  const close = () => {
    window.removeEventListener("keydown", onKeyDown);
    overlay.remove();
    if (activeLightbox === close) activeLightbox = null;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };

  closeBtn.addEventListener("click", close);
  stage.addEventListener("click", (e) => {
    if (e.target === stage) close();
  });
  window.addEventListener("keydown", onKeyDown);

  activeLightbox = close;
  document.body.append(overlay);
  closeBtn.focus();
}

function orbitImageView(initial: PmNode, editor: Editor, getPos: () => number | undefined) {
  let node = initial;
  const editable = editor.isEditable;

  const dom = document.createElement("figure");
  dom.className = "orbit-image";
  dom.contentEditable = "false";

  const frame = document.createElement("div");
  frame.className = "orbit-image-frame";

  const img = document.createElement("img");
  img.loading = "lazy";
  img.decoding = "async";
  img.draggable = editable;

  const fallback = document.createElement("div");
  fallback.className = "orbit-image-fallback";
  fallback.hidden = true;

  const captionEl = document.createElement("figcaption");
  captionEl.className = "orbit-image-caption";
  captionEl.hidden = true;

  const bar = document.createElement("div");
  bar.className = "orbit-image-bar";

  const handle = document.createElement("div");
  handle.className = "orbit-image-resize";
  handle.title = "Drag to resize";

  const updateLayout = (patch: Partial<ImageLayout>) => {
    const pos = getPos();
    if (typeof pos !== "number") return;
    const current = parseImageLayout(node.attrs.title);
    const nextTitle = formatImageTitle({ ...current, ...patch });
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        title: nextTitle,
      })
    );
  };

  const mkBtn = (content: string | SVGSVGElement, title: string, onClick: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "orbit-image-btn";
    if (typeof content === "string") b.textContent = content;
    else {
      b.classList.add("is-icon");
      b.append(content);
    }
    b.title = title;
    b.setAttribute("aria-label", title);
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return b;
  };

  const sizeSmall = mkBtn("S", "Small (320px)", () => updateLayout({ width: 320 }));
  const sizeMed = mkBtn("M", "Medium (520px)", () => updateLayout({ width: 520 }));
  const sizeFull = mkBtn("Full", "Full width", () => updateLayout({ width: null }));
  const sep = document.createElement("span");
  sep.className = "orbit-image-sep";
  sep.setAttribute("aria-hidden", "true");
  const alignLeft = mkBtn(glyph(GLYPHS.alignLeft), "Align left", () => updateLayout({ align: "left" }));
  const alignCenter = mkBtn(glyph(GLYPHS.alignCenter), "Align center", () => updateLayout({ align: "center" }));
  const alignRight = mkBtn(glyph(GLYPHS.alignRight), "Align right", () => updateLayout({ align: "right" }));
  const sep2 = document.createElement("span");
  sep2.className = "orbit-image-sep";
  sep2.setAttribute("aria-hidden", "true");
  const zoomBtn = mkBtn(glyph(GLYPHS.expand), "View full size", () => {
    const layout = parseImageLayout(node.attrs.title);
    openLightbox(String(node.attrs.src ?? ""), visibleCaption(node.attrs.alt, layout.caption) || String(node.attrs.alt ?? ""));
  });

  if (editable) {
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Image layout");
    handle.setAttribute("aria-hidden", "true");
    bar.append(sizeSmall, sizeMed, sizeFull, sep, alignLeft, alignCenter, alignRight, sep2, zoomBtn);
    frame.append(img, fallback, bar, handle);
  } else {
    frame.append(img, fallback);
    img.tabIndex = 0;
    img.setAttribute("role", "button");
    img.setAttribute("aria-label", "View full size");
    img.addEventListener("click", () => {
      const layout = parseImageLayout(node.attrs.title);
      openLightbox(String(node.attrs.src ?? ""), visibleCaption(node.attrs.alt, layout.caption) || String(node.attrs.alt ?? ""));
    });
    img.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        const layout = parseImageLayout(node.attrs.title);
        openLightbox(String(node.attrs.src ?? ""), visibleCaption(node.attrs.alt, layout.caption) || String(node.attrs.alt ?? ""));
      }
    });
  }

  dom.append(frame, captionEl);

  img.addEventListener("load", () => {
    fallback.hidden = true;
    img.hidden = false;
  });
  img.addEventListener("error", () => {
    img.hidden = true;
    fallback.hidden = false;
    fallback.textContent = `Image unavailable: ${String(node.attrs.alt || node.attrs.src || "attachment")}`;
  });

  // Pointer drag resizing on the right edge (editable mode only).
  let resizeStartX = 0;
  let resizeStartW = 0;
  let resizing = false;

  const onPointerMove = (e: PointerEvent) => {
    if (!resizing) return;
    const dx = e.clientX - resizeStartX;
    const maxW = Math.min(MAX_WIDTH, dom.clientWidth || MAX_WIDTH);
    const nextW = Math.max(MIN_WIDTH, Math.min(maxW, Math.round(resizeStartW + dx)));
    frame.style.width = `${nextW}px`;
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!resizing) return;
    resizing = false;
    dom.classList.remove("is-resizing");
    handle.releasePointerCapture(e.pointerId);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    const finalW = Math.round(frame.getBoundingClientRect().width);
    if (finalW >= MIN_WIDTH) updateLayout({ width: finalW });
  };

  if (editable) {
    handle.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      resizing = true;
      resizeStartX = e.clientX;
      resizeStartW = frame.getBoundingClientRect().width;
      dom.classList.add("is-resizing");
      handle.setPointerCapture(e.pointerId);
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
    });
  }

  const sync = () => {
    const src = String(node.attrs.src ?? "");
    const alt = String(node.attrs.alt ?? "");
    const layout = parseImageLayout(node.attrs.title);

    if (img.getAttribute("src") !== src) img.src = src;
    img.alt = alt;
    dom.dataset.align = layout.align;
    frame.style.width = layout.width ? `${layout.width}px` : "";

    const cap = visibleCaption(alt, layout.caption);
    captionEl.textContent = cap;
    captionEl.hidden = !cap;

    if (editable) {
      const mark = (b: HTMLButtonElement, on: boolean) => {
        b.dataset.active = on ? "true" : "false";
        b.setAttribute("aria-pressed", on ? "true" : "false");
      };
      mark(sizeSmall, layout.width === 320);
      mark(sizeMed, layout.width === 520);
      mark(sizeFull, layout.width === null);
      mark(alignLeft, layout.align === "left");
      mark(alignCenter, layout.align === "center");
      mark(alignRight, layout.align === "right");
    }
  };

  sync();

  return {
    dom,
    update(next: PmNode) {
      if (next.type !== node.type) return false;
      node = next;
      sync();
      return true;
    },
    selectNode() {
      dom.classList.add("ProseMirror-selectednode");
    },
    deselectNode() {
      dom.classList.remove("ProseMirror-selectednode");
    },
    stopEvent(event: Event) {
      const target = event.target as globalThis.Node;
      return bar.contains(target) || handle.contains(target);
    },
    ignoreMutation() {
      return true;
    },
    destroy() {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    },
  };
}

/**
 * Inline-positioned image block with Notion/Apple Notes ergonomics:
 * drag-to-reposition, drag-to-resize, S/M/Full presets, alignment, subtle
 * captions, and click-to-zoom lightbox. Stores layout cleanly in standard
 * Markdown image titles (`![caption](url "w=520 align=center")`).
 */
export const OrbitImage = Image.extend({
  draggable: true,
  addNodeView() {
    return ({ node, editor, getPos }) =>
      orbitImageView(node, editor as Editor, getPos as () => number | undefined);
  },
}).configure({ inline: false, allowBase64: false });
