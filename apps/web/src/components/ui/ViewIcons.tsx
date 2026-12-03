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
          <circle cx="5.25" cy={y} r="1.35" fill="currentColor" stroke="none" />
          <path d={`M9.5 ${y}H20`} />
        </g>
      ))}
    </Glyph>
  );
}

/** Board: three columns hanging from the same top edge, different depths. */
export function BoardGlyph({ active, ...props }: GlyphProps) {
  const cols = [
    { x: 3.5, h: 16 },
    { x: 9.75, h: 10.5 },
    { x: 16, h: 13.5 },
  ];
  return (
    <Glyph active={active} {...props}>
      {cols.map((c) => (
        <rect key={c.x} x={c.x} y="4" width="4.5" height={c.h} rx="1.6" {...(active ? SOFT_FILL : {})} />
      ))}
    </Glyph>
  );
}

/** Calendar: a page with binder rings, a header rule and a few days marked. */
export function CalendarGlyph({ active, ...props }: GlyphProps) {
  return (
    <Glyph active={active} {...props}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="3" {...(active ? SOFT_FILL : {})} />
      <path d="M3.5 9.75H20.5M8 3.25V6.5M16 3.25V6.5" />
      {[
        [8, 13.5],
        [12, 13.5],
        [16, 13.5],
        [8, 17],
        [12, 17],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.05" fill="currentColor" stroke="none" />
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
