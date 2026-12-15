import { useEffect, useState } from "react";
import { themeColor } from "../lib/themeColor";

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
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", themeColor(next === "dark"));
    };

    apply();

    if (preference === "system") {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
  }, [preference]);

  const cycleTheme = () => {
    setPreference((p) => (p === "light" ? "dark" : p === "dark" ? "system" : "light"));
  };

  return { preference, resolved, setPreference, cycleTheme };
}
