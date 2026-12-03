import type { SVGProps } from "react";

/**
 * Orbit's own view-mode glyphs, drawn on one 24px grid so they read as a set:
 * the same box, 4px corner radius, round caps and stroke weight.
 * Outline only; the active one is marked by its pill, not by a fill.
 */
type GlyphProps = Omit<SVGProps<SVGSVGElement>, "children"> & { active?: boolean };

function Glyph({ active, strokeWidth = 1.6, children, ...rest }: GlyphProps & { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-active={active || undefined}
      {...rest}
    >
      {children}
    </svg>
  );
}

/**
 * Every glyph is the same 18 x 16 rounded box (x 3-21, y 4-20), divided
 * differently: rows for the list, columns for the board, a header and days
 * for the calendar. So the three always match in height and width. Outline only, like the rest of the app: dots are
 * zero-length strokes with round caps.
 */
const FRAME = { x: 3, y: 4, width: 18, height: 16, rx: 4 } as const;
const DOT = 2.4;

/** List: the frame split into three rows. */
export function ListGlyph({ active, ...props }: GlyphProps) {
  return (
    <Glyph active={active} {...props}>
      <rect {...FRAME} />
      <path d="M3 9.33H21M3 14.67H21" />
    </Glyph>
  );
}

/** Board: the frame split into three columns. */
export function BoardGlyph({ active, ...props }: GlyphProps) {
  return (
    <Glyph active={active} {...props}>
      <rect {...FRAME} />
      <path d="M9 4V20M15 4V20" />
    </Glyph>
  );
}

/** Calendar: the same frame with a header rule and a few days. */
export function CalendarGlyph({ active, ...props }: GlyphProps) {
  return (
    <Glyph active={active} {...props}>
      <rect {...FRAME} />
      <path d="M3 9H21" />
      {[
        [7.5, 13],
        [12, 13],
        [16.5, 13],
        [7.5, 16.5],
        [12, 16.5],
      ].map(([x, y]) => (
        <path key={`${x}-${y}`} d={`M${x} ${y}h.01`} strokeWidth={DOT} />
      ))}
    </Glyph>
  );
}

/** Menu: two lines, the lower one shorter, as on iOS. */
export function MenuGlyph(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M4 8.5H20M4 15.5H14" />
    </Glyph>
  );
}
