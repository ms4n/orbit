import React from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useBootstrap, useReports } from "../hooks/useOrbitData";
import { useAuth } from "../lib/auth";
import { useWorkspace, type PersonalTaskView } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";

const PERSONAL_VIEWS: Array<{ key: PersonalTaskView; label: string; icon: keyof typeof Ionicons.glyphMap }> = [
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
  const { theme } = useOrbitTheme();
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

  const teams = reportsData?.teams ?? [];
  const personalProjects = (bootstrap?.projects ?? []).filter((p) => !p.archivedAt);

  const close = () => setDrawerOpen(false);

  const selectTeam = (id: string | null) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setActiveTeamId(id);
    close();
    router.navigate("/(tabs)");
  };

  const selectTaskView = (view: PersonalTaskView) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setTaskView(view);
    close();
    router.navigate("/(tabs)/my-work");
  };

  return (
    <Modal visible={drawerOpen} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.root}>
        <Pressable style={[styles.scrim, { backgroundColor: theme.bgScrim }]} onPress={close} />
        <View
          style={[
            styles.panel,
            {
              backgroundColor: theme.bgSurface,
              borderRightColor: theme.borderStrong,
              paddingTop: insets.top + 12,
              paddingBottom: insets.bottom + 16,
            },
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
            {teams.length > 0 ? (
              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>Teams</Text>
                <Pressable
                  onPress={() => selectTeam(null)}
                  style={[
                    styles.item,
                    activeTeamId === null && { backgroundColor: theme.bgActive },
                  ]}
                >
                  <Ionicons name="layers-outline" size={17} color={theme.textSecondary} />
                  <Text style={[styles.itemLabel, { color: theme.textPrimary }]}>All Teams</Text>
                </Pressable>
                {teams.map((t) => {
                  const active = activeTeamId === t.id;
                  return (
                    <Pressable
                      key={t.id}
                      onPress={() => selectTeam(t.id)}
                      style={[styles.item, active && { backgroundColor: theme.bgActive }]}
                    >
                      <View style={[styles.dot, { backgroundColor: t.color }]} />
                      <Text numberOfLines={1} style={[styles.itemLabel, { color: theme.textPrimary }]}>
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
                    <Text style={[styles.itemLabel, { color: theme.textPrimary }]}>{v.label}</Text>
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
                      <Text numberOfLines={1} style={[styles.itemLabel, { color: theme.textPrimary }]}>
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
                        switchAccount(acc.email).catch(() => {});
                        close();
                      }}
                      style={[styles.item, isCurrent && { backgroundColor: theme.bgActive }]}
                    >
                      <Ionicons
                        name={isCurrent ? "checkmark-circle" : "person-circle-outline"}
                        size={17}
                        color={isCurrent ? theme.statusSuccess : theme.textSecondary}
                      />
                      <Text numberOfLines={1} style={[styles.itemLabel, { color: theme.textPrimary }]}>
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
              close();
              router.push("/settings");
            }}
            style={[
              styles.settingsBtn,
              { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
            ]}
          >
            <Ionicons name="settings-outline" size={18} color={theme.textPrimary} />
            <Text style={[styles.itemLabel, { color: theme.textPrimary }]}>Settings & Accounts</Text>
            <Ionicons name="chevron-forward" size={16} color={theme.textTertiary} />
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: "row" },
  scrim: { ...StyleSheet.absoluteFillObject },
  panel: {
    width: "82%",
    maxWidth: 330,
    height: "100%",
    borderRightWidth: 1,
    paddingHorizontal: 14,
    gap: 14,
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
