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
 *
 * iOS 26 Safari ignores <meta name="theme-color"> and samples the html/body
 * background for the status bar instead. So on phones, while a layer is up,
 * html and body also carry the bar colour inline. #root and the sheet still
 * paint --bg-surface over them, so the page itself never changes colour. The
 * inline colour follows the bar back down and is then removed, so tokens.css
 * takes over again with nothing stale left (on close, theme switch, or when
 * the screen grows past the phone breakpoint).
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

/** Whether html and body currently carry an inline bar colour (iOS 26, see above). */
let tinted = false;

/** Copies `color` onto html and body, or removes it with null so tokens.css applies again. */
function setPageTint(color: string | null) {
  for (const el of [document.documentElement, document.body]) {
    if (!el) continue;
    if (color) el.style.backgroundColor = color;
    else el.style.removeProperty("background-color");
  }
  tinted = color !== null;
}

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

/** True while a layer (scrim or override) is up on a phone, where html/body must carry the bar colour. */
function pageTintWanted(): boolean {
  return (override !== null || scrims > 0) && window.matchMedia(PHONE_QUERY).matches;
}

/**
 * Moves the bar from `from` to `to` over `ms`. When `tint` is set, html and body
 * follow every step; when it is not but they are still tinted (a layer just
 * closed), they follow down to `to` and the inline colour is then removed.
 */
function setBar(meta: Element, from: string, to: string, ms: number, tint: boolean) {
  cancelAnimationFrame(tween);
  const follow = tint || tinted;
  const write = (color: string) => {
    meta.setAttribute("content", color);
    if (follow) setPageTint(color);
  };
  const finish = () => {
    write(to);
    if (!tint) setPageTint(null);
  };
  const a = parseHex(from);
  const b = parseHex(to);
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!a || !b || ms <= 0 || reduce || from.toUpperCase() === to.toUpperCase()) {
    finish();
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / ms);
    if (t >= 1) {
      finish();
      return;
    }
    // Ease out, like the scrim's own fade.
    const e = 1 - Math.pow(1 - t, 3);
    write(toHex([a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e]));
    tween = requestAnimationFrame(step);
  };
  tween = requestAnimationFrame(step);
}

function apply(ms: number) {
  const tint = pageTintWanted();
  // Past the phone breakpoint the page tint goes at once: desktop shows html/body around the sheet.
  if (!tint && tinted && !window.matchMedia(PHONE_QUERY).matches) setPageTint(null);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    setPageTint(tint ? targetColor() : null);
    return;
  }
  setBar(meta, meta.getAttribute("content") ?? "", targetColor(), ms, tint);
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
