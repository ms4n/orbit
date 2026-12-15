import type { ButtonHTMLAttributes } from "react";
import type { TaskPriority } from "@orbit/shared";
import { cn } from "./cn";

const PRIORITY_BORDER: Record<TaskPriority, string> = {
  1: "var(--p1-urgent)",
  2: "var(--p2-high)",
  3: "var(--p3-normal)",
  4: "var(--border-strong)",
};

export interface CheckboxProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked: boolean;
  priority?: TaskPriority;
  onCheckedChange?: () => void;
}

/**
 * Things-style 18px rounded-square checkbox (border-radius: 5px, 1.5px stroke)
 * tinted by priority with 180ms cubic-bezier fill + SVG checkmark draw.
 */
export function Checkbox({
  checked,
  priority = 3,
  onCheckedChange,
  onClick,
  className,
  ...props
}: CheckboxProps) {
  return (
    <button
      type="button"
      role="checkbox"
      data-haptic
      aria-checked={checked}
      onClick={(e) => {
        onClick?.(e);
        onCheckedChange?.();
      }}
      style={{
        borderColor: checked ? "var(--status-success)" : PRIORITY_BORDER[priority],
        backgroundColor: checked ? "var(--status-success)" : "transparent",
        transition:
          "background-color var(--duration-check) var(--ease-orbit), border-color var(--duration-check) var(--ease-orbit)",
      }}
      className={cn(
        "relative w-[18px] h-[18px] max-md:w-5 max-md:h-5 max-md:rounded-[6px] shrink-0 rounded-[5px] border-[1.5px] flex items-center justify-center cursor-pointer",
        // Phones: an invisible 44px hit area around the box.
        "max-md:before:absolute max-md:before:-inset-3 max-md:before:content-[''] max-md:[--haptic-inset:-12px]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]",
        className
      )}
      {...props}
    >
      {checked && (
        <svg viewBox="0 0 12 12" className="w-3 h-3 text-white" fill="none">
          <path
            d="M2.5 6.2L5 8.7L9.5 3.5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="animate-check-draw"
          />
        </svg>
      )}
    </button>
  );
}
