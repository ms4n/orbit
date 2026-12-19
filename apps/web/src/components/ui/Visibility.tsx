import type { CSSProperties } from "react";
import { Badge } from "./Badge";
import { cn } from "./cn";
import { Globe, GlobeOff } from "./Icon";

/**
 * Orbit's one visual language for public and private, used on every screen:
 * public is a green globe, private is a red globe with a bar through it.
 * Same glyphs, same 1.75 stroke and the same two palette tokens everywhere.
 */
export const VISIBILITY_STROKE = 1.75;
export const PUBLIC_COLOR = "var(--palette-green)";
export const PRIVATE_COLOR = "var(--palette-red)";

export type VisibilityIconSize = "sm" | "md" | "lg";

const SIZE: Record<VisibilityIconSize, string> = {
  sm: "var(--icon-sm)",
  md: "var(--icon-md)",
  lg: "var(--icon-lg)",
};

export function visibilityColor(isPublic: boolean): string {
  return isPublic ? PUBLIC_COLOR : PRIVATE_COLOR;
}

/** A soft tint of the visibility colour, for pills and pressed toggles. */
export function visibilityTint(isPublic: boolean, percent = 14): string {
  return `color-mix(in srgb, ${visibilityColor(isPublic)} ${percent}%, transparent)`;
}

export interface VisibilityIconProps {
  isPublic: boolean;
  size?: VisibilityIconSize;
  /** Read aloud by screen readers; omit when a visible label sits beside it. */
  label?: string;
  /** Hover tooltip. */
  title?: string;
  className?: string;
  style?: CSSProperties;
}

/** Green Globe when public, red GlobeOff when private. */
export function VisibilityIcon({ isPublic, size = "sm", label, title, className, style }: VisibilityIconProps) {
  const Glyph = isPublic ? Globe : GlobeOff;
  const px = SIZE[size];
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      title={title}
      className={cn("inline-flex items-center justify-center shrink-0", className)}
      style={{ color: visibilityColor(isPublic), ...style }}
    >
      <Glyph style={{ width: px, height: px }} strokeWidth={VISIBILITY_STROKE} />
    </span>
  );
}

/** "Public" or "Private" as a tinted pill with the matching globe. */
export function VisibilityBadge({
  isPublic,
  label,
  title,
  className,
}: {
  isPublic: boolean;
  /** Replaces the default "Public" / "Private" text. */
  label?: string;
  title?: string;
  className?: string;
}) {
  return (
    <Badge
      className={className}
      title={title}
      style={{ color: visibilityColor(isPublic), backgroundColor: visibilityTint(isPublic, 13) }}
    >
      <VisibilityIcon isPublic={isPublic} size="sm" />
      {label ?? (isPublic ? "Public" : "Private")}
    </Badge>
  );
}
