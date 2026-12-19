import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";
import { useWorkspace } from "../lib/workspaceContext";

interface OrbitHeaderProps {
  title: string;
  subtitle?: string | null;
  accentDotColor?: string | null;
  onAddPress?: () => void;
  addLabel?: string;
  rightSlot?: React.ReactNode;
}

export function OrbitHeader({
  title,
  subtitle,
  accentDotColor,
  onAddPress,
  addLabel = "New item",
  rightSlot,
}: OrbitHeaderProps) {
  const insets = useSafeAreaInsets();
  const { theme } = useOrbitTheme();
  const { setDrawerOpen, setSearchOpen } = useWorkspace();

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: insets.top + 4,
          backgroundColor: theme.bgCanvas,
          borderBottomColor: theme.borderHairline,
        },
      ]}
    >
      <View style={styles.row}>
        <Pressable
          accessibilityLabel="Open workspace drawer"
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            setDrawerOpen(true);
          }}
          style={({ pressed }) => [
            styles.iconBtn,
            pressed && { backgroundColor: theme.bgHover },
          ]}
        >
          <Ionicons name="menu" size={20} color={theme.textPrimary} />
        </Pressable>

        <Pressable
          onPress={() => setDrawerOpen(true)}
          style={styles.titleBlock}
        >
          <View style={styles.titleRow}>
            {accentDotColor ? (
              <View style={[styles.dot, { backgroundColor: accentDotColor }]} />
            ) : null}
            <Text numberOfLines={1} style={[styles.title, { color: theme.textPrimary }]}>
              {title}
            </Text>
          </View>
          {subtitle ? (
            <Text numberOfLines={1} style={[styles.subtitle, { color: theme.textSecondary }]}>
              {subtitle}
            </Text>
          ) : null}
        </Pressable>

        <View style={styles.actions}>
          {rightSlot}
          <Pressable
            accessibilityLabel="Search Orbit"
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              setSearchOpen(true);
            }}
            style={({ pressed }) => [
              styles.iconBtn,
              pressed && { backgroundColor: theme.bgHover },
            ]}
          >
            <Ionicons name="search" size={18} color={theme.textSecondary} />
          </Pressable>
          {onAddPress ? (
            <Pressable
              accessibilityLabel={addLabel}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                onAddPress();
              }}
              style={({ pressed }) => [
                styles.addBtn,
                { backgroundColor: theme.accentSoft, borderColor: theme.borderHairline },
                pressed && { opacity: 0.75 },
              ]}
            >
              <Ionicons name="add" size={20} color={theme.textPrimary} />
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  row: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: RADII.control,
    alignItems: "center",
    justifyContent: "center",
  },
  addBtn: {
    width: 36,
    height: 36,
    borderRadius: RADII.control,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  titleBlock: {
    flex: 1,
    justifyContent: "center",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  title: {
    fontSize: 17,
    fontWeight: "600",
    letterSpacing: -0.3,
  },
  subtitle: {
    fontSize: 12,
    marginTop: 1,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
});
