import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";
import { cssColor } from "../../lib/colors";

export type BadgeTone = "neutral" | "accent" | "waiting" | "urgent" | "high" | "success";

const TONE_STYLES: Record<BadgeTone, { color: string; backgroundColor: string }> = {
  neutral: {
    color: "var(--text-secondary)",
    backgroundColor: "var(--bg-hover)",
  },
  accent: {
    color: "var(--accent-primary)",
    backgroundColor: "var(--accent-soft)",
  },
  waiting: {
    color: "var(--status-waiting)",
    backgroundColor: "color-mix(in srgb, var(--status-waiting) 12%, transparent)",
  },
  urgent: {
    color: "var(--p1-urgent)",
    backgroundColor: "color-mix(in srgb, var(--p1-urgent) 10%, transparent)",
  },
  high: {
    color: "var(--p2-high)",
    backgroundColor: "color-mix(in srgb, var(--p2-high) 12%, transparent)",
  },
  success: {
    color: "var(--status-success)",
    backgroundColor: "color-mix(in srgb, var(--status-success) 12%, transparent)",
  },
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  pill?: boolean;
}

export function Badge({
  tone = "neutral",
  pill = true,
  className,
  style,
  ...props
}: BadgeProps) {
  return (
    <span
      style={{ ...TONE_STYLES[tone], ...style }}
      className={cn(
        "inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] leading-[14px] font-medium tabular-nums shrink-0",
        pill ? "rounded-full" : "rounded-[5px]",
        className
      )}
      {...props}
    />
  );
}

export function ProjectDot({ color, className }: { color: string; className?: string }) {
  return (
    <span
      className={cn("w-2 h-2 rounded-full shrink-0 inline-block", className)}
      style={{ backgroundColor: cssColor(color) }}
    />
  );
}

const MODIFIER_GLYPHS = new Set(["⌘", "⌥", "⇧", "⌃", "↵", "⌫", "⇥"]);

/** Splits "⌘K" into ["⌘", "K"]; keeps words like "Esc" together. */
function splitKeys(text: string): string[] {
  const parts: string[] = [];
  let word = "";
  for (const ch of Array.from(text)) {
    if (MODIFIER_GLYPHS.has(ch)) {
      if (word) parts.push(word);
      word = "";
      parts.push(ch);
    } else {
      word += ch;
    }
  }
  if (word) parts.push(word);
  return parts;
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  const parts = typeof children === "string" ? splitKeys(children) : null;
  return (
    <kbd className={cn("kbd-cap", className)}>
      {parts
        ? parts.map((part, i) => (
            <span key={i} className={MODIFIER_GLYPHS.has(part) ? "kbd-glyph" : undefined}>
              {part}
            </span>
          ))
        : children}
    </kbd>
  );
}
