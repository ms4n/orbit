import { useEffect } from "react";

/**
 * The browser/status bar colour. Phones show the page edge to edge, so the bar
 * takes the page's own colour (--bg-surface); wider screens take the shell's
 * (--bg-canvas). Keep in step with the copy in index.html.
 *
 * Three layers can change it for a while, highest first:
 * 1. an override (the voice dock's green), see overrideThemeColor;
 * 2. a top-reaching overlay surface on phones (the slide-in menu drawer, whose
 *    surface covers 84% of the top edge), see useSurfaceThemeColor;
 * 3. open scrims on phones (bottom sheets, spotlight sheets), see useScrimThemeColor.
 *    The bar takes the page's colour as dimmed by the scrim, so it reads as
 *    one surface with the page below it.
 * Each layer restores what is under it when it goes, whatever opened first.
 *
 * iOS Safari / iOS 26 standalone WebApp reliability:
 * - Mutating `content` on an existing <meta name="theme-color"> node (especially
 *   rapidly inside requestAnimationFrame) is frequently ignored by iOS WebKit,
 *   leaving the status bar stuck on the boot-time colour across theme switches
 *   and scrims. Replacing the <meta> element once with the target colour reliably
 *   triggers WebKit's themeColor update.
 * - Syncing <meta name="color-scheme"> and documentElement.style.colorScheme to
 *   the bar's luminance ensures iOS flips status bar text/icons (dark icons on
 *   light bar, white icons on dark bar) even when the app's theme differs from
 *   the phone's system appearance.
 * - iOS 26's PageColorSampler / FixedContainerEdges also samples html/body
 *   background-color and any opaque full-width fixed element touching top: 0.
 *   On phones we always keep html, body, and an invisible 1px top-edge sentinel
 *   synced to the exact opaque target colour, and clean them up past 767px.
 */
export const PHONE_QUERY = "(max-width: 767px)";

export function themeColor(dark: boolean): string {
  const phone = window.matchMedia(PHONE_QUERY).matches;
  if (dark) return phone ? "#1E1E1E" : "#161616";
  return phone ? "#FFFFFF" : "#F5F5F7";
}

/** --bg-scrim's black alpha in tokens.css (dark, light). Keep in step. */
const SCRIM_ALPHA = { dark: 0.4, light: 0.14 };

/** A colour that temporarily replaces the theme's (the voice dock's green). */
let override: string | null = null;

/** Stack of top-edge surface overrides (e.g. mobile drawer) on phones. */
interface SurfaceEntry {
  id: number;
  dark: string;
  light: string;
}
let nextSurfaceId = 1;
const surfaces: SurfaceEntry[] = [];

/** How many scrims are open; stacked scrims dim the page further. */
let scrims = 0;

/** Last applied colour and scheme, so repeated calls with no change are no-ops. */
let lastAppliedColor: string | null = null;
let lastAppliedScheme: "dark" | "light" | null = null;

const PROBE_ID = "orbit-statusbar-probe";

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(rgb: [number, number, number]): string {
  return "#" + rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Perceived luminance check (WCAG-ish): true when white status-bar icons read better. */
function isDarkColor(hex: string, fallbackDark: boolean): boolean {
  const rgb = parseHex(hex);
  if (!rgb) return fallbackDark;
  const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  return lum < 0.55;
}

/** `hex` seen through `layers` scrims of black at `alpha` (#1E1E1E at 40% gives #121212). */
function dim(hex: string, alpha: number, layers: number): string {
  const rgb = parseHex(hex);
  if (!rgb || layers <= 0) return hex;
  const keep = Math.pow(1 - alpha, layers);
  return toHex([rgb[0] * keep, rgb[1] * keep, rgb[2] * keep]);
}

function isPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches;
}

