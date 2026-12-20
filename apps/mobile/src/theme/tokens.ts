/**
 * Orbit design tokens, mirrored 1:1 from apps/web/src/styles/tokens.css so the
 * native app and the mobile PWA render the same surfaces, text and accents.
 */
export type ThemeMode = "dark" | "light";
export type ThemePreference = ThemeMode | "system";

export interface OrbitTheme {
  mode: ThemeMode;
  bgCanvas: string;
  bgSurface: string;
  bgElevated: string;
  /** Opaque stand-in for bgElevated where no blur sits behind the surface. */
  bgElevatedSolid: string;
  bgDrawer: string;
  bgDock: string;
  bgHover: string;
  bgActive: string;
  bgScrim: string;
  borderHairline: string;
  borderStrong: string;
  borderHighlight: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  accentPrimary: string;
  accentSoft: string;
  accentContrast: string;
  focusRing: string;
  focusRingSoft: string;
  p1Urgent: string;
  p2High: string;
  p3Normal: string;
  p4Low: string;
  statusWaiting: string;
  statusSuccess: string;
  /** Active tab pill inside the floating dock and segmented controls. */
  tabActive: string;
  tabActiveBorder: string;
  /** Orbit voice green, used by the mic, the orb accents and voice toasts. */
  voiceGreen: string;
  voiceGreenTint: string;
  palette: {
    indigo: string;
    pink: string;
    blue: string;
    red: string;
    orange: string;
    green: string;
    teal: string;
    purple: string;
    yellow: string;
    gray: string;
  };
}

export const DARK_THEME: OrbitTheme = {
  mode: "dark",
  bgCanvas: "#161616",
  bgSurface: "#1E1E1E",
  bgElevated: "rgba(42, 42, 42, 0.82)",
  bgElevatedSolid: "#282828",
  bgDrawer: "rgba(40, 40, 40, 0.96)",
  bgDock: "rgba(42, 42, 42, 0.78)",
  bgHover: "rgba(255, 255, 255, 0.045)",
  bgActive: "rgba(255, 255, 255, 0.075)",
  bgScrim: "rgba(0, 0, 0, 0.40)",
  borderHairline: "rgba(255, 255, 255, 0.06)",
  borderStrong: "rgba(255, 255, 255, 0.11)",
  borderHighlight: "rgba(255, 255, 255, 0.08)",
  textPrimary: "#EDEDED",
  textSecondary: "#8E8E93",
  textTertiary: "#5E5E62",
  accentPrimary: "#EDEDED",
  accentSoft: "rgba(255, 255, 255, 0.08)",
  accentContrast: "#000000",
  focusRing: "#0A84FF",
  focusRingSoft: "rgba(10, 132, 255, 0.25)",
  p1Urgent: "#FF453A",
  p2High: "#FF9F0A",
  p3Normal: "#5E5E62",
  p4Low: "#3E3E42",
  statusWaiting: "#BF5AF2",
  statusSuccess: "#30D158",
  tabActive: "rgba(255, 255, 255, 0.10)",
  tabActiveBorder: "rgba(255, 255, 255, 0.06)",
  voiceGreen: "#B5E668",
  voiceGreenTint: "rgba(151, 205, 69, 0.18)",
  palette: {
    indigo: "#5E5CE6",
    pink: "#FF375F",
    blue: "#0A84FF",
    red: "#FF453A",
    orange: "#FF9F0A",
    green: "#30D158",
    teal: "#40C8E0",
    purple: "#BF5AF2",
    yellow: "#FFD60A",
    gray: "#98989D",
  },
};

export const LIGHT_THEME: OrbitTheme = {
  mode: "light",
  bgCanvas: "#F5F5F7",
  bgSurface: "#FFFFFF",
  bgElevated: "rgba(255, 255, 255, 0.82)",
  bgElevatedSolid: "#FFFFFF",
  bgDrawer: "rgba(255, 255, 255, 0.96)",
  bgDock: "rgba(255, 255, 255, 0.78)",
  bgHover: "rgba(0, 0, 0, 0.03)",
  bgActive: "rgba(0, 0, 0, 0.045)",
  bgScrim: "rgba(0, 0, 0, 0.14)",
  borderHairline: "rgba(0, 0, 0, 0.055)",
  borderStrong: "rgba(0, 0, 0, 0.09)",
  borderHighlight: "rgba(255, 255, 255, 0.85)",
  textPrimary: "#1D1D1F",
  textSecondary: "#86868B",
  textTertiary: "#AEAEB2",
  accentPrimary: "#1D1D1F",
  accentSoft: "rgba(0, 0, 0, 0.055)",
  accentContrast: "#FFFFFF",
  focusRing: "#007AFF",
  focusRingSoft: "rgba(0, 122, 255, 0.20)",
  p1Urgent: "#FF3B30",
  p2High: "#FF9500",
  p3Normal: "#C7C7CC",
  p4Low: "#D8D8DC",
  statusWaiting: "#AF52DE",
  statusSuccess: "#34C759",
  tabActive: "rgba(0, 0, 0, 0.06)",
  tabActiveBorder: "rgba(0, 0, 0, 0.04)",
  voiceGreen: "#44790C",
  voiceGreenTint: "rgba(74, 127, 14, 0.12)",
  palette: {
    indigo: "#5856D6",
    pink: "#FF2D55",
    blue: "#007AFF",
    red: "#FF3B30",
    orange: "#FF9500",
    green: "#34C759",
    teal: "#30B0C7",
    purple: "#AF52DE",
    yellow: "#FFCC00",
    gray: "#8E8E93",
  },
};

