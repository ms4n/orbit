import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useColorScheme } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SystemUI from "expo-system-ui";
import {
  DARK_THEME,
  LIGHT_THEME,
  type OrbitTheme,
  type ThemeMode,
  type ThemePreference,
} from "./tokens";

const THEME_STORAGE_KEY = "orbit.mobile.theme";

interface ThemeContextValue {
  theme: OrbitTheme;
  /** Resolved mode actually on screen. */
  mode: ThemeMode;
  /** What the user picked in Settings: dark, light, or follow the device. */
  preference: ThemePreference;
  setPreference: (next: ThemePreference) => void;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: DARK_THEME,
  mode: "dark",
  preference: "dark",
  setPreference: () => {},
  setMode: () => {},
  toggleMode: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Orbit defaults to dark on every device, same as the web app. Light and
  // "match device" stay available in Settings.
  const [preference, setPreferenceState] = useState<ThemePreference>("dark");
  const system = useColorScheme();

  useEffect(() => {
    AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then((saved) => {
        if (saved === "light" || saved === "dark" || saved === "system") {
          setPreferenceState(saved);
        }
      })
      .catch(() => {});
  }, []);

  const mode: ThemeMode =
    preference === "system" ? (system === "light" ? "light" : "dark") : preference;
  const theme = mode === "light" ? LIGHT_THEME : DARK_THEME;

  useEffect(() => {
    // Phones paint the page on the surface colour, like the PWA.
    SystemUI.setBackgroundColorAsync(theme.bgSurface).catch(() => {});
  }, [theme.bgSurface]);

  const value = useMemo<ThemeContextValue>(() => {
    const setPreference = (next: ThemePreference) => {
      setPreferenceState(next);
      AsyncStorage.setItem(THEME_STORAGE_KEY, next).catch(() => {});
    };
    return {
      theme,
      mode,
      preference,
      setPreference,
      setMode: setPreference,
      toggleMode: () => setPreference(mode === "dark" ? "light" : "dark"),
    };
  }, [mode, preference, theme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useOrbitTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
