import { useEffect } from "react";
import { PHONE_QUERY, syncThemeColor } from "../lib/themeColor";

export type ThemePreference = "dark";

/**
 * Orbit uses a fixed dark theme across all devices regardless of OS appearance.
 */
export function useTheme() {
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", "dark");
    document.documentElement.style.colorScheme = "dark";
    syncThemeColor();
  }, []);

  // The status bar colour depends on the layout too: follow rotation, split
  // view and window resizes across the phone breakpoint.
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    mq.addEventListener("change", syncThemeColor);
    return () => mq.removeEventListener("change", syncThemeColor);
  }, []);

  return {
    preference: "dark" as const,
    resolved: "dark" as const,
  };
}
