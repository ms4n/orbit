import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys, useOrbitMutations } from "../src/hooks/useOrbitData";
import { api } from "../src/lib/api";
import { useAuth } from "../src/lib/auth";
import { flushOfflineMutations, listOfflineMutations } from "../src/lib/offlineQueue";
import { useOrbitTheme } from "../src/theme/ThemeProvider";
import { RADII } from "../src/theme/tokens";

export default function SettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { theme, mode, setMode } = useOrbitTheme();
  const { user, accounts, serverUrl, signInWithGoogle, switchAccount, signOut } = useAuth();
  const { invalidateAll } = useOrbitMutations();

  const [queuedCount, setQueuedCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [newTokenName, setNewTokenName] = useState("");
  const [creatingToken, setCreatingToken] = useState(false);

  const { data: tokensData } = useQuery({
    queryKey: queryKeys.tokens(user?.email),
    queryFn: () => api.listApiTokens(),
    enabled: Boolean(user),
  });

  const refreshQueue = () => {
    listOfflineMutations()
      .then((list) => setQueuedCount(list.length))
      .catch(() => {});
  };

  useEffect(() => {
    refreshQueue();
  }, []);

  const handleFlush = async () => {
    setSyncing(true);
    try {
      const res = await flushOfflineMutations();
      refreshQueue();
      invalidateAll();
      Alert.alert("Synced", `Replayed ${res.flushed} queued change(s). Remaining: ${res.remaining}.`);
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateToken = async () => {
    const name = newTokenName.trim();
    if (!name) return;
    setCreatingToken(true);
    try {
      const res = await api.createApiToken(name);
      setNewTokenName("");
      qc.invalidateQueries({ queryKey: queryKeys.tokens(user?.email) });
      await Clipboard.setStringAsync(res.plaintext).catch(() => {});
      Alert.alert(
        "Token created & copied",
        `Copied to clipboard:\n${res.plaintext}\n\nSave it now; it won't be shown again.`
      );
    } catch (err) {
      Alert.alert("Couldn't create token", err instanceof Error ? err.message : "Try again.");
    } finally {
      setCreatingToken(false);
    }
  };

  const activeTokens = (tokensData?.tokens ?? []).filter((t) => !t.revokedAt);

  return (
    <View style={[styles.screen, { backgroundColor: theme.bgCanvas }]}>
      <View
        style={[
          styles.header,
          { paddingTop: insets.top + 6, borderBottomColor: theme.borderHairline },
        ]}
      >
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.iconBtn}>
          <Ionicons name="chevron-back" size={22} color={theme.textPrimary} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: theme.textPrimary }]}>Settings</Text>
      </View>

      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 36 }]}>
        {/* Appearance */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>Appearance</Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
            ]}
          >
            <View style={styles.themeRow}>
              {(["dark", "light"] as const).map((m) => {
                const active = mode === m;
                return (
                  <Pressable
                    key={m}
                    onPress={() => setMode(m)}
                    style={[
                      styles.themeBtn,
                      {
                        backgroundColor: active ? theme.accentPrimary : theme.bgCanvas,
                        borderColor: theme.borderHairline,
                      },
                    ]}
                  >
                    <Ionicons
                      name={m === "dark" ? "moon" : "sunny"}
                      size={15}
                      color={active ? theme.accentContrast : theme.textSecondary}
                    />
                    <Text
                      style={{
                        color: active ? theme.accentContrast : theme.textSecondary,
                        fontWeight: "600",
                        textTransform: "capitalize",
                      }}
                    >
                      {m}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>

        {/* Accounts */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>Accounts</Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
            ]}
          >
            {accounts.map((acc) => {
              const current = acc.email === user?.email;
              return (
                <Pressable
                  key={acc.email}
                  disabled={current}
                  onPress={() => switchAccount(acc.email).then(invalidateAll).catch(() => {})}
                  style={[styles.row, { borderBottomColor: theme.borderHairline }]}
                >
                  <Ionicons
                    name={current ? "checkmark-circle" : "person-circle-outline"}
                    size={19}
                    color={current ? theme.statusSuccess : theme.textSecondary}
                  />
                  <View style={styles.flex1}>
                    <Text style={[styles.rowTitle, { color: theme.textPrimary }]}>
                      {acc.name || acc.email}
                    </Text>
                    <Text style={[styles.rowSub, { color: theme.textSecondary }]}>{acc.email}</Text>
                  </View>
                </Pressable>
              );
            })}

            <View style={styles.accountActions}>
              <Pressable
                onPress={() => signInWithGoogle(true).catch(() => {})}
                style={[styles.actionBtn, { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline }]}
              >
                <Ionicons name="add" size={16} color={theme.textPrimary} />
                <Text style={[styles.actionText, { color: theme.textPrimary }]}>Add account</Text>
              </Pressable>
              <Pressable
                onPress={() =>
                  Alert.alert("Sign out?", "Sign out of the active Orbit account?", [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Sign out",
                      style: "destructive",
                      onPress: () => signOut(false),
                    },
                  ])
                }
                style={[styles.actionBtn, { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline }]}
              >
                <Ionicons name="log-out-outline" size={16} color={theme.p1Urgent} />
                <Text style={[styles.actionText, { color: theme.p1Urgent }]}>Sign out</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* Sync & Server */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>Sync & Server</Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
            ]}
          >
            <View style={styles.kvRow}>
              <Text style={[styles.rowSub, { color: theme.textSecondary }]}>Server</Text>
              <Text style={[styles.rowTitle, { color: theme.textPrimary }]}>{serverUrl}</Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.rowSub, { color: theme.textSecondary }]}>Offline queue</Text>
              <Text style={[styles.rowTitle, { color: theme.textPrimary }]}>
                {queuedCount} pending
              </Text>
            </View>
            <Pressable
              disabled={syncing}
              onPress={handleFlush}
              style={[styles.actionBtn, { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline }]}
            >
              {syncing ? (
                <ActivityIndicator size="small" color={theme.textPrimary} />
              ) : (
                <Ionicons name="sync-outline" size={16} color={theme.textPrimary} />
              )}
              <Text style={[styles.actionText, { color: theme.textPrimary }]}>Sync now</Text>
            </Pressable>
          </View>
        </View>

        {/* MCP & API Tokens */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>MCP & API Tokens</Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
            ]}
          >
            {activeTokens.map((tok) => (
              <View key={tok.id} style={styles.tokenRow}>
                <View style={styles.flex1}>
                  <Text style={[styles.rowTitle, { color: theme.textPrimary }]}>{tok.name}</Text>
                  <Text style={[styles.rowSub, { color: theme.textTertiary }]}>
                    {tok.tokenPrefix}... · {tok.scopes}
                  </Text>
                </View>
                <Pressable
                  onPress={() =>
                    Alert.alert("Revoke token?", `Revoke "${tok.name}"?`, [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Revoke",
                        style: "destructive",
                        onPress: async () => {
                          await api.revokeApiToken(tok.id).catch(() => {});
                          qc.invalidateQueries({ queryKey: queryKeys.tokens(user?.email) });
                        },
                      },
                    ])
                  }
                  hitSlop={8}
                >
                  <Ionicons name="trash-outline" size={16} color={theme.p1Urgent} />
                </Pressable>
              </View>
            ))}

            <View style={styles.newTokenRow}>
              <TextInput
                value={newTokenName}
                onChangeText={setNewTokenName}
                placeholder="New token name (e.g. Claude Code)"
                placeholderTextColor={theme.textTertiary}
                style={[
                  styles.tokenInput,
                  {
                    color: theme.textPrimary,
                    backgroundColor: theme.bgCanvas,
                    borderColor: theme.borderHairline,
                  },
                ]}
              />
              <Pressable
                disabled={!newTokenName.trim() || creatingToken}
                onPress={handleCreateToken}
                style={[
                  styles.createTokenBtn,
                  {
                    backgroundColor: theme.accentPrimary,
                    opacity: !newTokenName.trim() || creatingToken ? 0.45 : 1,
                  },
                ]}
              >
                <Text style={{ color: theme.accentContrast, fontWeight: "600", fontSize: 13 }}>
                  Create
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  headerTitle: { fontSize: 17, fontWeight: "600" },
  body: { padding: 14, gap: 20 },
  section: { gap: 8 },
  sectionTitle: { fontSize: 12, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.4 },
  card: {
    borderRadius: RADII.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 12,
  },
  themeRow: { flexDirection: "row", gap: 10 },
  themeBtn: {
    flex: 1,
    height: 40,
    borderRadius: RADII.control,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 4 },
  flex1: { flex: 1 },
  rowTitle: { fontSize: 14, fontWeight: "600" },
  rowSub: { fontSize: 12 },
  accountActions: { flexDirection: "row", gap: 10 },
  actionBtn: {
    flex: 1,
    height: 38,
    borderRadius: RADII.control,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  actionText: { fontSize: 13, fontWeight: "600" },
  kvRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  tokenRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  newTokenRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  tokenInput: {
    flex: 1,
    height: 38,
    borderRadius: RADII.control,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 11,
    fontSize: 13,
  },
  createTokenBtn: {
    paddingHorizontal: 14,
    height: 38,
    borderRadius: RADII.control,
    alignItems: "center",
    justifyContent: "center",
  },
});