function targetColor(): { color: string; scheme: "dark" | "light" } {
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  let color: string;
  if (override) {
    color = override;
  } else if (surfaces.length > 0 && isPhone()) {
    const top = surfaces[surfaces.length - 1]!;
    color = dark ? top.dark : top.light;
  } else {
    const base = themeColor(dark);
    // Bottom sheets only dim the status bar's band on phones, where the page runs under it.
    if (scrims > 0 && isPhone()) {
      color = dim(base, dark ? SCRIM_ALPHA.dark : SCRIM_ALPHA.light, scrims);
    } else {
      color = base;
    }
  }
  const normalized = color.trim().toUpperCase();
  const scheme = isDarkColor(normalized, dark) ? "dark" : "light";
  return { color: normalized, scheme };
}

/**
 * Replaces the `<meta name="theme-color">` node cleanly instead of mutating its
 * `content` attribute in place, which iOS standalone WebClips often ignore.
 */
function replaceMeta(name: string, content: string) {
  const head = document.head;
  if (!head) return;
  const existing = head.querySelectorAll(`meta[name="${name}"]`);
  const fresh = document.createElement("meta");
  fresh.name = name;
  fresh.content = content;
  if (existing.length > 0) {
    const first = existing[0]!;
    for (let i = 1; i < existing.length; i++) existing[i]!.remove();
    head.replaceChild(fresh, first);
  } else {
    head.appendChild(fresh);
  }
}

/**
 * Keeps html, body, and a 1px fixed top-edge sentinel in sync on phones so
 * iOS 26's PageColorSampler / FixedContainerEdges always samples the exact
 * opaque bar colour. On desktop, removes all inline overrides cleanly.
 */
function syncPhoneSurface(color: string | null) {
  for (const el of [document.documentElement, document.body]) {
    if (!el) continue;
    if (color) el.style.backgroundColor = color;
    else el.style.removeProperty("background-color");
  }
  const existing = document.getElementById(PROBE_ID);
  if (!color) {
    existing?.remove();
    return;
  }
  let probe = existing;
  if (!probe && document.body) {
    probe = document.createElement("div");
    probe.id = PROBE_ID;
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText =
      "position:fixed;top:0;left:0;right:0;height:1px;pointer-events:none;z-index:60;";
    document.body.appendChild(probe);
  }
  if (probe) {
    probe.style.backgroundColor = color;
  }
}

function apply() {
  if (typeof document === "undefined") return;
  const phone = isPhone();
  const { color, scheme } = targetColor();

  syncPhoneSurface(phone ? color : null);

  if (lastAppliedScheme !== scheme) {
    lastAppliedScheme = scheme;
    document.documentElement.style.colorScheme = scheme;
    replaceMeta("color-scheme", scheme);
  }

  if (lastAppliedColor !== color) {
    lastAppliedColor = color;
    replaceMeta("theme-color", color);
  }
}

/** Sets the status bar colour for the current theme, screen width and open layers. */
export function syncThemeColor() {
  apply();
}

/** Shows `color` in the status bar until called again with null. Wins over drawers and scrims. */
export function overrideThemeColor(color: string | null) {
  override = color;
  apply();
}

/**
 * While `open`, matches the status bar to a top-edge overlay surface (e.g. the
 * slide-in mobile drawer) on phones, and restores whatever was beneath it on close.
 */
export function useSurfaceThemeColor(open: boolean, colors: { dark: string; light: string }) {
  useEffect(() => {
    if (!open) return;
    const id = nextSurfaceId++;
    surfaces.push({ id, dark: colors.dark, light: colors.light });
    apply();
    return () => {
      const idx = surfaces.findIndex((s) => s.id === id);
      if (idx >= 0) surfaces.splice(idx, 1);
      apply();
    };
  }, [open, colors.dark, colors.light]);
}

/**
 * While `open`, dims the status bar like the page under a --bg-scrim (phones
 * only), and gives the previous colour back when it closes or unmounts.
 */
export function useScrimThemeColor(open: boolean) {
  useEffect(() => {
    if (!open) return;
    scrims += 1;
    apply();
    return () => {
      scrims = Math.max(0, scrims - 1);
      apply();
    };
  }, [open]);
}
