/**
 * Mermaid diagrams, loaded only when a document has a ```mermaid block, so the
 * library stays out of the main bundle. Diagrams follow Orbit's light/dark
 * theme and re-render when it changes.
 */
type Mermaid = typeof import("mermaid").default;

let loading: Promise<Mermaid> | null = null;
function loadMermaid(): Promise<Mermaid> {
  loading ??= import("mermaid").then((m) => m.default);
  return loading;
}

export function isDarkTheme(): boolean {
  return document.documentElement.getAttribute("data-theme") === "dark";
}

/**
 * Diagram colours read from Orbit's design tokens (tokens.css) at render
 * time, so diagrams use the same neutrals as the rest of the app. Mermaid
 * needs concrete colours, not var(), hence the computed values.
 */
function themeVariables(dark: boolean) {
  const css = getComputedStyle(document.documentElement);
  const t = (name: string) => css.getPropertyValue(name).trim();
  return {
    darkMode: dark,
    background: t("--bg-surface"),
    primaryColor: t("--bg-canvas"),
    primaryBorderColor: t("--p3-normal"),
    primaryTextColor: t("--text-primary"),
    secondaryColor: t("--bg-canvas"),
    secondaryBorderColor: t("--p3-normal"),
    tertiaryColor: t("--bg-surface"),
    tertiaryBorderColor: t("--p3-normal"),
    lineColor: t("--text-secondary"),
    textColor: t("--text-primary"),
    noteBkgColor: t("--bg-canvas"),
    noteTextColor: t("--text-primary"),
    noteBorderColor: t("--palette-yellow"),
    edgeLabelBackground: t("--bg-surface"),
    fontFamily: t("--font-sans"),
    fontSize: "13px",
  };
}

let counter = 0;
// mermaid.initialize is global, so renders run one at a time.
let queue: Promise<unknown> = Promise.resolve();

/** Renders a diagram to an SVG string. Throws with mermaid's message when the source is invalid. */
export function renderMermaid(source: string): Promise<string> {
  const run = async () => {
    const mermaid = await loadMermaid();
    const dark = isDarkTheme();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables: themeVariables(dark),
      flowchart: { htmlLabels: true, curve: "basis", nodeSpacing: 30, rankSpacing: 32, padding: 10, diagramPadding: 6 },
    });
    const id = `orbit-mermaid-${++counter}`;
    try {
      const { svg } = await mermaid.render(id, source);
      return svg;
    } finally {
      // A failed render leaves its scratch element in <body>.
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

/** Calls `listener` whenever Orbit switches between light and dark. */
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;
let lastDark: boolean | null = null;

export function onThemeChange(listener: () => void): () => void {
  listeners.add(listener);
  if (!observer) {
    lastDark = isDarkTheme();
    observer = new MutationObserver(() => {
      const dark = isDarkTheme();
      if (dark === lastDark) return;
      lastDark = dark;
      listeners.forEach((l) => l());
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && observer) {
      observer.disconnect();
      observer = null;
    }
  };
}
