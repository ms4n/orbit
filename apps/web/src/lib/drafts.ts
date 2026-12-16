/**
 * Drafts kept on this device, so nothing typed or pasted is lost when a box
 * closes, a tab switches, the app is put away or a send fails. Session drafts
 * (the assistant's typing box) last for the tab; local drafts (comments)
 * survive a reload. Storage can be missing or full: then drafts just aren't kept.
 */

/** One uploaded attachment in a draft: an image or any other file. */
export interface DraftImage {
  url: string;
  name: string;
  contentType: string;
  /** Ready-made markdown from the server (public uploads), when it gave one. */
  markdown?: string;
}

export interface Draft {
  text: string;
  images: DraftImage[];
}

export type DraftStore = "local" | "session";

function storage(kind: DraftStore): Storage | null {
  try {
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

const isImage = (v: unknown): v is DraftImage =>
  !!v &&
  typeof v === "object" &&
  typeof (v as DraftImage).url === "string" &&
  typeof (v as DraftImage).name === "string" &&
  typeof (v as DraftImage).contentType === "string";

export function readDraft(kind: DraftStore, key: string): Draft | null {
  try {
    const raw = storage(kind)?.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Draft>;
    const text = typeof parsed.text === "string" ? parsed.text : "";
    const images = Array.isArray(parsed.images) ? parsed.images.filter(isImage) : [];
    return text || images.length ? { text, images } : null;
  } catch {
    return null;
  }
}

/** Saves the draft, or forgets it once it's empty. */
export function writeDraft(kind: DraftStore, key: string, draft: Draft) {
  const store = storage(kind);
  if (!store) return;
  try {
    if (!draft.text.trim() && draft.images.length === 0) store.removeItem(key);
    else store.setItem(key, JSON.stringify(draft));
  } catch {
    /* storage full or blocked: the draft stays in memory only */
  }
}

export function clearDraft(kind: DraftStore, key: string) {
  try {
    storage(kind)?.removeItem(key);
  } catch {
    /* storage blocked */
  }
}

/** Anything a browser can show inline as a picture. */
export const isImageType = (contentType: string | undefined) => !!contentType && contentType.startsWith("image/");

/**
 * Markdown for an uploaded file, as it goes into a comment or command: an
 * image inline, anything else as a 📎 link (shown as a file chip), the same
 * as the notes editor writes them.
 */
export function attachmentMarkdown(file: DraftImage): string {
  if (file.markdown) return file.markdown;
  const name = file.name.replace(/[[\]]/g, "") || "file";
  return isImageType(file.contentType) ? `![${name}](${file.url})` : `[📎 ${name}](${file.url})`;
}
