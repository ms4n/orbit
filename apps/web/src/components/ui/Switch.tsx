import { cn } from "./cn";

/** A quiet on/off switch for a menu row (the row itself is the button). */
export function Switch({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative shrink-0 w-[34px] h-5 rounded-full transition-colors duration-150",
        on ? "bg-[var(--focus-ring)]" : "bg-[var(--border-strong)]"
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-transform duration-150",
          on && "translate-x-[14px]"
        )}
      />
    </span>
  );
}
