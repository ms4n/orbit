import type {
  InputHTMLAttributes,
  LabelHTMLAttributes,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { cn } from "./cn";

/**
 * Fields follow the body text: 13.5px on phones, 13px on wide screens. A
 * placeholder takes its field's size (it inherits it), so the hint never
 * looks larger or smaller than what is typed.
 */
const CONTROL_BASE = [
  "w-full rounded-[7px] px-2.5 py-1.5 text-[13.5px] md:text-[13px] leading-[18px]",
  "bg-[var(--bg-surface)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)]",
  "border border-[var(--border-hairline)] hover:border-[var(--border-strong)]",
  // One blue ring, drawn inside the edge so a scrolling or folding parent never clips it.
  "focus:outline-none focus:border-[var(--focus-ring)] focus:shadow-[inset_0_0_0_1px_var(--focus-ring)]",
].join(" ");

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(CONTROL_BASE, "tabular-nums", className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        "w-full resize-none rounded-[8px] p-2.5 text-[13.5px] md:text-[13px] leading-[19px]",
        "bg-[var(--bg-hover)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)]",
        "border border-transparent focus:border-[var(--focus-ring)] focus:shadow-[inset_0_0_0_1px_var(--focus-ring)] focus:outline-none",
        className
      )}
      {...props}
    />
  );
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  // pr-7 leaves room for the chevron drawn in tokens.css.
  return <select className={cn(CONTROL_BASE, "pr-7 cursor-pointer", className)} {...props} />;
}

export function FieldLabel({
  label,
  children,
  className,
  ...props
}: LabelHTMLAttributes<HTMLLabelElement> & { label: string }) {
  return (
    <label className={cn("flex flex-col gap-1 text-[12px]", className)} {...props}>
      <span className="text-[var(--text-tertiary)] font-medium">{label}</span>
      {children}
    </label>
  );
}
