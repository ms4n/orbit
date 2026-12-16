/**
 * The browser/status bar colour. Phones show the page edge to edge, so the bar
 * takes the page's own colour (--bg-surface); wider screens take the shell's
 * (--bg-canvas). Keep in step with the copy in index.html.
 */
export const PHONE_QUERY = "(max-width: 767px)";

export function themeColor(dark: boolean): string {
  const phone = window.matchMedia(PHONE_QUERY).matches;
  if (dark) return phone ? "#1E1E1E" : "#161616";
  return phone ? "#FFFFFF" : "#F5F5F7";
}

/** A colour that temporarily replaces the theme's (the voice dock's green). */
let override: string | null = null;

/** Sets the status bar colour for the current theme and screen width. */
export function syncThemeColor() {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  meta.setAttribute("content", override ?? themeColor(dark));
}

/** Shows `color` in the status bar until called again with null. */
export function overrideThemeColor(color: string | null) {
  override = color;
  syncThemeColor();
}
