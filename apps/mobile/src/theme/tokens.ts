export type ThemeMode = "dark" | "light";

export interface OrbitTheme {
  mode: ThemeMode;
  bgCanvas: string;
  bgSurface: string;
  bgElevated: string;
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
  bgElevated: "rgba(38, 38, 40, 0.94)",
  bgDock: "rgba(30, 30, 32, 0.92)",
  bgHover: "rgba(255, 255, 255, 0.05)",
  bgActive: "rgba(255, 255, 255, 0.09)",
  bgScrim: "rgba(0, 0, 0, 0.56)",
  borderHairline: "rgba(255, 255, 255, 0.07)",
  borderStrong: "rgba(255, 255, 255, 0.13)",
  borderHighlight: "rgba(255, 255, 255, 0.10)",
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
  bgElevated: "rgba(255, 255, 255, 0.94)",
  bgDock: "rgba(255, 255, 255, 0.92)",
  bgHover: "rgba(0, 0, 0, 0.035)",
  bgActive: "rgba(0, 0, 0, 0.06)",
  bgScrim: "rgba(0, 0, 0, 0.24)",
  borderHairline: "rgba(0, 0, 0, 0.065)",
  borderStrong: "rgba(0, 0, 0, 0.11)",
  borderHighlight: "rgba(255, 255, 255, 0.85)",
  textPrimary: "#1D1D1F",
  textSecondary: "#6E6E73",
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

export const RADII = {
  checkbox: 6,
  control: 9,
  row: 12,
  card: 14,
  sheet: 20,
  pill: 999,
} as const;

export const PROJECT_SWATCHES = [
  "#0A84FF",
  "#30D158",
  "#FF9F0A",
  "#FF453A",
  "#BF5AF2",
  "#5E5CE6",
  "#FF375F",
  "#40C8E0",
  "#FFD60A",
  "#98989D",
] as const;

export function priorityColor(priority: number | string | null | undefined, theme: OrbitTheme): string {
  if (priority === 1 || priority === "urgent") return theme.p1Urgent;
  if (priority === 2 || priority === "high") return theme.p2High;
  if (priority === 3 || priority === "medium") return theme.palette.blue;
  if (priority === 4 || priority === "low") return theme.textTertiary;
  return theme.textTertiary;
}

export function statusColor(status: string, theme: OrbitTheme): string {
  if (status === "done" || status === "completed") return theme.statusSuccess;
  if (status === "in_progress") return theme.palette.orange;
  if (status === "waiting") return theme.statusWaiting;
  return theme.palette.blue;
}
