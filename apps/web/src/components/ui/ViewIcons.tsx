import type { SVGProps } from "react";

/**
 * Orbit's own view-mode glyphs, drawn on one 24px grid so they read as a set:
 * the same 3.5px margins, 3px corner radius, round caps and stroke weight.
 * Active glyphs fill their shapes softly instead of getting heavier strokes.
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

const SOFT_FILL = { fill: "currentColor", fillOpacity: 0.14 } as const;

/** Rows: a round bullet and a line, three times. */
export function ListGlyph({ active, ...props }: GlyphProps) {
  return (
    <Glyph active={active} {...props}>
      {[6.5, 12, 17.5].map((y) => (
        <g key={y}>
          <circle cx="5" cy={y} r="1.5" fill="currentColor" stroke="none" />
          <path d={`M9.5 ${y}H20`} />
        </g>
      ))}
    </Glyph>
  );
}

/** The frame the board and calendar share, so the two read as siblings. */
const FRAME = { x: 3, y: 4, width: 18, height: 16, rx: 4 } as const;

/** Board: the shared frame split into three columns, a card at the head of each. */
export function BoardGlyph({ active, ...props }: GlyphProps) {
  return (
    <Glyph active={active} {...props}>
      <rect {...FRAME} {...(active ? SOFT_FILL : {})} />
      <path d="M9 4V20M15 4V20" />
      {[6, 12, 18].map((cx) => (
        <rect key={cx} x={cx - 1.4} y="7" width="2.8" height="2.8" rx="0.9" fill="currentColor" stroke="none" />
      ))}
    </Glyph>
  );
}

/** Calendar: a solid header band over a grid of days. */
export function CalendarGlyph({ active, ...props }: GlyphProps) {
  return (
    <Glyph active={active} {...props}>
      <rect {...FRAME} {...(active ? SOFT_FILL : {})} />
      <path d="M3 9.5V8a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v1.5Z" fill="currentColor" />
      <path d="M7 4V2.75M17 4V2.75" />
      {[
        [7.5, 13],
        [12, 13],
        [16.5, 13],
        [7.5, 16.5],
        [12, 16.5],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.2" fill="currentColor" stroke="none" />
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
