/**
 * Orbit identification palette — Apple system colors.
 *
 * Projects persist `color` as a hex string (the light variant below). The UI
 * maps a stored hex back to its palette entry and paints it through the
 * matching CSS variable (`--palette-<key>` in styles/tokens.css), so the same
 * project gets the brighter dark-mode variant automatically. Unknown hexes
 * (custom or legacy colors) render as-is.
 */
export type PaletteKey =
  | "indigo"
  | "pink"
  | "blue"
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "teal"
  | "purple"
  | "gray";

export interface PaletteColor {
  key: PaletteKey;
  label: string;
  /** Stored value and light-theme color. */
  light: string;
  dark: string;
}

/** Order here is the order new projects are auto-assigned (gray excluded). */
export const PALETTE: PaletteColor[] = [
  { key: "indigo", label: "Indigo", light: "#5856D6", dark: "#5E5CE6" },
  { key: "pink", label: "Pink", light: "#FF2D55", dark: "#FF375F" },
  { key: "blue", label: "Blue", light: "#007AFF", dark: "#0A84FF" },
  { key: "red", label: "Red", light: "#FF3B30", dark: "#FF453A" },
  { key: "orange", label: "Orange", light: "#FF9500", dark: "#FF9F0A" },
  { key: "green", label: "Green", light: "#34C759", dark: "#30D158" },
  { key: "teal", label: "Teal", light: "#30B0C7", dark: "#40C8E0" },
  { key: "purple", label: "Purple", light: "#AF52DE", dark: "#BF5AF2" },
  { key: "yellow", label: "Yellow", light: "#FFCC00", dark: "#FFD60A" },
  { key: "gray", label: "Gray", light: "#8E8E93", dark: "#98989D" },
];

export const DEFAULT_PROJECT_COLOR = "#8E8E93";

const BY_HEX = new Map<string, PaletteColor>();
for (const c of PALETTE) {
  BY_HEX.set(c.light.toLowerCase(), c);
  BY_HEX.set(c.dark.toLowerCase(), c);
}

export function paletteFor(hex: string | null | undefined): PaletteColor | undefined {
  return hex ? BY_HEX.get(hex.toLowerCase()) : undefined;
}

/** CSS color for a stored hex: the theme-aware palette variable when it matches. */
export function cssColor(hex: string | null | undefined): string {
  if (!hex) return "var(--palette-gray)";
  const p = paletteFor(hex);
  return p ? `var(--palette-${p.key})` : hex;
}

export function paletteVar(key: PaletteKey): string {
  return `var(--palette-${key})`;
}

/** First palette color (excluding gray) not used by any project yet; cycles when all are taken. */
export function nextProjectColor(usedHexes: string[]): string {
  const used = new Set(usedHexes.map((h) => paletteFor(h)?.key).filter(Boolean));
  const choices = PALETTE.filter((c) => c.key !== "gray");
  const free = choices.find((c) => !used.has(c.key));
  return (free ?? choices[usedHexes.length % choices.length]!).light;
}
