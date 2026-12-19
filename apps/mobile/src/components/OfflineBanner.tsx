import React, { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useOrbitMutations } from "../hooks/useOrbitData";
import { haptics } from "../lib/haptics";
import { flushOfflineMutations } from "../lib/offlineQueue";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";

export function OfflineBanner({
  count,
  onFlushed,
}: {
  count: number;
  onFlushed: () => void;
}) {
  const { theme } = useOrbitTheme();
  const { invalidateAll } = useOrbitMutations();
  const [syncing, setSyncing] = useState(false);

  if (count <= 0) return null;

  const handleSync = async () => {
    if (syncing) return;
    haptics.light();
    setSyncing(true);
    try {
      await flushOfflineMutations();
      invalidateAll();
      onFlushed();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Pressable
      onPress={handleSync}
      style={[
        styles.banner,
        { backgroundColor: "rgba(255,159,10,0.16)", borderColor: theme.p2High },
      ]}
    >
      {syncing ? (
        <ActivityIndicator size="small" color={theme.p2High} />
      ) : (
        <Ionicons name="cloud-offline-outline" size={14} color={theme.p2High} />
      )}
      <Text style={[styles.text, { color: theme.p2High }]}>
        {count} offline change{count > 1 ? "s" : ""} queued · Tap to sync
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginHorizontal: 14,
    marginTop: 6,
    marginBottom: 2,
    height: 32,
    borderRadius: RADII.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  text: {
    fontSize: 12,
    fontWeight: "600",
  },
});
