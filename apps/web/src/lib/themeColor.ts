/**
 * The browser/status bar colour. Phones show the page edge to edge, so the bar
 * takes the page's own colour (--bg-surface); wider screens take the shell's
 * (--bg-canvas). Keep in step with the copy in index.html.
 */
export function themeColor(dark: boolean): string {
  const phone = window.matchMedia("(max-width: 767px)").matches;
  if (dark) return phone ? "#1E1E1E" : "#161616";
  return phone ? "#FFFFFF" : "#F5F5F7";
}