/** Web radii: checkbox 6 (phones), control 7, row 9, sheet 12, modal 16. */
export const RADII = {
  checkbox: 6,
  control: 8,
  row: 9,
  card: 14,
  sheet: 22,
  pill: 999,
} as const;

export const PROJECT_SWATCHES = [
  "#5856D6",
  "#FF2D55",
  "#007AFF",
  "#FF3B30",
  "#FF9500",
  "#34C759",
  "#30B0C7",
  "#AF52DE",
  "#FFCC00",
  "#8E8E93",
] as const;

type PaletteKey = keyof OrbitTheme["palette"];

/** Stored colours are light-mode hexes; both variants resolve to a palette slot. */
const HEX_TO_PALETTE: Record<string, PaletteKey> = {};
for (const key of Object.keys(LIGHT_THEME.palette) as PaletteKey[]) {
  HEX_TO_PALETTE[LIGHT_THEME.palette[key].toUpperCase()] = key;
  HEX_TO_PALETTE[DARK_THEME.palette[key].toUpperCase()] = key;
}

/**
 * Port of web `cssColor`: a stored project, team or category colour is shown in
 * the variant that suits the current theme. Unknown hexes pass through as is.
 */
export function themedColor(color: string | null | undefined, theme: OrbitTheme): string {
  if (!color) return theme.palette.gray;
  const key = HEX_TO_PALETTE[color.toUpperCase()] ?? (color in theme.palette ? (color as PaletteKey) : null);
  return key ? theme.palette[key] : color;
}

/** `color-mix(in srgb, <color> <pct>%, transparent)` for hex and rgb colours. */
export function tint(color: string, alpha: number): string {
  const hex = color.trim();
  if (hex.startsWith("#")) {
    const full =
      hex.length === 4
        ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
        : hex.slice(0, 7);
    const n = parseInt(full.slice(1), 16);
    if (Number.isNaN(n)) return color;
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }
  const m = hex.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1]!.split(",").map((p) => p.trim());
    return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
  }
  return color;
}

/** Task priority (1 to 4) to the checkbox and flag colour used on web. */
export function priorityColor(priority: number | string | null | undefined, theme: OrbitTheme): string {
  if (priority === 1 || priority === "urgent") return theme.p1Urgent;
  if (priority === 2 || priority === "high") return theme.p2High;
  if (priority === 3 || priority === "medium") return theme.p3Normal;
  if (priority === 4 || priority === "low") return theme.p4Low;
  return theme.textTertiary;
}

export function statusColor(status: string, theme: OrbitTheme): string {
  if (status === "done" || status === "completed") return theme.statusSuccess;
  if (status === "in_progress") return theme.accentPrimary;
  if (status === "waiting") return theme.statusWaiting;
  return theme.textTertiary;
}

/** Shared type ramp (phone sizes from tokens.css). */
export const TYPE = {
  viewTitle: { fontSize: 22, lineHeight: 28, fontWeight: "600", letterSpacing: -0.48 },
  headerTitle: { fontSize: 17, lineHeight: 22, fontWeight: "600", letterSpacing: -0.26 },
  headerCount: { fontSize: 13.5, lineHeight: 18, fontWeight: "500" },
  taskTitle: { fontSize: 15, lineHeight: 20, fontWeight: "400" },
  navItem: { fontSize: 15, lineHeight: 20, fontWeight: "500" },
  sectionHeader: { fontSize: 12.5, lineHeight: 16, fontWeight: "600", letterSpacing: 0.25 },
  meta: { fontSize: 12.5, lineHeight: 16, fontWeight: "400" },
} as const;
