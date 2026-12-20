import React, { useEffect, useMemo, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePathname, useRouter } from "expo-router";
import { Image } from "expo-image";
import * as Updates from "expo-updates";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { boardTypes, effectiveTeamIds, getLocalToday, reportProjectIds, resolveSidebarTeams } from "@orbit/shared";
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
import { SHEET_SPRING } from "../lib/motion";
import { useWorkspace, type PersonalTaskView } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { TYPE, themedColor, tint } from "../theme/tokens";
import { Icon, type IconName } from "./icons/Icon";
import { Avatar, Glass, IconButton, ProjectDot, TeamDot, VisibilityIcon } from "./ui";

const TASKS_COLLAPSED_KEY = "orbit.mobile.drawer_tasks_collapsed";

/** Web `PERSONAL_LISTS`: the four personal lists with their palette tints. */
const PERSONAL_LISTS: { kind: PersonalTaskView; label: string; icon: IconName; tint: "blue" | "orange" | "red" | "purple" }[] =
  [
    { kind: "inbox", label: "Inbox", icon: "Inbox", tint: "blue" },
    { kind: "today", label: "Today", icon: "SunMedium", tint: "orange" },
    { kind: "upcoming", label: "Upcoming", icon: "Calendar", tint: "red" },
    { kind: "waiting", label: "Waiting", icon: "Clock", tint: "purple" },
  ];

