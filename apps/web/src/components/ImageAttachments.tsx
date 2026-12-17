import { useCallback, useEffect, useRef, useState } from "react";
import { haptic } from "../lib/haptics";
import { clearDraft, isImageType, readDraft, writeDraft, type DraftImage, type DraftStore } from "../lib/drafts";
import { cn } from "./ui";
import { ImagePlus, Loader2, Paperclip, X } from "./ui/Icon";

/** At most this many files go with one command (the assistant takes 4). */
export const MAX_IMAGES = 4;
/** The upload routes take files up to this size. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** What a composer takes: only images, or any kind of file. */
export type AttachAccept = "images" | "all";

/** One file in a composer: shown at once from the device, uploaded in the background. */
export interface PendingImage {
  key: string;
  name: string;
  contentType: string;
  /** What an image thumbnail shows: a local object URL while it's this device's file, else the uploaded URL. Empty for other files. */
  preview: string;
  /** The preview is an object URL this composer made (and must revoke). */
  local: boolean;
  uploading: boolean;
  /** Set once the upload is done. */
  image: DraftImage | null;
}

const fromDraft = (image: DraftImage): PendingImage => ({
  key: image.url,
  name: image.name,
  contentType: image.contentType,
  preview: isImageType(image.contentType) ? image.url : "",
  local: false,
  uploading: false,
  image,
});

const isImageFile = (f: File) => isImageType(f.type);
const fileKey = (f: File) => `${f.name}\u0000${f.size}\u0000${f.type}\u0000${f.lastModified}`;

