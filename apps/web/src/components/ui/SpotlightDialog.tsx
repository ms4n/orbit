import * as Dialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { cn } from "./cn";

export interface SpotlightDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  className?: string;
}

/**
 * Z4 Spotlight Modal with soft ambient blur scrim and inner top sheen.
 */
export function SpotlightDialog({
  open,
  onOpenChange,
  title,
  children,
  className,
}: SpotlightDialogProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="spotlight-scrim fixed inset-0 z-50" />
        <Dialog.Content
          aria-describedby={undefined}
          className={cn(
            "surface-z4 animate-spotlight-in fixed left-1/2 -translate-x-1/2 z-50",
            "w-[calc(100%-2rem)] max-w-[560px] overflow-hidden focus:outline-none",
            // Phones: sit near the top so the keyboard never covers it, and scroll if tall.
            "top-[calc(env(safe-area-inset-top)+20px)] md:top-[22vh]",
            // The bottom margin clears the home indicator, so the corners never meet the screen's curve.
            "max-md:max-h-[calc(100dvh-env(safe-area-inset-top)-20px-max(env(safe-area-inset-bottom),20px))] max-md:overflow-y-auto",
            className
          )}
        >
          <Dialog.Title className="sr-only">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
