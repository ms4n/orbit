import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SystemUI from "expo-system-ui";
import { DARK_THEME, LIGHT_THEME, type OrbitTheme, type ThemeMode } from "./tokens";

const THEME_STORAGE_KEY = "orbit.mobile.theme";

interface ThemeContextValue {
  theme: OrbitTheme;
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: DARK_THEME,
  mode: "dark",
  setMode: () => {},
  toggleMode: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Orbit 2.0 defaults to dark mode across all devices.
  const [mode, setModeState] = useState<ThemeMode>("dark");

  useEffect(() => {
    AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then((saved) => {
        if (saved === "light" || saved === "dark") setModeState(saved);
      })
      .catch(() => {});
  }, []);

  const theme = mode === "light" ? LIGHT_THEME : DARK_THEME;

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(theme.bgCanvas).catch(() => {});
  }, [theme.bgCanvas]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      mode,
      setMode: (next) => {
        setModeState(next);
        AsyncStorage.setItem(THEME_STORAGE_KEY, next).catch(() => {});
      },
      toggleMode: () => {
        setModeState((prev) => {
          const next: ThemeMode = prev === "dark" ? "light" : "dark";
          AsyncStorage.setItem(THEME_STORAGE_KEY, next).catch(() => {});
          return next;
        });
      },
    }),
    [mode, theme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useOrbitTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