/** Drops repeats of the same file (same name, size, type and date). */
function dedupe(files: File[]): File[] {
  const seen = new Set<string>();
  return files.filter((f) => {
    const k = fileKey(f);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Every file in a paste or drop, of any type. Browsers fill `files`, `items`
 * or both: `files` is the real list when it has any, and `items` covers the
 * browsers that fill only that. The two aren't merged, since `items` can hold
 * one clipboard picture several times over (PNG and TIFF of the same shot).
 */
export function filesFromTransfer(dt: DataTransfer | null | undefined): File[] {
  if (!dt) return [];
  const files = dedupe(Array.from(dt.files ?? []));
  if (files.length) return files;
  const fromItems: File[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind !== "file") continue;
    const f = item.getAsFile();
    if (f) fromItems.push(f);
  }
  return dedupe(fromItems);
}

/** The images in a paste or drop. */
export const imagesFromTransfer = (dt: DataTransfer | null | undefined) => filesFromTransfer(dt).filter(isImageFile);

/**
 * A paste that is only files, so the text field shouldn't get anything: no
 * text, or just the files' names (what a file manager puts beside a copied file).
 */
export function pasteIsOnlyFiles(dt: DataTransfer, files: File[]): boolean {
  const text = dt.getData("text/plain").trim();
  if (!text) return true;
  const names = new Set(files.map((f) => f.name));
  return text.split(/\r?\n/).every((line) => names.has(line.trim()));
}

/** A drag that carries files (not text or a link). */
export const dragHasFiles = (dt: DataTransfer | null | undefined) => !!dt && Array.from(dt.types ?? []).includes("Files");

interface ImageDraftOptions {
  upload: (file: File) => Promise<DraftImage>;
  store: DraftStore;
  /** Where the draft is kept; key the component on it, so a new key starts from its own draft. */
  draftKey: string;
  /** How many files one send can carry (default 4). */
  max?: number;
  /** Only images, or any file (default). */
  accept?: AttachAccept;
  /** A file left out or an upload that failed, in words for the user. */
  onError?: (message: string) => void;
}

/**
 * Text plus pasted, dropped or picked files (images or, with accept "all",
 * any file), saved on this device as they change. Files upload at once; an upload that finishes after the composer
 * closed still lands in the saved draft. Nothing is cleared until `clear()`,
 * which callers run only once a send has worked.
 */
export function useImageDraft({ upload, store, draftKey, max = MAX_IMAGES, accept = "all", onError }: ImageDraftOptions) {
  const [initial] = useState(() => readDraft(store, draftKey));
  const [text, setText] = useState(initial?.text ?? "");
  const [images, setImages] = useState<PendingImage[]>(() => (initial?.images ?? []).slice(0, max).map(fromDraft));
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const alive = useRef(true);
  const uploadRef = useRef(upload);
  uploadRef.current = upload;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      for (const i of imagesRef.current) if (i.local) URL.revokeObjectURL(i.preview);
    };
  }, []);

  // Saved on every change: text, and the images that finished uploading.
  useEffect(() => {
    writeDraft(store, draftKey, { text, images: images.flatMap((i) => (i.image ? [i.image] : [])) });
  }, [store, draftKey, text, images]);

  const addFiles = useCallback(
    (files: File[]) => {
      const noun = accept === "images" ? "images" : "files";
      const typed = accept === "images" ? files.filter(isImageFile) : files;
      if (typed.length === 0) {
        if (files.length) onErrorRef.current?.("Only images can be attached here.");
        return;
      }
      const picked = typed.filter((f) => f.size <= MAX_FILE_BYTES);
      const tooBig = typed.length - picked.length;
      if (tooBig) {
        const which = tooBig === 1 ? `${typed.find((f) => f.size > MAX_FILE_BYTES)?.name || "That file"} is` : `${tooBig} files are`;
        onErrorRef.current?.(`${which} over 10 MB, so left out.`);
        if (picked.length === 0) return;
      }
      const room = max - imagesRef.current.length;
      if (room <= 0) {
        onErrorRef.current?.(`Up to ${max} ${noun} at a time.`);
        return;
      }
      if (picked.length > room) onErrorRef.current?.(`Up to ${max} ${noun} at a time, so ${picked.length - room} left out.`);
      haptic("light");
      const added = picked.slice(0, room).map<PendingImage & { file: File }>((file) => {
        const image = isImageFile(file);
        return {
          key: crypto.randomUUID(),
          name: file.name || (image ? "image" : "file"),
          contentType: file.type || "application/octet-stream",
          preview: image ? URL.createObjectURL(file) : "",
          local: image,
          uploading: true,
          image: null,
          file,
        };
      });
      imagesRef.current = [...imagesRef.current, ...added];
      setImages((cur) => [...cur, ...added.map(({ file: _file, ...rest }) => rest)]);
      for (const item of added) {
        uploadRef
          .current(item.file)
          .then((image) => {
            if (!alive.current) {
              // Closed while uploading: keep it in the saved draft for next time.
              if (item.local) URL.revokeObjectURL(item.preview);
              const saved = readDraft(store, draftKey) ?? { text: "", images: [] };
              writeDraft(store, draftKey, { ...saved, images: [...saved.images, image].slice(0, max) });
              return;
            }
            setImages((cur) => cur.map((i) => (i.key === item.key ? { ...i, uploading: false, image, contentType: image.contentType || i.contentType } : i)));
          })
          .catch((err: unknown) => {
            if (item.local) URL.revokeObjectURL(item.preview);
            if (!alive.current) return;
            setImages((cur) => cur.filter((i) => i.key !== item.key));
            haptic("warning");
            onErrorRef.current?.(err instanceof Error && err.message ? err.message : `${item.name} didn't upload.`);
          });
      }
    },
    [accept, draftKey, max, store]
  );

  const remove = useCallback((key: string) => {
    haptic("light");
    setImages((cur) => {
      const gone = cur.find((i) => i.key === key);
      if (gone?.local) URL.revokeObjectURL(gone.preview);
      return cur.filter((i) => i.key !== key);
    });
  }, []);

  /** Forgets the draft: only after it was sent. */
  const clear = useCallback(() => {
    for (const i of imagesRef.current) if (i.local) URL.revokeObjectURL(i.preview);
    imagesRef.current = [];
    setImages([]);
    setText("");
    clearDraft(store, draftKey);
  }, [draftKey, store]);

  const ready = images.flatMap((i) => (i.image ? [i.image] : []));
  const uploading = images.some((i) => i.uploading);
  const hasContent = text.trim().length > 0 || images.length > 0;
  return { text, setText, images, ready, uploading, hasContent, addFiles, remove, clear };
}

