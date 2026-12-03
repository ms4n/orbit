/**
 * Keeps each voice recording on this device until the assistant has it, so a
 * bad connection never loses what you said. Clips live in IndexedDB (they
 * survive reloads and app restarts) and are deleted once sent or discarded.
 */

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

export async function saveClip(clip: SavedClip): Promise<void> {
  await run("readwrite", (s) => s.put(clip));
}

export async function deleteClip(id: string): Promise<void> {
  await run("readwrite", (s) => s.delete(id));
}

/** Unsent clips, newest first. Old or surplus clips are removed on the way. */
export async function listClips(): Promise<SavedClip[]> {
  const all = (await run<SavedClip[]>("readonly", (s) => s.getAll())).sort((a, b) => b.createdAt - a.createdAt);
  const cutoff = Date.now() - MAX_AGE_MS;
  const keep = all.filter((c, i) => c.createdAt >= cutoff && i < MAX_CLIPS);
  await Promise.all(all.filter((c) => !keep.includes(c)).map((c) => deleteClip(c.id)));
  return keep;
}
