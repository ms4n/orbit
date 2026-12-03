import { useEffect, type ReactNode } from "react";
import { motion, useDragControls } from "motion/react";
import { PANEL_FADE, SHEET_SPRING } from "../../lib/motion";

interface BottomSheetProps {
  label: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * iOS-style bottom sheet for phones: springs up over a scrim, and closes on a
 * scrim tap, Escape, or a downward drag of the grabber. Only the grabber drags,
 * so the sheet's own content stays free to scroll. Render it inside
 * AnimatePresence to get the exit animation.
 */
export function BottomSheet({ label, onClose, children }: BottomSheetProps) {
  const dragControls = useDragControls();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <motion.div
        aria-hidden="true"
        className="fixed inset-0 z-50 bg-[var(--bg-scrim)]"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={PANEL_FADE}
        onClick={onClose}
      />
      <motion.div
        role="dialog"
        aria-label={label}
        className="surface-z3 fixed inset-x-0 bottom-0 z-50 flex flex-col overflow-hidden rounded-t-[22px] max-h-[calc(100dvh-env(safe-area-inset-top)-36px)] pb-[max(env(safe-area-inset-bottom),6px)]"
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={SHEET_SPRING}
        drag="y"
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 1 }}
        onDragEnd={(_, info) => {
          if (info.offset.y > 110 || info.velocity.y > 650) onClose();
        }}
      >
        <div
          onPointerDown={(e) => dragControls.start(e)}
          className="shrink-0 h-6 flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
        >
          <span className="w-9 h-[5px] rounded-full bg-[var(--text-tertiary)] opacity-60" />
        </div>
        {children}
      </motion.div>
    </>
  );
}