const REMOVE_BTN =
  "absolute w-4 h-4 rounded-full inline-flex items-center justify-center bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-hairline)] cursor-pointer touch-manipulation after:absolute after:-inset-1.5 after:content-['']";

function RemoveButton({ item, onRemove, className }: { item: PendingImage; onRemove: (key: string) => void; className: string }) {
  return (
    <button
      type="button"
      data-haptic
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => onRemove(item.key)}
      aria-label={`Remove ${item.name}`}
      title="Remove"
      className={cn(REMOVE_BTN, className)}
    >
      <X className="w-2.5 h-2.5" strokeWidth={2.25} />
    </button>
  );
}

/** One attachment: a thumbnail for an image the browser can show, else a file chip. */
function StripItem({ item, onRemove }: { item: PendingImage; onRemove: (key: string) => void }) {
  // A picture the browser can't draw (HEIC on Chrome, say) falls back to its file chip.
  const [broken, setBroken] = useState(false);
  const title = item.uploading ? `Uploading ${item.name}` : item.name;
  if (isImageType(item.contentType) && item.preview && !broken) {
    return (
      <div
        role="listitem"
        className="relative shrink-0 h-9 w-12 rounded-[10px] overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-hover)]"
        title={title}
      >
        <img src={item.preview} alt={item.name} draggable={false} onError={() => setBroken(true)} className="w-full h-full object-cover" />
        {item.uploading && (
          <span className="absolute inset-0 inline-flex items-center justify-center bg-[var(--bg-surface)]/55">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--text-secondary)]" strokeWidth={2} aria-label="Uploading" />
          </span>
        )}
        <RemoveButton item={item} onRemove={onRemove} className="top-0.5 right-0.5" />
      </div>
    );
  }
  return (
    <div
      role="listitem"
      className="relative shrink-0 h-9 max-w-[168px] pl-2.5 pr-7 inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-hover)]"
      title={title}
    >
      {item.uploading ? (
        <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-[var(--text-secondary)]" strokeWidth={2} aria-label="Uploading" />
      ) : (
        <Paperclip className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.8} aria-hidden />
      )}
      <span className="min-w-0 truncate text-[12px] leading-4 text-[var(--text-primary)]">{item.name}</span>
      <RemoveButton item={item} onRemove={onRemove} className="top-1/2 right-1.5 -translate-y-1/2" />
    </div>
  );
}

/**
 * The attached files in one row that scrolls sideways (never a stack): 36px
 * thumbnails for images, 36px chips with the name for other files, a spinner
 * while uploading and a small x to take one off.
 */
export function ImageStrip({
  images,
  onRemove,
  className,
}: {
  images: PendingImage[];
  onRemove: (key: string) => void;
  className?: string;
}) {
  if (images.length === 0) return null;
  return (
    <div
      role="list"
      aria-label="Attached files"
      className={cn(
        "flex items-center gap-1.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className
      )}
    >
      {images.map((i) => (
        <StripItem key={i.key} item={i} onRemove={onRemove} />
      ))}
    </div>
  );
}

/**
 * A quiet attach button with its own hidden file picker, several at once:
 * any file with accept "all" (the default), or only images (photos on phones).
 */
export function AttachImageButton({
  onFiles,
  disabled,
  accept = "all",
  className,
  iconClassName = "w-4 h-4",
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  accept?: AttachAccept;
  className?: string;
  iconClassName?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const images = accept === "images";
  const Icon = images ? ImagePlus : Paperclip;
  return (
    <>
      <button
        type="button"
        data-haptic
        disabled={disabled}
        aria-label={images ? "Add images" : "Attach files"}
        title={images ? "Add images (or paste or drop them)" : "Attach files (or paste or drop)"}
        // Keeps the text field focused, so its box doesn't close first.
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          haptic("light");
          inputRef.current?.click();
        }}
        className={cn(
          "shrink-0 rounded-full inline-flex items-center justify-center text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] disabled:opacity-40 cursor-pointer disabled:cursor-default touch-manipulation transition-colors",
          className
        )}
      >
        <Icon className={iconClassName} strokeWidth={1.6} />
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={images ? "image/*" : undefined}
        multiple
        hidden
        tabIndex={-1}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}
