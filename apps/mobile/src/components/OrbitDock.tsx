import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";
import { useWorkspace } from "../lib/workspaceContext";
import { BoardDockIcon, MyWorkDockIcon, OrbitOrbSvg, ProjectsDockIcon } from "./OrbitIcons";

const TAB_META = {
  index: { label: "Board", Icon: BoardDockIcon },
  "my-work": { label: "My Work", Icon: MyWorkDockIcon },
  projects: { label: "Projects", Icon: ProjectsDockIcon },
} as const;

type OrbitTabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>>[0];

export function OrbitDock({ state, navigation }: OrbitTabBarProps) {
  const insets = useSafeAreaInsets();
  const { theme } = useOrbitTheme();
  const { setVoiceOpen } = useWorkspace();

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        {
          paddingBottom: Math.max(insets.bottom, 12),
        },
      ]}
    >
      <View
        style={[
          styles.pill,
          {
            backgroundColor: theme.bgDock,
            borderColor: theme.borderStrong,
          },
        ]}
      >
        {state.routes.map((route, idx) => {
          const meta = TAB_META[route.name as keyof typeof TAB_META];
          if (!meta) return null;
          const focused = state.index === idx;
          const Icon = meta.Icon;

          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                const event = navigation.emit({
                  type: "tabPress",
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!focused && !event.defaultPrevented) {
                  navigation.navigate(route.name);
                }
              }}
              style={[
                styles.tabButton,
                focused && {
                  backgroundColor: theme.bgActive,
                },
              ]}
            >
              <Icon
                color={focused ? theme.textPrimary : theme.textSecondary}
                active={focused}
                size={19}
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.tabLabel,
                  { color: focused ? theme.textPrimary : theme.textSecondary },
                  focused && styles.tabLabelActive,
                ]}
              >
                {meta.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Pressable
        accessibilityLabel="Open Orbit Voice Assistant"
        accessibilityRole="button"
        onPress={() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
          setVoiceOpen(true);
        }}
        style={({ pressed }) => [
          styles.orbButton,
          {
            backgroundColor: theme.bgDock,
            borderColor: theme.borderStrong,
            transform: [{ scale: pressed ? 0.93 : 1 }],
          },
        ]}
      >
        <OrbitOrbSvg size={42} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingTop: 8,
    gap: 10,
  },
  pill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    height: 60,
    borderRadius: RADII.pill,
    borderWidth: 1,
    padding: 5,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  tabButton: {
    flex: 1,
    height: "100%",
    borderRadius: RADII.pill,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: "500",
    letterSpacing: -0.1,
  },
  tabLabelActive: {
    fontWeight: "600",
  },
  orbButton: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#4F7DFF",
    shadowOpacity: 0.35,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
});
