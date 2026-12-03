import type { ButtonHTMLAttributes, Ref } from "react";
import { cn } from "./cn";

export type ButtonVariant = "primary" | "subtle" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "icon" | "touch";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  ref?: Ref<HTMLButtonElement>;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--accent-primary)] text-[var(--accent-contrast)] hover:opacity-95 active:scale-[0.985] border border-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]",
  subtle:
    "bg-[var(--bg-hover)] text-[var(--text-primary)] hover:bg-[var(--border-hairline)] active:scale-[0.985] border border-[var(--border-hairline)]",
  ghost:
    "bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] active:scale-[0.985] border border-transparent",
  danger:
    "bg-transparent text-[var(--text-tertiary)] hover:text-[var(--p1-urgent)] hover:bg-[var(--bg-hover)] active:scale-[0.985] border border-transparent",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-7 px-2.5 text-[12px] rounded-[7px] gap-1.5",
  md: "h-9 px-3.5 text-[13.5px] rounded-[9px] gap-2",
  icon: "h-7 w-7 p-0 rounded-[7px] justify-center",
  /** Round 40px icon button for phone toolbars. */
  touch: "h-10 w-10 p-0 rounded-full justify-center",
};

export function Button({
  variant = "ghost",
  size = "sm",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex items-center font-medium select-none cursor-pointer transition-transform duration-100",
        "disabled:opacity-40 disabled:pointer-events-none",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)]",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className
      )}
      {...props}
    />
  );
}
