import type { ReactElement, ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { BottomSheet } from "./BottomSheet";
import { Popover, PopoverContent, PopoverTrigger } from "./Popover";
import { cn } from "./cn";

/**
 * One menu, two shapes: a popover beside its trigger with a pointer, a
 * bottom sheet on phones (Orbit 2.0 team switcher and filter). The trigger
 * is rendered by the caller; `toggle` opens or closes it.
 */
export function AdaptiveMenu({
  open,
  onOpenChange,
  label,
  trigger,
  children,
  footer,
  align = "start",
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Read out for the sheet. */
  label: string;
  trigger: (toggle: () => void) => ReactElement;
  children: ReactNode;
  /** Non-scrolling footer pinned below the menu body (e.g. Reset / Done). */
  footer?: ReactNode;
  align?: "start" | "center" | "end";
  /** Popover width and padding (pointer screens only). */
  className?: string;
}) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  if (isDesktop) {
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        {/* Radix opens and closes it; the caller's toggle is a no-op here. */}
        <PopoverTrigger asChild>{trigger(() => {})}</PopoverTrigger>
        <PopoverContent
          align={align}
          className={cn(
            "w-[300px] max-w-[calc(100vw-2rem)] max-h-[min(560px,75dvh)]",
            footer ? "flex flex-col overflow-hidden p-0" : "p-1.5 overflow-y-auto overscroll-contain",
            className,
            Boolean(footer) && "!p-0"
          )}
        >
          {footer ? (
            <>
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2">{children}</div>
              <div className="shrink-0 border-t border-[var(--border-hairline)] px-2.5 py-2">{footer}</div>
            </>
          ) : (
            children
          )}
        </PopoverContent>
      </Popover>
    );
  }
  return (
    <>
      {trigger(() => onOpenChange(!open))}
      <AnimatePresence>
        {open && (
          <BottomSheet key="menu" label={label} onClose={() => onOpenChange(false)}>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 pb-2">{children}</div>
            {footer && (
              <div className="shrink-0 border-t border-[var(--border-hairline)] px-4 pt-2.5 pb-1.5">
                {footer}
              </div>
            )}
          </BottomSheet>
        )}
      </AnimatePresence>
    </>
  );
}

/** A small heading inside a menu or sheet. */
export function MenuHeading({ children }: { children: ReactNode }) {
  return <div className="px-3 md:px-2.5 pt-2.5 pb-1 orbit-section-header text-[var(--text-tertiary)]">{children}</div>;
}
