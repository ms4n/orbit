import React, { useEffect, useMemo, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { BlurView } from "expo-blur";
import { Ionicons } from "@expo/vector-icons";
import { resolveSidebarTeams } from "@orbit/shared";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useBootstrap, useReports } from "../hooks/useOrbitData";
import { useAuth } from "../lib/auth";
import { haptics } from "../lib/haptics";
import { PANEL_SPRING } from "../lib/motion";
import { useWorkspace, type PersonalTaskView } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";

const PERSONAL_VIEWS: Array<{
  key: PersonalTaskView;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: "my-work", label: "My Work", icon: "sparkles-outline" },
  { key: "today", label: "Today", icon: "sunny-outline" },
  { key: "inbox", label: "Inbox", icon: "file-tray-outline" },
  { key: "upcoming", label: "Upcoming", icon: "calendar-outline" },
  { key: "waiting", label: "Waiting", icon: "hourglass-outline" },
  { key: "completed", label: "Completed", icon: "checkmark-done-outline" },
  { key: "trash", label: "Trash", icon: "trash-outline" },
];

export function DrawerSheet() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const drawerWidth = Math.min(340, Math.round(windowWidth * 0.84));
  const { theme, mode } = useOrbitTheme();
  const { user, accounts, switchAccount } = useAuth();
  const {
    drawerOpen,
    setDrawerOpen,
    activeTeamId,
    setActiveTeamId,
    taskView,
    setTaskView,
  } = useWorkspace();
  const { data: bootstrap } = useBootstrap();
  const { data: reportsData } = useReports();

  const [mounted, setMounted] = useState(drawerOpen);
  const translateX = useSharedValue(-drawerWidth);

  useEffect(() => {
    if (drawerOpen) {
      setMounted(true);
      translateX.value = withSpring(0, PANEL_SPRING);
    } else if (mounted) {
      translateX.value = withTiming(-drawerWidth, { duration: 180 }, (finished) => {
        if (finished) runOnJS(setMounted)(false);
      });
    }
  }, [drawerOpen, mounted, drawerWidth, translateX]);

  const viewer = reportsData?.viewer;
  const sidebarTeams = useMemo(() => {
    const raw = reportsData?.teams ?? [];
    const viewerTeamIds = viewer?.teamIds ?? [];
    const annotated = raw.map((t) => ({
      ...t,
      mine: Boolean(viewer?.isSuperAdmin || viewerTeamIds.includes(t.id)),
    }));
    return resolveSidebarTeams(annotated, Boolean(viewer?.isSuperAdmin));
  }, [reportsData?.teams, viewer]);
  const personalProjects = (bootstrap?.projects ?? []).filter((p) => !p.archivedAt);

  const close = () => setDrawerOpen(false);

  const swipeClose = Gesture.Pan()
    .activeOffsetX([-14, 14])
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      translateX.value = Math.min(0, Math.max(-drawerWidth, e.translationX));
    })
    .onEnd((e) => {
      if (e.translationX < -70 || e.velocityX < -500) {
        runOnJS(haptics.light)();
        runOnJS(close)();
      } else {
        translateX.value = withSpring(0, PANEL_SPRING);
      }
    });

  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const scrimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [-drawerWidth, 0], [0, 1], "clamp"),
  }));

  const selectTeam = (id: string | null) => {
    haptics.light();
    setActiveTeamId(id);
    close();
    router.navigate("/(tabs)");
  };

  const selectTaskView = (view: PersonalTaskView) => {
    haptics.light();
    setTaskView(view);
    close();
    router.navigate("/(tabs)/my-work");
  };

  if (!mounted) return null;

  return (
    <Modal visible transparent animationType="none" onRequestClose={close}>
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[StyleSheet.absoluteFill, scrimStyle]}>
          <BlurView
            intensity={mode === "dark" ? 24 : 18}
            tint={mode === "dark" ? "dark" : "light"}
            style={StyleSheet.absoluteFill}
          />
          <Pressable
            style={[StyleSheet.absoluteFill, { backgroundColor: theme.bgScrim }]}
            onPress={close}
          />
        </Animated.View>

        <GestureDetector gesture={swipeClose}>
          <Animated.View
            style={[
              styles.panel,
              {
                width: drawerWidth,
                backgroundColor: theme.bgSurface,
                borderRightColor: theme.borderStrong,
                paddingTop: insets.top + 12,
                paddingBottom: insets.bottom + 16,
              },
              panelStyle,
            ]}
          >
            <View style={styles.topRow}>
              <View style={styles.userInfo}>
                <View style={[styles.avatar, { backgroundColor: theme.focusRingSoft }]}>
                  <Text style={[styles.avatarText, { color: theme.focusRing }]}>
                    {(user?.name ?? user?.email ?? "O").slice(0, 1).toUpperCase()}
                  </Text>
                </View>
                <View style={styles.flex1}>
                  <Text numberOfLines={1} style={[styles.userName, { color: theme.textPrimary }]}>
                    {user?.name || "Orbit"}
                  </Text>
                  <Text numberOfLines={1} style={[styles.userEmail, { color: theme.textSecondary }]}>
                    {user?.email}
                  </Text>
                </View>
              </View>
              <Pressable onPress={close} hitSlop={10}>
                <Ionicons name="close" size={20} color={theme.textSecondary} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
              {sidebarTeams.primary.length > 0 || sidebarTeams.showAllWorkRow ? (
                <View style={styles.section}>
                  {sidebarTeams.showTeamsHeading ? (
                    <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>
                      {sidebarTeams.teamsHeading}
                    </Text>
                  ) : null}
                  {sidebarTeams.showAllTeamsRow || sidebarTeams.showAllWorkRow ? (
                    <Pressable
                      onPress={() => selectTeam(null)}
                      style={[
                        styles.item,
                        activeTeamId === null && { backgroundColor: theme.bgActive },
                      ]}
                    >
                      <Ionicons name="layers-outline" size={17} color={theme.textSecondary} />
                      <Text style={[styles.itemLabel, { color: theme.textPrimary }]}>
                        {sidebarTeams.showAllWorkRow ? "All Work" : "All Teams"}
                      </Text>
                    </Pressable>
                  ) : null}
                  {sidebarTeams.primary.map((t) => {
                    const active = activeTeamId === t.id;
                    return (
                      <Pressable
                        key={t.id}
                        onPress={() => selectTeam(t.id)}
                        style={[styles.item, active && { backgroundColor: theme.bgActive }]}
                      >
                        <View style={[styles.dot, { backgroundColor: t.color }]} />
                        <Text
                          numberOfLines={1}
                          style={[styles.itemLabel, { color: theme.textPrimary }]}
                        >
                          {t.name}
                        </Text>
                        <Ionicons
                          name="globe-outline"
                          size={14}
                          color={t.isPublic ? theme.statusSuccess : theme.p1Urgent}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              {sidebarTeams.publicOthers.length > 0 ? (
                <View style={styles.section}>
                  <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>
                    Public Teams · View Only
                  </Text>
                  {sidebarTeams.publicOthers.map((t) => {
                    const active = activeTeamId === t.id;
                    return (
                      <Pressable
                        key={t.id}
                        onPress={() => selectTeam(t.id)}
                        style={[styles.item, active && { backgroundColor: theme.bgActive }]}
                      >
                        <View style={[styles.dot, { backgroundColor: t.color }]} />
                        <Text
                          numberOfLines={1}
                          style={[styles.itemLabel, { color: theme.textSecondary }]}
                        >
                          {t.name}
                        </Text>
                        <Ionicons name="eye-outline" size={14} color={theme.textTertiary} />
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>
                  Personal Tasks
                </Text>
                {PERSONAL_VIEWS.map((v) => {
                  const active = taskView === v.key;
                  return (
                    <Pressable
                      key={v.key}
                      onPress={() => selectTaskView(v.key)}
                      style={[styles.item, active && { backgroundColor: theme.bgActive }]}
                    >
                      <Ionicons
                        name={v.icon}
                        size={17}
                        color={active ? theme.textPrimary : theme.textSecondary}
                      />
                      <Text style={[styles.itemLabel, { color: theme.textPrimary }]}>
                        {v.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {personalProjects.length > 0 ? (
                <View style={styles.section}>
                  <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>
                    Task Lists
                  </Text>
                  {personalProjects.map((p) => {
                    const key: PersonalTaskView = `project:${p.id}`;
                    const active = taskView === key;
                    return (
                      <Pressable
                        key={p.id}
                        onPress={() => selectTaskView(key)}
                        style={[styles.item, active && { backgroundColor: theme.bgActive }]}
                      >
                        <View style={[styles.dot, { backgroundColor: p.color }]} />
                        <Text
                          numberOfLines={1}
                          style={[styles.itemLabel, { color: theme.textPrimary }]}
                        >
                          {p.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              {accounts.length > 1 ? (
                <View style={styles.section}>
                  <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>
                    Switch Account
                  </Text>
                  {accounts.map((acc) => {
                    const isCurrent = acc.email === user?.email;
                    return (
                      <Pressable
                        key={acc.email}
                        disabled={isCurrent}
                        onPress={() => {
                          haptics.light();
                          switchAccount(acc.email)
                            .then(close)
                            .catch((err) =>
                              Alert.alert(
                                "Couldn't switch account",
                                err instanceof Error ? err.message : "Try again."
                              )
                            );
                        }}
                        style={[styles.item, isCurrent && { backgroundColor: theme.bgActive }]}
                      >
                        <Ionicons
                          name={isCurrent ? "checkmark-circle" : "person-circle-outline"}
                          size={17}
                          color={isCurrent ? theme.statusSuccess : theme.textSecondary}
                        />
                        <Text
                          numberOfLines={1}
                          style={[styles.itemLabel, { color: theme.textPrimary }]}
                        >
                          {acc.email}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}
            </ScrollView>

            <Pressable
              onPress={() => {
                haptics.light();
                close();
                router.push("/settings");
              }}
              style={[
                styles.settingsBtn,
                { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
              ]}
            >
              <Ionicons name="settings-outline" size={18} color={theme.textPrimary} />
              <Text style={[styles.itemLabel, { color: theme.textPrimary }]}>
                Settings & Security
              </Text>
              <Ionicons name="chevron-forward" size={16} color={theme.textTertiary} />
            </Pressable>
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: "row" },
  panel: {
    height: "100%",
    borderRightWidth: 1,
    paddingHorizontal: 14,
    gap: 14,
    shadowColor: "#000",
    shadowOpacity: 0.45,
    shadowRadius: 24,
    shadowOffset: { width: 8, height: 0 },
    elevation: 16,
  },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  userInfo: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { fontSize: 15, fontWeight: "700" },
  flex1: { flex: 1 },
  userName: { fontSize: 15, fontWeight: "600" },
  userEmail: { fontSize: 12 },
  scroll: { gap: 18, paddingBottom: 16 },
  section: { gap: 3 },
  sectionTitle: {
    fontSize: 11,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    paddingHorizontal: 10,
    marginBottom: 4,
  },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    height: 38,
    borderRadius: RADII.control,
  },
  itemLabel: { flex: 1, fontSize: 14, fontWeight: "500" },
  dot: { width: 9, height: 9, borderRadius: 4.5 },
  settingsBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    height: 44,
    borderRadius: RADII.row,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
