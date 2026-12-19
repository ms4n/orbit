import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import {
  getBiometricCapability,
  getBiometricLockEnabled,
  promptBiometricUnlock,
} from "../lib/biometrics";
import { haptics } from "../lib/haptics";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";

export function BiometricLockOverlay({ active }: { active: boolean }) {
  const { theme, mode } = useOrbitTheme();
  const [locked, setLocked] = useState(false);
  const [label, setLabel] = useState("Face ID");
  const backgroundedRef = useRef(false);
  const promptingRef = useRef(false);

  const runPrompt = useCallback(async () => {
    if (promptingRef.current) return;
    promptingRef.current = true;
    try {
      const ok = await promptBiometricUnlock(`Unlock Orbit with ${label}`);
      if (ok) {
        haptics.success();
        setLocked(false);
      }
    } finally {
      promptingRef.current = false;
    }
  }, [label]);

  useEffect(() => {
    if (!active) {
      setLocked(false);
      return;
    }
    let mounted = true;
    Promise.all([getBiometricLockEnabled(), getBiometricCapability()])
      .then(([enabled, cap]) => {
        if (!mounted) return;
        setLabel(cap.label);
        if (enabled && cap.available) {
          setLocked(true);
          runPrompt();
        }
      })
      .catch(() => {});

    const sub = AppState.addEventListener("change", async (next) => {
      if (next === "background") {
        const enabled = await getBiometricLockEnabled();
        if (enabled) {
          backgroundedRef.current = true;
          setLocked(true);
        }
      } else if (next === "active" && backgroundedRef.current) {
        backgroundedRef.current = false;
        const enabled = await getBiometricLockEnabled();
        if (enabled) {
          setLocked(true);
          runPrompt();
        }
      }
    });

    return () => {
      mounted = false;
      sub.remove();
    };
  }, [active, runPrompt]);

  if (!locked) return null;

  return (
    <View style={styles.overlay}>
      <BlurView
        intensity={mode === "dark" ? 85 : 90}
        tint={mode === "dark" ? "dark" : "light"}
        style={StyleSheet.absoluteFill}
      />
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: mode === "dark" ? "rgba(18,18,20,0.72)" : "rgba(245,245,247,0.78)" },
        ]}
      />
      <View style={styles.content}>
        <Image source={require("../../assets/icon.png")} style={styles.logo} contentFit="contain" />
        <Text style={[styles.title, { color: theme.textPrimary }]}>Orbit is locked</Text>
        <Text style={[styles.sub, { color: theme.textSecondary }]}>
          Authenticate with {label} to view your workspace.
        </Text>
        <Pressable
          onPress={() => {
            haptics.light();
            runPrompt();
          }}
          style={[styles.btn, { backgroundColor: theme.accentPrimary }]}
        >
          <Ionicons name="lock-open-outline" size={18} color={theme.accentContrast} />
          <Text style={[styles.btnText, { color: theme.accentContrast }]}>
            Unlock with {label}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 999,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  content: {
    alignItems: "center",
    gap: 12,
    maxWidth: 300,
  },
  logo: {
    width: 68,
    height: 68,
    borderRadius: 16,
    marginBottom: 4,
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  sub: {
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
  },
  btn: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 22,
    height: 46,
    borderRadius: RADII.pill,
  },
  btnText: {
    fontSize: 15,
    fontWeight: "600",
  },
});
