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
 * Every glyph fills the same 18 x 16 box (x 3-21, y 4-20) so they sit as
 * equals side by side. Outline only, like the rest of the app: dots are
 * zero-length strokes with round caps.
 */
const FRAME = { x: 3, y: 4, width: 18, height: 16, rx: 4 } as const;
const DOT = 2.4;

/** Rows: a dot and a line, three times, spanning the full box. */
export function ListGlyph({ active, ...props }: GlyphProps) {
  return (
    <Glyph active={active} {...props}>
      {[5, 12, 19].map((y) => (
        <g key={y}>
          <path d={`M4.2 ${y}h.01`} strokeWidth={DOT} />
          <path d={`M8.5 ${y}H20.2`} />
        </g>
      ))}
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
