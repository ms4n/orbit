import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../src/components/icons/Icon";
import { Glass } from "../src/components/ui";
import { checkMobileAuth, useAuth } from "../src/lib/auth";
import { haptics } from "../src/lib/haptics";
import { useOrbitTheme } from "../src/theme/ThemeProvider";

/** Sign-in: web `SignInScreen` (a centred 360 glass card), plus the server row native needs. */
export default function SignInScreen() {
  const insets = useSafeAreaInsets();
  const { theme } = useOrbitTheme();
  const { serverUrl, setServerUrl, signInWithGoogle, signInDevBypass, signingIn } = useAuth();

  const [editingServer, setEditingServer] = useState(false);
  const [serverDraft, setServerDraft] = useState(serverUrl);
  const [devBypassAvailable, setDevBypassAvailable] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setServerDraft(serverUrl);
    checkMobileAuth(serverUrl)
      .then((cap) => setDevBypassAvailable(Boolean(cap.devBypass)))
      .catch(() => setDevBypassAvailable(false));
  }, [serverUrl]);

  const handleGoogle = async () => {
    setError(null);
    haptics.light();
    try {
      await signInWithGoogle(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't sign in. Try again.");
    }
  };

  const handleDev = async () => {
    setError(null);
    try {
      await signInDevBypass();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dev sign-in failed. Try again.");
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
        { backgroundColor: theme.bgSurface, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 },
      ]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Glass radius={16} style={styles.card}>
        <Image source={require("../assets/orbit-logo-128.png")} style={styles.logo} contentFit="contain" />
        <View style={styles.copy}>
          <Text style={[styles.title, { color: theme.textPrimary }]}>Orbit</Text>
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
            Personal Task OS. Sign in with your allowlisted Google account to continue.
          </Text>
        </View>

        {error ? (
          <Text accessibilityRole="alert" style={[styles.error, { color: theme.p1Urgent }]}>
            {error}
          </Text>
        ) : null}

        <View style={styles.buttons}>
          <Pressable
            accessibilityRole="button"
            disabled={signingIn}
            onPress={() => void handleGoogle()}
            style={({ pressed }) => [
              styles.primaryBtn,
              { backgroundColor: theme.accentPrimary, opacity: pressed || signingIn ? 0.85 : 1 },
            ]}
          >
            {signingIn ? (
              <ActivityIndicator color={theme.accentContrast} size="small" />
            ) : (
              <Text style={[styles.primaryText, { color: theme.accentContrast }]}>Continue with Google</Text>
            )}
          </Pressable>

          {devBypassAvailable ? (
            <Pressable
              accessibilityRole="button"
              disabled={signingIn}
              onPress={() => void handleDev()}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: pressed ? theme.bgActive : theme.bgHover,
                  borderWidth: 1,
                  borderColor: theme.borderHairline,
                },
              ]}
            >
              <Text style={[styles.primaryText, { color: theme.textPrimary }]}>Local dev sign-in</Text>
            </Pressable>
          ) : null}
        </View>
      </Glass>

      <View style={styles.serverWrap}>
        {editingServer ? (
          <View style={styles.serverEditor}>
            <TextInput
              value={serverDraft}
              onChangeText={setServerDraft}
              onSubmitEditing={() => void handleSaveServer()}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="done"
              placeholder="https://orbit.liwip.com"
              placeholderTextColor={theme.textTertiary}
              selectionColor={theme.focusRing}
              style={[
                styles.serverInput,
                { color: theme.textPrimary, backgroundColor: theme.bgHover, borderColor: theme.borderHairline },
              ]}
            />
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void handleSaveServer()}>
              <Text style={[styles.serverSave, { color: theme.textPrimary }]}>Save</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Server, ${serverUrl}. Change`}
            hitSlop={10}
            onPress={() => setEditingServer(true)}
            style={styles.serverRow}
          >
            <Icon name="Server" size={12} color={theme.textTertiary} />
            <Text numberOfLines={1} style={[styles.serverText, { color: theme.textTertiary }]}>
              {serverUrl.replace(/^https?:\/\//, "")}
            </Text>
          </Pressable>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  card: { width: "100%", maxWidth: 360, padding: 28, alignItems: "center", gap: 20 },
  logo: { width: 44, height: 44 },
  copy: { alignItems: "center", gap: 6 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: "600", letterSpacing: -0.4 },
  subtitle: { fontSize: 13.5, lineHeight: 19, textAlign: "center" },
  error: { fontSize: 12.5, lineHeight: 17, textAlign: "center" },
  buttons: { alignSelf: "stretch", gap: 8 },
  primaryBtn: { height: 41, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  primaryText: { fontSize: 14, fontWeight: "500" },
  serverWrap: { marginTop: 18, width: "100%", maxWidth: 360, alignItems: "center", minHeight: 36 },
  serverRow: { flexDirection: "row", alignItems: "center", gap: 6, height: 28 },
  serverText: { fontSize: 12, maxWidth: 260 },
  serverEditor: { flexDirection: "row", alignItems: "center", gap: 12, alignSelf: "stretch" },
  serverInput: {
    flex: 1,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 13.5,
  },
  serverSave: { fontSize: 13.5, fontWeight: "600" },
});
