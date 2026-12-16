import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePresence } from "motion/react";
import { Drawer } from "vaul";
import { haptic } from "../../lib/haptics";
import { useScrimThemeColor } from "../../lib/themeColor";
import { cn } from "./cn";

interface BottomSheetProps {
  label: string;
  onClose: () => void;
  children: ReactNode;
  /** Extra classes on the sheet's outer layer, e.g. a max width to float it centred on wide screens. */
  className?: string;
}

/** Vaul's slide-out lasts 500ms; give it a little longer before unmounting anyway. */
const EXIT_FALLBACK_MS = 650;

/**
 * iOS-style bottom sheet for phones, built on Vaul (by Emil Kowalski): drag it
 * down from anywhere to dismiss, and it hands the gesture to the content's own
 * scroll until that is back at the top. Closes on a scrim tap, Escape, or a
 * flick down.
 *
 * Rendered inside AnimatePresence like the rest of the app's panels: when the
 * parent removes it, it plays Vaul's close animation before it unmounts.
 *
 * It floats a small gap inside the app frame, and its bottom corners run
 * parallel to the screen's (see --float-* in tokens.css).
 */
export function BottomSheet({ label, onClose, children, className }: BottomSheetProps) {
  const [isPresent, safeToRemove] = usePresence();
  const [open, setOpen] = useState(false);
  const removed = useRef(false);

  // The status bar dims with the page under the scrim, and lightens as the sheet slides out.
  useScrimThemeColor(open);

  // Open on the next frame so Vaul animates in rather than appearing.
  useEffect(() => {
    const id = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const finishExit = () => {
    if (removed.current) return;
    removed.current = true;
    safeToRemove?.();
  };

  // The parent closed it: slide out, then let AnimatePresence unmount it.
  useEffect(() => {
    if (isPresent) return;
    setOpen(false);
    const id = window.setTimeout(finishExit, EXIT_FALLBACK_MS);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPresent]);

  return (
    <Drawer.Root
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        haptic("light");
        setOpen(false);
        onClose();
      }}
      onAnimationEnd={(nowOpen) => {
        if (!nowOpen && !isPresent) finishExit();
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[var(--bg-scrim)]" />
        <Drawer.Content
          aria-describedby={undefined}
          // Don't focus the title field on open: on a phone that pops the keyboard.
          onOpenAutoFocus={(e) => e.preventDefault()}
          // The outer layer is clear padding, so the sheet slides fully off screen.
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 flex flex-col px-[var(--float-edge)] pb-[var(--float-edge)] outline-none max-h-[calc(100dvh-env(safe-area-inset-top)-36px)]",
            className
          )}
        >
          <Drawer.Title className="sr-only">{label}</Drawer.Title>
          <div className="surface-z3 flex-1 min-h-0 flex flex-col overflow-hidden rounded-t-[22px] rounded-b-[var(--float-r-bottom)] pb-[max(calc(env(safe-area-inset-bottom)-var(--float-edge)-8px),8px)]">
            <div className="shrink-0 h-6 flex items-center justify-center cursor-grab active:cursor-grabbing">
              <span className="w-9 h-[5px] rounded-full bg-[var(--text-tertiary)] opacity-60" />
            </div>
            {children}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
