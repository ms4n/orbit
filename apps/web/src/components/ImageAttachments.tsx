import { useCallback, useEffect, useRef, useState } from "react";
import { haptic } from "../lib/haptics";
import { clearDraft, readDraft, writeDraft, type DraftImage, type DraftStore } from "../lib/drafts";
import { cn } from "./ui";
import { ImagePlus, Loader2, X } from "./ui/Icon";

/** At most this many images go with one command or comment. */
export const MAX_IMAGES = 4;

/** One image in a composer: shown at once from the device, uploaded in the background. */
export interface PendingImage {
  key: string;
  name: string;
  /** What the thumbnail shows: a local object URL while it's this device's file, else the uploaded URL. */
  preview: string;
  local: boolean;
  uploading: boolean;
  /** Set once the upload is done. */
  image: DraftImage | null;
}

const fromDraft = (image: DraftImage): PendingImage => ({
  key: image.url,
  name: image.name,
  preview: image.url,
  local: false,
  uploading: false,
  image,
});

const isImageFile = (f: File) => f.type.startsWith("image/");

/** The images in a paste or drop: its files, or failing that its file items (some browsers fill only one). */
export function imagesFromTransfer(dt: DataTransfer | null | undefined): File[] {
  if (!dt) return [];
  const files = Array.from(dt.files ?? []).filter(isImageFile);
  if (files.length) return files;
  const out: File[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
    const f = item.getAsFile();
    if (f) out.push(f);
  }
  return out;
}

/** A drag that carries files (not text or a link). */
export const dragHasFiles = (dt: DataTransfer | null | undefined) => !!dt && Array.from(dt.types ?? []).includes("Files");

interface ImageDraftOptions {
  upload: (file: File) => Promise<DraftImage>;
  store: DraftStore;
  /** Where the draft is kept; key the component on it, so a new key starts from its own draft. */
  draftKey: string;
  max?: number;
  /** A file left out or an upload that failed, in words for the user. */
  onError?: (message: string) => void;
}

/**
 * Text plus pasted, dropped or picked images, saved on this device as they
 * change. Images upload at once; an upload that finishes after the composer
 * closed still lands in the saved draft. Nothing is cleared until `clear()`,
 * which callers run only once a send has worked.
 */
export function useImageDraft({ upload, store, draftKey, max = MAX_IMAGES, onError }: ImageDraftOptions) {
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
      const picked = files.filter(isImageFile);
      if (picked.length === 0) {
        if (files.length) onErrorRef.current?.("Only images can be attached here.");
        return;
      }
      const room = max - imagesRef.current.length;
      if (room <= 0) {
        onErrorRef.current?.(`Up to ${max} images at a time.`);
        return;
      }
      if (picked.length > room) onErrorRef.current?.(`Up to ${max} images at a time, so ${picked.length - room} left out.`);
      haptic("light");
      const added = picked.slice(0, room).map<PendingImage & { file: File }>((file) => ({
        key: crypto.randomUUID(),
        name: file.name || "image",
        preview: URL.createObjectURL(file),
        local: true,
        uploading: true,
        image: null,
        file,
      }));
      imagesRef.current = [...imagesRef.current, ...added];
      setImages((cur) => [...cur, ...added.map(({ file: _file, ...rest }) => rest)]);
      for (const item of added) {
        uploadRef
          .current(item.file)
          .then((image) => {
            if (!alive.current) {
              // Closed while uploading: keep it in the saved draft for next time.
              URL.revokeObjectURL(item.preview);
              const saved = readDraft(store, draftKey) ?? { text: "", images: [] };
              writeDraft(store, draftKey, { ...saved, images: [...saved.images, image].slice(0, max) });
              return;
            }
            setImages((cur) => cur.map((i) => (i.key === item.key ? { ...i, uploading: false, image } : i)));
          })
          .catch((err: unknown) => {
            URL.revokeObjectURL(item.preview);
            if (!alive.current) return;
            setImages((cur) => cur.filter((i) => i.key !== item.key));
            haptic("warning");
            onErrorRef.current?.(err instanceof Error && err.message ? err.message : "That image didn't upload.");
          });
      }
    },
    [draftKey, max, store]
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

/**
 * The attached images in one row that scrolls sideways (never a stack):
 * 36px thumbnails, a spinner while uploading, a small x to take one off.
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
      aria-label="Attached images"
      className={cn(
        "flex items-center gap-1.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className
      )}
    >
      {images.map((i) => (
        <div
          key={i.key}
          role="listitem"
          className="relative shrink-0 h-9 w-12 rounded-[10px] overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-hover)]"
          title={i.uploading ? `Uploading ${i.name}` : i.name}
        >
          <img src={i.preview} alt={i.name} draggable={false} className="w-full h-full object-cover" />
          {i.uploading && (
            <span className="absolute inset-0 inline-flex items-center justify-center bg-[var(--bg-surface)]/55">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--text-secondary)]" strokeWidth={2} aria-label="Uploading" />
            </span>
          )}
          <button
            type="button"
            data-haptic
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => onRemove(i.key)}
            aria-label={`Remove ${i.name}`}
            title="Remove"
            className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full inline-flex items-center justify-center bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-hairline)] cursor-pointer touch-manipulation after:absolute after:-inset-1.5 after:content-['']"
          >
            <X className="w-2.5 h-2.5" strokeWidth={2.25} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** A quiet image button with its own hidden file picker (several at once, photos on phones). */
export function AttachImageButton({
  onFiles,
  disabled,
  className,
  iconClassName = "w-4 h-4",
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  className?: string;
  iconClassName?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        data-haptic
        disabled={disabled}
        aria-label="Add images"
        title="Add images (or paste or drop them)"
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
        <ImagePlus className={iconClassName} strokeWidth={1.6} />
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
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
