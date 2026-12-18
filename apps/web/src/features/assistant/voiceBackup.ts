/**
 * Keeps each voice recording on this device until the assistant has it, so a
 * bad connection never loses what you said. Clips live in IndexedDB (they
 * survive reloads and app restarts) and are deleted once sent or discarded.
 * Each clip belongs to the account that recorded it.
 */

import { getActiveAccount } from "../../lib/account";

export interface SavedClip {
  id: string;
  blob: Blob;
  /** Recording length in seconds. */
  seconds: number;
  createdAt: number;
  /**
   * What was heard live, if live transcription worked. A retry then re-sends
   * this text (with the same idempotency key) instead of the audio.
   */
  transcript?: string;
  /**
   * Email of the account that recorded it. A clip is only offered, retried
   * or sent under that account (the request carries it; see sendClip).
   */
  account?: string;
  /** The report it was recorded about (attached in the dock), so a retry keeps it. */
  reportId?: string;
  /** The team workspace on screen when it was recorded (Orbit 2.0). */
  activeTeam?: string;
  /** The report project workspace open when recorded, if any. */
  reportProjectId?: string;
}

const DB_NAME = "orbit-voice";
const STORE = "clips";
/** Unsent clips older than this are dropped. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CLIPS = 10;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      })
  );
}

/** Saves a clip, tagged with the account on screen unless it already has one. */
export async function saveClip(clip: SavedClip): Promise<void> {
  if (!clip.account) clip.account = getActiveAccount() ?? undefined;
  await run("readwrite", (s) => s.put(clip));
}

export async function deleteClip(id: string): Promise<void> {
  await run("readwrite", (s) => s.delete(id));
}

/**
 * The account on screen's unsent clips, newest first. Old or surplus clips are
 * removed on the way. Clips saved before accounts were tagged (single-account
 * days, so the account that was signed in) are claimed by the first account
 * that lists them.
 */
export async function listClips(account: string | null = getActiveAccount()): Promise<SavedClip[]> {
  if (!account) return [];
  const all = (await run<SavedClip[]>("readonly", (s) => s.getAll())).sort((a, b) => b.createdAt - a.createdAt);
  const cutoff = Date.now() - MAX_AGE_MS;
  const fresh = all.filter((c) => c.createdAt >= cutoff);
  await Promise.all(all.filter((c) => c.createdAt < cutoff).map((c) => deleteClip(c.id)));
  for (const c of fresh) {
    if (!c.account) await saveClip({ ...c, account }).catch(() => {});
  }
  const mine = fresh.filter((c) => (c.account ?? account) === account);
  await Promise.all(mine.slice(MAX_CLIPS).map((c) => deleteClip(c.id)));
  return mine.slice(0, MAX_CLIPS).map((c) => ({ ...c, account }));
}