/** Slide-in navigation drawer: web `MobileDrawer`, section for section. */
export function DrawerSheet() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();
  const { width: windowWidth } = useWindowDimensions();
  const drawerWidth = Math.min(300, Math.round(windowWidth * 0.84));
  const hidden = -(drawerWidth + 40);
  const { theme } = useOrbitTheme();
  const { user, accounts, switchAccount, signInWithGoogle, signOut } = useAuth();
  const {
    drawerOpen,
    setDrawerOpen,
    activeTeamId,
    setActiveTeamId,
    taskView,
    setTaskView,
    setSearchOpen,
    pinnedProjectIds,
  } = useWorkspace();
  const { data: bootstrap } = useBootstrap();
  const { data: reportsData } = useReports();

  const [mounted, setMounted] = useState(drawerOpen);
  const [tasksCollapsed, setTasksCollapsed] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<string | undefined>(undefined);
  const translateX = useSharedValue(hidden);

  useEffect(() => {
    AsyncStorage.getItem(TASKS_COLLAPSED_KEY)
      .then((v) => setTasksCollapsed(v === "1"))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (drawerOpen) {
      setMounted(true);
      setTrayOpen(false);
      translateX.value = withSpring(0, SHEET_SPRING);
    } else if (mounted) {
      translateX.value = withTiming(hidden, { duration: 200 }, (finished) => {
        if (finished) runOnJS(setMounted)(false);
      });
    }
  }, [drawerOpen, mounted, hidden, translateX]);

  const viewer = reportsData?.viewer;
  const isSuperAdmin = Boolean(viewer?.isSuperAdmin);
  const me = (viewer?.email ?? user?.email ?? "").toLowerCase();
  const today = getLocalToday();

  const nav = useMemo(() => {
    const teams = reportsData?.teams ?? [];
    const projects = reportsData?.projects ?? [];
    const reports = reportsData?.reports ?? [];
    const viewerTeamIds = viewer?.teamIds ?? [];
    const projectsById = new Map(projects.map((p) => [p.id, p]));

    const teamOpen = new Map<string, number>();
    const projectOpen = new Map<string, number>();
    const projectRecent = new Map<string, string>();
    let myWork = 0;
    for (const r of reports) {
      for (const pid of reportProjectIds(r)) {
        const last = projectRecent.get(pid);
        if (!last || r.updatedAt > last) projectRecent.set(pid, r.updatedAt);
      }
      if (r.status === "done") continue;
      if (me && r.owners.some((o) => o.toLowerCase() === me)) myWork += 1;
      for (const pid of reportProjectIds(r)) projectOpen.set(pid, (projectOpen.get(pid) ?? 0) + 1);
      for (const id of effectiveTeamIds(r, projectsById)) {
        const t = teams.find((x) => x.id === id);
        if (t && boardTypes(t.boardMode).includes(r.type)) teamOpen.set(id, (teamOpen.get(id) ?? 0) + 1);
      }
    }

    const annotated = teams
      .map((t) => ({ ...t, mine: viewerTeamIds.includes(t.id), open: teamOpen.get(t.id) ?? 0 }))
      .sort((a, b) => Number(b.mine) - Number(a.mine));
    const layout = resolveSidebarTeams(annotated, isSuperAdmin);

    const activeTeam = activeTeamId ? teams.find((t) => t.id === activeTeamId) : undefined;
    const scoped = (
      activeTeam
        ? projects.filter((p) => p.teamId === activeTeam.id)
        : !isSuperAdmin && teams.length > 0
          ? projects.filter((p) => p.teamId != null && viewerTeamIds.includes(p.teamId))
          : projects
    )
      .slice()
      .sort((a, b) => {
        const pin = Number(pinnedProjectIds.includes(b.id)) - Number(pinnedProjectIds.includes(a.id));
        if (pin !== 0) return pin;
        const open = (projectOpen.get(b.id) ?? 0) - (projectOpen.get(a.id) ?? 0);
        if (open !== 0) return open;
        return (projectRecent.get(b.id) ?? "").localeCompare(projectRecent.get(a.id) ?? "");
      });
    const showTeamTag = !activeTeam && teams.length > 1;
    const teamName = new Map(teams.map((t) => [t.id, t.name]));

    const mine = teams.filter((t) => viewerTeamIds.includes(t.id)).map((t) => t.name);
    const mineLabel = mine.length <= 2 ? mine.join(", ") : `${mine[0]} +${mine.length - 1}`;
    const teamSummary = !viewer
      ? undefined
      : isSuperAdmin
        ? mine.length === 0
          ? "Super admin"
          : `Super admin · ${mineLabel}`
        : mine.length === 0
          ? undefined
          : mineLabel;

    return {
      layout,
      myWork,
      teamSummary,
      projects: {
        items: scoped.slice(0, 5).map((p) => ({
          project: p,
          open: projectOpen.get(p.id) ?? 0,
          teamName: showTeamTag && p.teamId ? teamName.get(p.teamId) : undefined,
        })),
        total: scoped.length,
        scopeLabel: activeTeam && teams.length > 1 ? activeTeam.name : undefined,
      },
    };
  }, [reportsData, viewer, isSuperAdmin, me, activeTeamId, pinnedProjectIds]);

  const tasks = useMemo(() => {
    const live = (bootstrap?.tasks ?? []).filter((t) => !t.deletedAt && !t.parentTaskId);
    const projectCounts = new Map<string, number>();
    for (const t of live) {
      if (t.status !== "completed" && t.projectId) {
        projectCounts.set(t.projectId, (projectCounts.get(t.projectId) ?? 0) + 1);
      }
    }
    return {
      projectCounts,
      counts: {
        inbox: live.filter((t) => t.status === "open" && !t.projectId && !t.scheduledDate).length,
        today: live.filter((t) => t.status === "open" && t.scheduledDate !== null && t.scheduledDate <= today).length,
        upcoming: live.filter((t) => t.status === "open" && t.scheduledDate !== null && t.scheduledDate > today).length,
        waiting: live.filter((t) => t.status === "waiting").length,
        all: live.filter((t) => t.status !== "completed").length,
      } as Record<string, number>,
    };
  }, [bootstrap?.tasks, today]);

  const personalProjects = (bootstrap?.projects ?? []).filter((p) => !p.archivedAt);
  const savedViews = bootstrap?.savedViews ?? [];

  const onBoard = pathname === "/" || pathname === "/index";
  const onTasks = pathname === "/my-work";
  const onProjects = pathname === "/projects";
  const taskActive = (view: PersonalTaskView) => onTasks && taskView === view;

  const close = () => setDrawerOpen(false);

  const swipeClose = Gesture.Pan()
    .activeOffsetX([-14, 14])
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      translateX.value = Math.min(0, e.translationX);
    })
    .onEnd((e) => {
      if (e.translationX < -80 || e.velocityX < -500) {
        runOnJS(haptics.light)();
        runOnJS(close)();
      } else {
        translateX.value = withSpring(0, SHEET_SPRING);
      }
    });

  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [hidden, 0], [0, 1], "clamp"),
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
  const toggleTasks = () => {
    haptics.light();
    setTasksCollapsed((v) => {
      AsyncStorage.setItem(TASKS_COLLAPSED_KEY, v ? "0" : "1").catch(() => {});
      return !v;
    });
  };

  const checkForUpdates = async () => {
    if (!Updates.isEnabled) {
      setUpdateStatus("Up to date");
      return;
    }
    setUpdateStatus("Checking…");
    try {
      const res = await Updates.checkForUpdateAsync();
      if (!res.isAvailable) {
        setUpdateStatus("Up to date");
        return;
      }
      setUpdateStatus("Updating…");
      await Updates.fetchUpdateAsync();
      await Updates.reloadAsync();
    } catch {
      setUpdateStatus("Couldn't check");
    }
  };

  const confirmSignOut = (all: boolean) =>
    Alert.alert(all ? "Sign out of all accounts?" : "Sign out?", undefined, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign out",
        style: "destructive",
        onPress: () => {
          close();
          signOut(all).catch(() => {});
        },
      },
    ]);

  if (!mounted) return null;

  const { layout } = nav;
  const accountList = accounts.length > 0 ? accounts : user ? [user] : [];
  const displayName = user ? (user.name ?? user.email.split("@")[0]!) : "Settings";
  const inTrash = taskActive("trash");
  const allTeamsActive = onBoard && activeTeamId === null;
  const orange = theme.palette.orange;

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={close}>
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[StyleSheet.absoluteFill, scrimStyle]}>
          <Pressable
            accessibilityLabel="Close menu"
            style={[StyleSheet.absoluteFill, { backgroundColor: theme.bgScrim }]}
            onPress={close}
          />
        </Animated.View>

        <GestureDetector gesture={swipeClose}>
          <Animated.View style={[styles.panelHost, { width: drawerWidth }, panelStyle]}>
            <Glass
              drawer
              radii={styles.panelShape}
              style={[
                styles.panel,
                { paddingTop: insets.top + 6, paddingBottom: Math.max(insets.bottom, 8) },
              ]}
            >
              <View style={styles.header}>
                <View style={styles.brand}>
                  <Image source={require("../../assets/orbit-logo-64.png")} style={styles.logo} contentFit="contain" />
                  <Text style={[styles.brandName, { color: theme.textPrimary }]}>Orbit</Text>
                </View>
                <IconButton icon="X" label="Close menu" size={44} iconSize={20} onPress={close} />
              </View>

              <ScrollView
                style={styles.flex1}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.scroll}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Search"
                  onPress={() => {
                    haptics.light();
                    close();
                    setSearchOpen(true);
                  }}
                  style={[styles.search, { backgroundColor: theme.bgHover, borderColor: theme.borderHairline }]}
                >
                  <Icon name="Search" size={20} color={theme.textTertiary} />
                  <Text style={[styles.searchText, { color: theme.textTertiary }]}>Search</Text>
                </Pressable>

                <View style={styles.group}>
                  <DrawerRow
                    active={taskActive("my-work")}
                    onPress={() => selectTaskView("my-work")}
                    icon={<Icon name="CheckCircle2" size={20} color={orange} />}
                    label="My Work"
                    count={nav.myWork}
                  />
                </View>

                {layout.showTeamsHeading || layout.showAllWorkRow || layout.primary.length > 0 || layout.showAllTeamsRow ? (
                  <View style={styles.group}>
                    {layout.showTeamsHeading ? <SectionHeading>{layout.teamsHeading}</SectionHeading> : null}
                    {layout.showAllWorkRow ? (
                      <DrawerRow
                        active={allTeamsActive}
                        onPress={() => selectTeam(null)}
                        icon={<Icon name="Layers" size={20} color={theme.palette.indigo} />}
                        label="All Work"
                      />
                    ) : null}
                    {layout.primary.map((t) => (
                      <DrawerRow
                        key={t.id}
                        active={onBoard && activeTeamId === t.id}
                        onPress={() => selectTeam(t.id)}
                        icon={<TeamDot color={t.color} size={10} />}
                        label={t.name}
                        trailing={t.isPublic ? <VisibilityIcon isPublic size={13} /> : undefined}
                        count={t.open}
                      />
                    ))}
                    {layout.showAllTeamsRow ? (
                      <DrawerRow
                        active={allTeamsActive}
                        onPress={() => selectTeam(null)}
                        icon={<Icon name="Layers" size={20} color={theme.palette.indigo} />}
                        label="All teams"
                      />
                    ) : null}
                  </View>
                ) : null}

                {layout.publicOthers.length > 0 ? (
                  <View style={styles.group}>
                    <SectionHeading>Public teams</SectionHeading>
                    {layout.publicOthers.map((t) => (
                      <DrawerRow
                        key={t.id}
                        active={onBoard && activeTeamId === t.id}
                        onPress={() => selectTeam(t.id)}
                        icon={<TeamDot color={t.color} size={10} />}
                        label={t.name}
                        trailing={
                          <View style={styles.viewOnly}>
                            <VisibilityIcon isPublic size={13} />
                            <Text style={[TYPE.meta, { color: theme.textTertiary }]}>View only</Text>
                          </View>
                        }
                        count={t.open}
                      />
                    ))}
                  </View>
                ) : null}

                {nav.projects.total > 0 ? (
                  <View style={styles.group}>
                    <SectionHeading>
                      {nav.projects.scopeLabel ? `Projects · ${nav.projects.scopeLabel}` : "Projects"}
                    </SectionHeading>
                    {nav.projects.items.map(({ project, open, teamName }) => (
                      <DrawerRow
                        key={project.id}
                        active={pathname === `/project/${project.id}`}
                        onPress={() => {
                          haptics.light();
                          close();
                          router.push(`/project/${project.id}`);
                        }}
                        icon={<ProjectDot color={project.color} size={10} />}
                        label={project.name}
                        trailing={
                          teamName ? (
                            <Text numberOfLines={1} style={[TYPE.meta, { color: theme.textTertiary }]}>
                              {teamName}
                            </Text>
                          ) : undefined
                        }
                        count={open}
                      />
                    ))}
                    <DrawerRow
                      quiet
                      active={onProjects}
                      onPress={() => {
                        haptics.light();
                        close();
                        router.navigate("/(tabs)/projects");
                      }}
                      icon={<Icon name="Folder" size={20} color={theme.textSecondary} />}
                      label="All projects"
                      count={nav.projects.total > 5 ? nav.projects.total : undefined}
                    />
                  </View>
                ) : null}

                <View style={[styles.group, styles.tasksGroup, { borderTopColor: theme.borderHairline }]}>
                  <View style={styles.tasksHead}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: !tasksCollapsed }}
                      onPress={toggleTasks}
                      style={({ pressed }) => [styles.tasksToggle, pressed && { backgroundColor: theme.bgActive }]}
                    >
                      <Text style={[TYPE.sectionHeader, { color: theme.textTertiary }]}>Personal Tasks</Text>
                      <View style={{ transform: [{ rotate: tasksCollapsed ? "-90deg" : "0deg" }] }}>
                        <Icon name="ChevronDown" size={14} color={theme.textTertiary} />
                      </View>
                      {tasksCollapsed && tasks.counts.all > 0 ? (
                        <Text style={[TYPE.meta, styles.collapsedCount, { color: theme.textTertiary }]}>
                          {tasks.counts.all}
                        </Text>
                      ) : null}
                    </Pressable>
                    {tasksCollapsed && tasks.counts.today > 0 ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${tasks.counts.today} today: open Today`}
                        hitSlop={6}
                        onPress={() => selectTaskView("today")}
                        style={[
                          styles.todayPill,
                          { backgroundColor: tint(orange, taskActive("today") ? 0.24 : 0.14) },
                          taskActive("today") && { borderWidth: 1, borderColor: tint(orange, 0.45) },
                        ]}
                      >
                        <Text style={[styles.todayPillText, { color: orange }]}>{tasks.counts.today} today</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {!tasksCollapsed ? (
                    <View style={styles.group} accessibilityLabel="Personal tasks">
                      {PERSONAL_LISTS.map((item) => (
                        <DrawerRow
                          key={item.kind}
                          active={taskActive(item.kind)}
                          onPress={() => selectTaskView(item.kind)}
                          icon={<Icon name={item.icon} size={20} color={theme.palette[item.tint]} />}
                          label={item.label}
                          count={tasks.counts[item.kind]}
                        />
                      ))}
                      <DrawerRow
                        active={taskActive("all")}
                        onPress={() => selectTaskView("all")}
                        icon={<Icon name="Layers" size={20} color={theme.palette.indigo} />}
                        label="All tasks"
                        count={tasks.counts.all}
                      />
                      {personalProjects.map((p) => (
                        <DrawerRow
                          key={p.id}
                          active={taskActive(`project:${p.id}`)}
                          onPress={() => selectTaskView(`project:${p.id}`)}
                          icon={<ProjectDot color={p.color} size={10} />}
                          label={p.name}
                          count={tasks.projectCounts.get(p.id)}
                        />
                      ))}
                    </View>
                  ) : null}
                </View>

                {savedViews.length > 0 ? (
                  <View style={styles.group}>
                    <SectionHeading>Smart Views</SectionHeading>
                    {savedViews.map((v) => (
                      <DrawerRow
                        key={v.id}
                        active={taskActive(`view:${v.id}`)}
                        onPress={() => selectTaskView(`view:${v.id}`)}
                        icon={<Icon name="Filter" size={20} color={themedColor(v.color, theme)} />}
                        label={v.name}
                      />
                    ))}
                  </View>
                ) : null}
              </ScrollView>

              <View style={[styles.footer, { borderTopColor: theme.borderHairline }]}>
                {trayOpen ? (
                  <ScrollView style={styles.tray} showsVerticalScrollIndicator={false}>
                    {user
                      ? accountList.map((a) => {
                          const active = a.email.toLowerCase() === user.email.toLowerCase();
                          return (
                            <Pressable
                              key={a.email}
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              onPress={() => {
                                if (active) return;
                                haptics.light();
                                close();
                                switchAccount(a.email).catch((err) =>
                                  Alert.alert("Couldn't switch account", err instanceof Error ? err.message : "Try again.")
                                );
                              }}
                              style={({ pressed }) => [styles.accountRow, pressed && { backgroundColor: theme.bgActive }]}
                            >
                              <Avatar name={a.name} email={a.email} picture={a.picture} size={28} />
                              <View style={styles.flex1}>
                                <Text numberOfLines={1} style={[styles.accountName, { color: theme.textPrimary }]}>
                                  {a.name ?? a.email.split("@")[0]}
                                </Text>
                                <Text numberOfLines={1} style={[styles.accountSub, { color: theme.textTertiary }]}>
                                  {a.email}
                                </Text>
                              </View>
                              {active ? <Icon name="Check" size={16} color={theme.focusRing} /> : null}
                            </Pressable>
                          );
                        })
                      : null}
                    {user ? (
                      <DrawerRow
                        quiet
                        onPress={() => {
                          close();
                          signInWithGoogle(true).catch((err) =>
                            Alert.alert("Couldn't add account", err instanceof Error ? err.message : "Try again.")
                          );
                        }}
                        icon={<Icon name="UserPlus" size={18} color={theme.textSecondary} />}
                        label="Add account"
                      />
                    ) : null}
                    <DrawerRow
                      quiet
                      active={inTrash}
                      onPress={() => selectTaskView("trash")}
                      icon={<Icon name="Trash2" size={18} color={theme.textSecondary} />}
                      label="Trash"
                    />
                    <DrawerRow
                      quiet
                      onPress={() => {
                        haptics.light();
                        close();
                        router.push("/settings");
                      }}
                      icon={<Icon name="Settings" size={18} color={theme.textSecondary} />}
                      label="Settings & MCP"
                    />
                    <DrawerRow
                      quiet
                      onPress={() => void checkForUpdates()}
                      icon={<Icon name="RefreshCw" size={18} color={theme.textSecondary} />}
                      label="Check for updates"
                      trailing={
                        updateStatus ? (
                          <Text style={[TYPE.meta, { color: theme.textTertiary }]}>{updateStatus}</Text>
                        ) : undefined
                      }
                    />
                    <DrawerRow
                      quiet
                      onPress={() => confirmSignOut(false)}
                      icon={<Icon name="LogOut" size={18} color={theme.textSecondary} />}
                      label={accountList.length > 1 && user ? `Sign out of ${displayName}` : "Sign out"}
                    />
                    {accountList.length > 1 ? (
                      <DrawerRow
                        quiet
                        onPress={() => confirmSignOut(true)}
                        icon={<Icon name="LogOut" size={18} color={theme.textSecondary} />}
                        label="Sign out of all accounts"
                      />
                    ) : null}
                  </ScrollView>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: trayOpen }}
                  onPress={() => {
                    haptics.light();
                    setTrayOpen((v) => !v);
                  }}
                  style={({ pressed }) => [styles.footerToggle, pressed && { backgroundColor: theme.bgActive }]}
                >
                  {user ? (
                    <Avatar name={user.name} email={user.email} picture={user.picture} size={28} />
                  ) : (
                    <View style={[styles.footerIcon, { backgroundColor: theme.bgHover }]}>
                      <Icon name="Settings" size={16} color={theme.textSecondary} />
                    </View>
                  )}
                  <View style={styles.flex1}>
                    <Text numberOfLines={1} style={[styles.accountName, { color: theme.textPrimary }]}>
                      {displayName}
                    </Text>
                    <View style={styles.footerSubRow}>
                      {inTrash ? <View style={[styles.trashDot, { backgroundColor: theme.focusRing }]} /> : null}
                      <Text numberOfLines={1} style={[styles.accountSub, { color: theme.textTertiary }]}>
                        {inTrash ? "Viewing Trash" : nav.teamSummary || "Account & settings"}
                      </Text>
                    </View>
                  </View>
                  <View style={{ transform: [{ rotate: trayOpen ? "0deg" : "180deg" }] }}>
                    <Icon name="ChevronDown" size={16} color={theme.textTertiary} />
                  </View>
                </Pressable>
              </View>
            </Glass>
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  const { theme } = useOrbitTheme();
  return (
    <View style={styles.sectionHead}>
      <Text style={[TYPE.sectionHeader, { color: theme.textTertiary }]}>{children}</Text>
    </View>
  );
}

/** Web `DrawerRow`: 44 tall, 20px icon slot, label, muted trailing text and count. */
function DrawerRow({
  icon,
  label,
  count,
  trailing,
  active,
  quiet,
  onPress,
}: {
  icon: React.ReactNode;
  label: string;
  count?: number;
  trailing?: React.ReactNode;
  active?: boolean;
  quiet?: boolean;
  onPress: () => void;
}) {
  const { theme } = useOrbitTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(active) }}
      onPress={onPress}
      style={({ pressed }) => [styles.row, (active || pressed) && { backgroundColor: theme.bgActive }]}
    >
      <View style={styles.rowIcon}>{icon}</View>
      <Text
        numberOfLines={1}
        style={[TYPE.navItem, styles.flex1, { color: quiet ? theme.textSecondary : theme.textPrimary }]}
      >
        {label}
      </Text>
      {trailing}
      {count !== undefined && count > 0 ? (
        <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>{count}</Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex1: { flex: 1, minWidth: 0 },
  tabular: { fontVariant: ["tabular-nums"] },
  panelHost: { position: "absolute", top: 0, bottom: 0, left: 0 },
  panelShape: { borderBottomRightRadius: 22 },
  panel: { flex: 1 },
  header: {
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 16,
    paddingRight: 8,
  },
  brand: { flexDirection: "row", alignItems: "center", gap: 10 },
  logo: { width: 26, height: 26 },
  brandName: { fontSize: 19, fontWeight: "600", letterSpacing: -0.42 },
  scroll: { paddingHorizontal: 8, paddingBottom: 12, gap: 16 },
  search: {
    height: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    borderRadius: 11,
    borderWidth: 1,
  },
  searchText: { fontSize: 15 },
  group: { gap: 2 },
  sectionHead: { height: 36, justifyContent: "center", paddingLeft: 12 },
  viewOnly: { flexDirection: "row", alignItems: "center", gap: 6 },
  tasksGroup: { paddingTop: 12, borderTopWidth: 1 },
  tasksHead: { height: 36, flexDirection: "row", alignItems: "center", gap: 6, paddingRight: 4 },
  tasksToggle: {
    flex: 1,
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 12,
    paddingRight: 4,
    borderRadius: 9,
  },
  collapsedCount: { marginLeft: "auto", fontVariant: ["tabular-nums"] },
  todayPill: { height: 22, paddingHorizontal: 8, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  todayPillText: { fontSize: 12.5, fontWeight: "500", fontVariant: ["tabular-nums"] },
  row: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: 11,
  },
  rowIcon: { width: 20, alignItems: "center", justifyContent: "center" },
  footer: { paddingHorizontal: 8, paddingTop: 6, paddingBottom: 4, borderTopWidth: 1 },
  tray: { maxHeight: 360, marginBottom: 6 },
  accountRow: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: 11,
  },
  accountName: { fontSize: 15, lineHeight: 19, fontWeight: "500" },
  accountSub: { fontSize: 12, lineHeight: 15, flexShrink: 1 },
  footerToggle: {
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: 11,
  },
  footerIcon: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  footerSubRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  trashDot: { width: 6, height: 6, borderRadius: 3 },
});
