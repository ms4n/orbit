import * as Dialog from "@radix-ui/react-dialog";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Drawer } from "vaul";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { haptic } from "../../lib/haptics";
import { useScrimThemeColor } from "../../lib/themeColor";
import { cn } from "./cn";

export interface SpotlightDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  /**
   * Padding and spacing for the content. On wide screens it styles the
   * floating panel; on phones the sheet's body, so a max width here only
   * narrows the panel on wide screens.
   */
  className?: string;
  /** Extra classes on the phone sheet's outer layer, e.g. a fixed height so it never jumps between views. */
  sheetClassName?: string;
}

/** Vaul's slide-out lasts 500ms; tell the parent a little after in case its animation event never comes. */
const EXIT_FALLBACK_MS = 560;

/** Closes the nearest SpotlightDialog the way a scrim tap does (on phones, the sheet slides out first). */
const CloseContext = createContext<() => void>(() => {});

/** Render prop for a button inside a SpotlightDialog that closes it, e.g. Done. */
export function SpotlightClose({ children }: { children: (close: () => void) => ReactNode }) {
  const close = useContext(CloseContext);
  return <>{children(close)}</>;
}

/**
 * Z4 Spotlight Modal with soft ambient blur scrim and inner top sheen.
 *
 * Phones (< 768px) get an iOS bottom sheet instead (Vaul, like BottomSheet):
 * a grabber, drag down to dismiss, a body that scrolls on its own and clears
 * the home indicator. The body is a flex column, so a caller can pin a header
 * or footer: give the part that should scroll `max-md:min-h-0
 * max-md:overflow-y-auto` and leave the rest at its natural height.
 */
export function SpotlightDialog({
  open,
  onOpenChange,
  title,
  children,
  className,
  sheetClassName,
}: SpotlightDialogProps) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  /**
   * Phones: whether the sheet shows. A dismissal hides it first and tells the
   * parent once Vaul's slide-out ends, since callers unmount it on close.
   */
  const [sheetOpen, setSheetOpen] = useState(open);
  const closing = useRef(false);

  useEffect(() => {
    setSheetOpen(open);
    if (open) closing.current = false;
  }, [open]);

  // The status bar dims with the page under the sheet's scrim.
  useScrimThemeColor(sheetOpen && !isDesktop);

  const finishClose = () => {
    if (!closing.current) return;
    closing.current = false;
    onOpenChange(false);
  };

  const dismissSheet = () => {
    if (closing.current) return;
    closing.current = true;
    haptic("light");
    setSheetOpen(false);
    window.setTimeout(finishClose, EXIT_FALLBACK_MS);
  };

  if (isDesktop) {
    return (
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <Dialog.Overlay className="spotlight-scrim fixed inset-0 z-50" />
          <Dialog.Content
            aria-describedby={undefined}
            className={cn(
              "surface-z4 animate-spotlight-in fixed left-1/2 top-[22vh] -translate-x-1/2 z-50",
              "w-[calc(100%-2rem)] max-w-[560px] overflow-hidden focus:outline-none",
              className
            )}
          >
            <Dialog.Title className="sr-only">{title}</Dialog.Title>
            <CloseContext.Provider value={() => onOpenChange(false)}>{children}</CloseContext.Provider>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  return (
    <Drawer.Root
      open={sheetOpen}
      onOpenChange={(next) => {
        if (!next) dismissSheet();
      }}
      onAnimationEnd={(nowOpen) => {
        if (!nowOpen) finishClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-[var(--bg-scrim)]" />
        <Drawer.Content
          aria-describedby={undefined}
          // The outer layer is clear padding, so the sheet slides fully off screen
          // and floats a small gap inside the app frame (see --float-* in tokens.css).
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 flex flex-col outline-none",
            "px-[var(--float-edge)] pb-[var(--float-edge)]",
            "max-h-[min(90dvh,calc(100dvh-env(safe-area-inset-top)-12px))]",
            sheetClassName
          )}
        >
          <Drawer.Title className="sr-only">{title}</Drawer.Title>
          {/* The bottom padding clears the home indicator; the floating gap already covers part of it. */}
          <div className="surface-z3 flex-1 min-h-0 flex flex-col overflow-hidden rounded-t-[22px] rounded-b-[var(--float-r-bottom)] pb-[max(calc(env(safe-area-inset-bottom)-var(--float-edge)-8px),8px)]">
            <div aria-hidden className="shrink-0 h-6 flex items-center justify-center cursor-grab active:cursor-grabbing">
              <span className="w-9 h-[5px] rounded-full bg-[var(--text-tertiary)] opacity-60" />
            </div>
            <div className={cn("flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain", className)}>
              <CloseContext.Provider value={dismissSheet}>{children}</CloseContext.Provider>
            </div>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
