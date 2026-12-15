import { useSyncExternalStore } from "react";
import type { ComposeReportInput } from "@orbit/shared";
import { reportsApi } from "./reportsApi";

/** A little longer than the server's own 20 s limit, so its answer wins when it comes. */
const COMPOSE_TIMEOUT_MS = 25_000;

export interface Draft {
  title: string;
  body: string;
}

/**
 * Asks the server to tidy raw text into a report or tab. Resolves with the
 * tidied draft, or null on any failure (offline, not set up, timeout): the
 * caller then saves the text as written. Never throws.
 */
export async function tidyUp(
  input: ComposeReportInput,
  /** Cancels it (the dialog closed); it then resolves null like any failure. */
  cancel?: AbortSignal
): Promise<(Draft & { changed: boolean }) | null> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), COMPOSE_TIMEOUT_MS);
  const stop = () => ctrl.abort();
  if (cancel?.aborted) ctrl.abort();
  else cancel?.addEventListener("abort", stop, { once: true });
  try {
    const res = await reportsApi.compose(input, ctrl.signal);
    if (!res?.title?.trim()) return null;
    return { title: res.title.trim(), body: res.body ?? "", changed: !!res.changed };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
    cancel?.removeEventListener("abort", stop);
  }
}

/**
 * A title from the first line that has words in it, with Markdown marks
 * (bullets, quotes, headings, emphasis, code fences) taken off, cut to fit.
 * Falls back to `fallback` when the text is only markup.
 */
export function firstLine(text: string, max: number, fallback: string): string {
  for (const line of text.split("\n")) {
    const clean = line
      .replace(/^\s*(?:(?:[-*+>#]+|\d+[.)]|```\S*|\[[ xX]\])\s*)+/, "")
      .replace(/[*_`~]+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (/[\p{L}\p{N}]/u.test(clean)) return clean.slice(0, max).trimEnd();
  }
  return fallback;
}

/**
 * What the AI did to a report or tab this session, for the quiet line under
 * it: "tidied" keeps the text as written so Undo can put it back; "raw" means
 * the tidy-up failed and it was saved as written. Memory only: a reload
 * forgets it, which is the point.
 */
export type TidyNote = { kind: "tidied"; raw: Draft; tidied: Draft } | { kind: "raw" };

const notes = new Map<string, TidyNote>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

export const tidyKey = {
  report: (reportId: string) => `report:${reportId}`,
  page: (reportId: string, pageId: string) => `page:${reportId}:${pageId}`,
};

export function setTidyNote(key: string, note: TidyNote) {
  notes.set(key, note);
  emit();
}

export function clearTidyNote(key: string) {
  if (notes.delete(key)) emit();
}

/** Drops the "saved as written" notes of every report but this one: they're said once, while it's open. */
export function clearRawNotesExcept(reportId: string) {
  let changed = false;
  for (const [key, note] of notes) {
    if (note.kind === "raw" && key !== tidyKey.report(reportId) && !key.startsWith(`page:${reportId}:`)) {
      changed = notes.delete(key) || changed;
    }
  }
  if (changed) emit();
}

export function getTidyNote(key: string): TidyNote | undefined {
  return notes.get(key);
}

export function useTidyNote(key: string | null): TidyNote | undefined {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => (key ? notes.get(key) : undefined)
  );
}
