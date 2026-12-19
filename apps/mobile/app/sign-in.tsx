import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { checkMobileAuth, useAuth } from "../src/lib/auth";
import { useOrbitTheme } from "../src/theme/ThemeProvider";
import { RADII } from "../src/theme/tokens";

export default function SignInScreen() {
  const insets = useSafeAreaInsets();
  const { theme } = useOrbitTheme();
  const { serverUrl, setServerUrl, signInWithGoogle, signInDevBypass, signingIn } = useAuth();

  const [editingServer, setEditingServer] = useState(false);
  const [serverDraft, setServerDraft] = useState(serverUrl);
  const [devBypassAvailable, setDevBypassAvailable] = useState(false);

  useEffect(() => {
    setServerDraft(serverUrl);
    checkMobileAuth(serverUrl)
      .then((cap) => setDevBypassAvailable(Boolean(cap.devBypass)))
      .catch(() => setDevBypassAvailable(false));
  }, [serverUrl]);

  const handleGoogle = async () => {
    try {
      await signInWithGoogle(false);
    } catch (err) {
      Alert.alert("Sign-in failed", err instanceof Error ? err.message : "Try again.");
    }
  };

  const handleDev = async () => {
    try {
      await signInDevBypass();
    } catch (err) {
      Alert.alert("Dev sign-in failed", err instanceof Error ? err.message : "Try again.");
    }
  };

  const handleSaveServer = async () => {
    await setServerUrl(serverDraft);
    setEditingServer(false);
  };

  return (
    <KeyboardAvoidingView
      style={[
        styles.container,
        {
          backgroundColor: theme.bgCanvas,
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 24,
        },
      ]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View
        style={[
          styles.card,
          { backgroundColor: theme.bgSurface, borderColor: theme.borderStrong },
        ]}
      >
        <Image
          source={require("../assets/icon.png")}
          style={styles.logo}
          contentFit="contain"
        />
        <Text style={[styles.title, { color: theme.textPrimary }]}>Orbit</Text>
        <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
          Personal Task OS, Team Reports, and Voice Assistant.
        </Text>

        <Pressable
          disabled={signingIn}
          onPress={handleGoogle}
          style={({ pressed }) => [
            styles.primaryBtn,
            {
              backgroundColor: theme.accentPrimary,
              opacity: pressed || signingIn ? 0.75 : 1,
            },
          ]}
        >
          {signingIn ? (
            <ActivityIndicator color={theme.accentContrast} size="small" />
          ) : (
            <>
              <Ionicons name="logo-google" size={18} color={theme.accentContrast} />
              <Text style={[styles.primaryText, { color: theme.accentContrast }]}>
                Continue with Google
              </Text>
            </>
          )}
        </Pressable>

        {devBypassAvailable ? (
          <Pressable
            disabled={signingIn}
            onPress={handleDev}
            style={[
              styles.secondaryBtn,
              { borderColor: theme.borderStrong, backgroundColor: theme.bgCanvas },
            ]}
          >
            <Text style={[styles.secondaryText, { color: theme.textPrimary }]}>
              Local Dev Sign-In
            </Text>
          </Pressable>
        ) : null}

        <View style={styles.serverWrap}>
          {editingServer ? (
            <View style={styles.serverEditor}>
              <TextInput
                value={serverDraft}
                onChangeText={setServerDraft}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                placeholder="https://orbit.liwip.com"
                placeholderTextColor={theme.textTertiary}
                style={[
                  styles.serverInput,
                  {
                    color: theme.textPrimary,
                    backgroundColor: theme.bgCanvas,
                    borderColor: theme.borderHairline,
                  },
                ]}
              />
              <View style={styles.serverActions}>
                <Pressable onPress={() => setEditingServer(false)}>
                  <Text style={[styles.linkText, { color: theme.textSecondary }]}>Cancel</Text>
                </Pressable>
                <Pressable onPress={handleSaveServer}>
                  <Text style={[styles.linkText, { color: theme.focusRing }]}>Save server</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable onPress={() => setEditingServer(true)} style={styles.serverPill}>
              <Ionicons name="server-outline" size={13} color={theme.textTertiary} />
              <Text numberOfLines={1} style={[styles.serverText, { color: theme.textSecondary }]}>
                {serverUrl}
              </Text>
              <Text style={[styles.changeText, { color: theme.focusRing }]}>Change</Text>
            </Pressable>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  card: {
    width: "100%",
    maxWidth: 370,
    borderRadius: RADII.sheet,
    borderWidth: 1,
    padding: 26,
    alignItems: "center",
    gap: 14,
  },
  logo: { width: 64, height: 64, borderRadius: 16, marginBottom: 4 },
  title: { fontSize: 24, fontWeight: "700", letterSpacing: -0.5 },
  subtitle: { fontSize: 14, textAlign: "center", lineHeight: 20, marginBottom: 8 },
  primaryBtn: {
    width: "100%",
    height: 48,
    borderRadius: RADII.row,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  primaryText: { fontSize: 15, fontWeight: "600" },
  secondaryBtn: {
    width: "100%",
    height: 44,
    borderRadius: RADII.row,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryText: { fontSize: 14, fontWeight: "600" },
  serverWrap: { width: "100%", marginTop: 8 },
  serverPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 6,
  },
  serverText: { fontSize: 12, maxWidth: 210 },
  changeText: { fontSize: 12, fontWeight: "600" },
  serverEditor: { gap: 8 },
  serverInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.control,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  serverActions: { flexDirection: "row", justifyContent: "flex-end", gap: 16 },
  linkText: { fontSize: 13, fontWeight: "600" },
});
