import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AnimatePresence, motion } from "motion/react";
import { PANEL_FADE, SHEET_SPRING } from "../lib/motion";

/**
 * A wide sheet that slides over the board from the right, so a long report
 * reads at full size. Escape, the close button or a click on the board
 * behind closes it, unless it is pinned.
 */
export function ReportSheet({
  open,
  label,
  pinned,
  onClose,
  children,
  dockHostRef,
}: {
  open: boolean;
  label: string;
  /** Pinned: only the close button closes it, so a stray click or Escape can't. */
  pinned: boolean;
  onClose: () => void;
  children: ReactNode;
  /** A layer over the sheet that the voice dock renders into while the sheet is open. */
  dockHostRef?: (el: HTMLDivElement | null) => void;
}) {
  // Escape or a click in the voice dock (rendered inside) belongs to the dock, not the sheet.
  const inDock = (target: EventTarget | null) => target instanceof Element && !!target.closest("[data-voice-dock]");
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <AnimatePresence>
        {open && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div
                className="spotlight-scrim fixed inset-0 z-50"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={PANEL_FADE}
              />
            </Dialog.Overlay>
            <Dialog.Content
              asChild
              forceMount
              aria-describedby={undefined}
              onEscapeKeyDown={(e) => (pinned || inDock(e.target)) && e.preventDefault()}
              onInteractOutside={(e) => pinned && e.preventDefault()}
            >
              <motion.div
                className="fixed z-50 right-2 top-[calc(var(--titlebar-h)+8px)] bottom-2 w-[min(900px,calc(100vw-1rem))] flex focus:outline-none"
                initial={{ x: 48, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: 48, opacity: 0 }}
                transition={{ ...SHEET_SPRING, opacity: PANEL_FADE }}
              >
                <Dialog.Title className="sr-only">{label}</Dialog.Title>
                {children}
                {dockHostRef && <div ref={dockHostRef} className="absolute inset-0 z-30 pointer-events-none" />}
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}
