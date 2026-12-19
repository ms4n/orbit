import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Modal, Pressable, StyleSheet, Text, View } from "react-native";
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

/**
 * Rendered inside a top-level Modal so it ALWAYS sits above every sheet
 * (VoiceDock, Drawer, Search, QuickCapture, Share) and blurs on `inactive`
 * to protect the iOS App Switcher preview.
 */
export function BiometricLockOverlay({ active }: { active: boolean }) {
  const { theme, mode } = useOrbitTheme();
  const [locked, setLocked] = useState(false);
  const [privacyBlur, setPrivacyBlur] = useState(false);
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
        setPrivacyBlur(false);
      }
    } finally {
      promptingRef.current = false;
    }
  }, [label]);

  useEffect(() => {
    if (!active) {
      setLocked(false);
      setPrivacyBlur(false);
      return;
    }
    let mounted = true;
    Promise.all([getBiometricLockEnabled(), getBiometricCapability()])
      .then(([enabled, cap]) => {
        if (!mounted) return;
        setLabel(cap.label);
        if (enabled && cap.available) {
          setLocked(true);
          void runPrompt();
        }
      })
      .catch(() => {});

    const sub = AppState.addEventListener("change", async (next) => {
      const enabled = await getBiometricLockEnabled();
      if (!enabled) return;

      if (next === "inactive") {
        // Blur immediately for the iOS App Switcher snapshot.
        setPrivacyBlur(true);
      } else if (next === "background") {
        backgroundedRef.current = true;
        setLocked(true);
        setPrivacyBlur(true);
      } else if (next === "active") {
        if (backgroundedRef.current) {
          backgroundedRef.current = false;
          setLocked(true);
          void runPrompt();
        } else if (!locked) {
          setPrivacyBlur(false);
        }
      }
    });

    return () => {
      mounted = false;
      sub.remove();
    };
  }, [active, locked, runPrompt]);

  const visible = locked || privacyBlur;
  if (!visible) return null;

  return (
    <Modal
      visible
      transparent
      presentationStyle="overFullScreen"
      animationType="none"
      statusBarTranslucent
      onRequestClose={() => {}}
    >
      <View style={styles.overlay}>
        <BlurView
          intensity={mode === "dark" ? 88 : 92}
          tint={mode === "dark" ? "dark" : "light"}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor:
                mode === "dark" ? "rgba(18,18,20,0.74)" : "rgba(245,245,247,0.80)",
            },
          ]}
        />
        <View style={styles.content}>
          <Image
            source={require("../../assets/icon.png")}
            style={styles.logo}
            contentFit="contain"
          />
          <Text style={[styles.title, { color: theme.textPrimary }]}>Orbit is locked</Text>
          {locked ? (
            <>
              <Text style={[styles.sub, { color: theme.textSecondary }]}>
                Authenticate with {label} to view your workspace.
              </Text>
              <Pressable
                onPress={() => {
                  haptics.light();
                  void runPrompt();
                }}
                style={[styles.btn, { backgroundColor: theme.accentPrimary }]}
              >
                <Ionicons name="lock-open-outline" size={18} color={theme.accentContrast} />
                <Text style={[styles.btnText, { color: theme.accentContrast }]}>
                  Unlock with {label}
                </Text>
              </Pressable>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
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
