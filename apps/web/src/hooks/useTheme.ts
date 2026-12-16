import { useEffect, useState } from "react";
import { PHONE_QUERY, syncThemeColor } from "../lib/themeColor";

export type ThemePreference = "light" | "dark" | "system";

const STORAGE_KEY = "orbit_theme";

function resolveTheme(pref: ThemePreference): "light" | "dark" {
  if (pref === "light" || pref === "dark") return pref;
  if (typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "light" || saved === "dark" || saved === "system") return saved;
    } catch {}
    return "system";
  });

  const [resolved, setResolved] = useState<"light" | "dark">(() => resolveTheme(preference));

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, preference);
    } catch {}

    const apply = () => {
      const next = resolveTheme(preference);
      setResolved(next);
      document.documentElement.setAttribute("data-theme", next);
      syncThemeColor();
    };

    apply();

    if (preference === "system") {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
  }, [preference]);

  // The status bar colour depends on the layout too: follow rotation, split
  // view and window resizes across the phone breakpoint.
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    mq.addEventListener("change", syncThemeColor);
    return () => mq.removeEventListener("change", syncThemeColor);
  }, []);

  const cycleTheme = () => {
    setPreference((p) => (p === "light" ? "dark" : p === "dark" ? "system" : "light"));
  };

  return { preference, resolved, setPreference, cycleTheme };
}
