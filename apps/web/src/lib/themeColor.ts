import { useEffect } from "react";

/**
 * The browser/status bar colour. Phones show the page edge to edge, so the bar
 * takes the page's own colour (--bg-surface); wider screens take the shell's
 * (--bg-canvas). Keep in step with the copy in index.html.
 *
 * Two layers can change it for a while, highest first:
 * 1. an override (the voice dock's green), see overrideThemeColor;
 * 2. open scrims on phones (menu drawer, bottom sheets), see useScrimThemeColor.
 *    The bar takes the page's colour as dimmed by the scrim, so it reads as
 *    one surface with the page below it.
 * Each layer restores what is under it when it goes, whatever opened first.
 */
export const PHONE_QUERY = "(max-width: 767px)";

export function themeColor(dark: boolean): string {
  const phone = window.matchMedia(PHONE_QUERY).matches;
  if (dark) return phone ? "#1E1E1E" : "#161616";
  return phone ? "#FFFFFF" : "#F5F5F7";
}

/** --bg-scrim's black alpha in tokens.css (dark, light). Keep in step. */
const SCRIM_ALPHA = { dark: 0.4, light: 0.14 };

/** How long the bar takes to follow a scrim: about the scrim's own fade. */
const SCRIM_TWEEN_MS = 180;

/** A colour that temporarily replaces the theme's (the voice dock's green). */
let override: string | null = null;

/** How many scrims are open; stacked scrims dim the page further. */
let scrims = 0;

let tween = 0;

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(rgb: [number, number, number]): string {
  return "#" + rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** `hex` seen through `layers` scrims of black at `alpha` (#1E1E1E at 40% gives #121212). */
function dim(hex: string, alpha: number, layers: number): string {
  const rgb = parseHex(hex);
  if (!rgb || layers <= 0) return hex;
  const keep = Math.pow(1 - alpha, layers);
  return toHex([rgb[0] * keep, rgb[1] * keep, rgb[2] * keep]);
}

function targetColor(): string {
  if (override) return override;
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  const base = themeColor(dark);
  // The drawer and sheets only dim the status bar's band on phones, where the page runs under it.
  if (scrims > 0 && window.matchMedia(PHONE_QUERY).matches) {
    return dim(base, dark ? SCRIM_ALPHA.dark : SCRIM_ALPHA.light, scrims);
  }
  return base;
}

function setMeta(meta: Element, from: string, to: string, ms: number) {
  cancelAnimationFrame(tween);
  const a = parseHex(from);
  const b = parseHex(to);
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!a || !b || ms <= 0 || reduce || from.toUpperCase() === to.toUpperCase()) {
    meta.setAttribute("content", to);
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / ms);
    // Ease out, like the scrim's own fade.
    const e = 1 - Math.pow(1 - t, 3);
    meta.setAttribute("content", t < 1 ? toHex([a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e]) : to);
    if (t < 1) tween = requestAnimationFrame(step);
  };
  tween = requestAnimationFrame(step);
}

function apply(ms: number) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  setMeta(meta, meta.getAttribute("content") ?? "", targetColor(), ms);
}

/** Sets the status bar colour for the current theme, screen width and open layers. */
export function syncThemeColor() {
  apply(0);
}

/** Shows `color` in the status bar until called again with null. Wins over scrims. */
export function overrideThemeColor(color: string | null) {
  override = color;
  apply(0);
}

/**
 * While `open`, dims the status bar like the page under a --bg-scrim (phones
 * only), and gives the previous colour back when it closes or unmounts.
 */
export function useScrimThemeColor(open: boolean) {
  useEffect(() => {
    if (!open) return;
    scrims += 1;
    apply(SCRIM_TWEEN_MS);
    return () => {
      scrims = Math.max(0, scrims - 1);
      apply(SCRIM_TWEEN_MS);
    };
  }, [open]);
}
