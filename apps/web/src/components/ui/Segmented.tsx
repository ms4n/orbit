import { Fragment, useId, type ReactNode } from "react";
import { motion } from "motion/react";
import { haptic } from "../../lib/haptics";
import { INDICATOR_SPRING } from "../../lib/motion";
import { cn } from "./cn";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** A quiet number after the label (how many in a board column). */
  count?: number;
}

/** Orbit's segmented control (the view switcher's look): a hairline track with a sliding raised pill. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  labelledBy,
  label,
  wrap,
  size = "default",
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: Array<SegmentedOption<T>>;
  labelledBy?: string;
  /** The group's name, when no visible label names it. */
  label?: string;
  /** Wraps each segment (e.g. in a drop target); the wrapper should be `flex-1 flex`. */
  wrap?: (value: T, segment: ReactNode) => ReactNode;
  /** compact: hugs its labels at 36px tall on phones, to sit on one line beside an h-9 chip. */
  size?: "default" | "compact";
  className?: string;
}) {
  const compact = size === "compact";
  const pillId = useId();
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-label={label}
      className={cn(
        compact
          ? "inline-flex p-[3px] rounded-full bg-[var(--bg-hover)] border border-[var(--border-hairline)]"
          : "flex w-full md:w-auto md:inline-flex p-[3px] rounded-full md:rounded-[9px] bg-[var(--bg-hover)] border border-[var(--border-hairline)]",
        className
      )}
    >
      {options.map((o) => {
        const on = o.value === value;
        const segment = (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            data-haptic
            onClick={() => {
              if (on) return;
              haptic("light");
              onChange(o.value);
            }}
            className={cn(
              compact
                ? "relative h-[26px] max-md:h-7 px-3 rounded-full text-[12.5px] max-md:text-[13.5px] font-medium whitespace-nowrap cursor-pointer touch-manipulation transition-colors duration-150"
                : "relative flex-1 md:flex-none h-[26px] md:px-4 max-md:h-10 rounded-full md:rounded-[6px] text-[12.5px] max-md:text-[15px] font-medium cursor-pointer transition-colors duration-150",
              on ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
            )}
          >
            {on && (
              <motion.span
                layoutId={pillId}
                transition={INDICATOR_SPRING}
                className={cn("mobile-tabbar-active absolute inset-0 rounded-full", !compact && "md:rounded-[6px]")}
              />
            )}
            <span className="relative">
              {o.label}
              {o.count !== undefined && <span className="ml-1.5 tabular-nums opacity-60">{o.count}</span>}
            </span>
          </button>
        );
        return wrap ? <Fragment key={o.value}>{wrap(o.value, segment)}</Fragment> : segment;
      })}
    </div>
  );
}
