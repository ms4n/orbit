import React, { useCallback, useMemo } from "react";
import { ActivityIndicator, Alert, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import {
  REPORT_STATUS_LABELS,
  canEditReport,
  isReadOnlyTeamBoard,
  reportProjectIds,
  type ReportStatus,
} from "@orbit/shared";
import { SwipeableRow } from "../../src/components/SwipeableRow";
import { useOrbitMutations, useReports } from "../../src/hooks/useOrbitData";
import { haptics } from "../../src/lib/haptics";
import { useWorkspace } from "../../src/lib/workspaceContext";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { RADII, statusColor } from "../../src/theme/tokens";

export default function ProjectWorkspaceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useOrbitTheme();
  const { openNewReport, setScreenContext, pinnedProjectIds, togglePinProject } = useWorkspace();
  const { data, isLoading, isRefetching, refetch } = useReports();
  const { updateReport, updateReportProject } = useOrbitMutations();

  const teams = data?.teams ?? [];
  const viewer = data?.viewer;

  const projectMap = useMemo(() => {
    const map = new Map<string, { teamId?: string | null }>();
    for (const p of data?.projects ?? []) map.set(p.id, p);
    return map;
  }, [data?.projects]);

  const project = useMemo(
    () => (data?.projects ?? []).find((p) => p.id === id) ?? null,
    [data?.projects, id]
  );

  const owningTeam = useMemo(
    () => (project?.teamId ? teams.find((t) => t.id === project.teamId) ?? null : null),
    [project?.teamId, teams]
  );

  const readOnly = isReadOnlyTeamBoard(viewer, owningTeam);

  useFocusEffect(
    useCallback(() => {
      if (project) setScreenContext({ reportProjectId: project.id });
    }, [project, setScreenContext])
  );

  const items = useMemo(
    () => (data?.reports ?? []).filter((r) => id && reportProjectIds(r).includes(id)),
    [data?.reports, id]
  );

  if (!project) {
    return (
      <View style={[styles.screen, { backgroundColor: theme.bgCanvas }]}>
        <View
          style={[
            styles.header,
            { paddingTop: insets.top + 8, borderBottomColor: theme.borderHairline },
          ]}
        >
          <Pressable onPress={() => router.back()} hitSlop={10} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={22} color={theme.textPrimary} />
          </Pressable>
          <Text style={[styles.title, { color: theme.textPrimary }]}>Project</Text>
        </View>
        <View style={styles.center}>
          {isLoading ? (
            <ActivityIndicator color={theme.textSecondary} />
          ) : (
            <Text style={{ color: theme.textSecondary }}>Project not found.</Text>
          )}
        </View>
      </View>
    );
  }

  const pinned = pinnedProjectIds.includes(project.id);

  const handleTogglePublic = () => {
    if (readOnly) return;
    if (!project.isPublic) {
      Alert.alert(
        "Make project public?",
        `Reports in "${project.name}" (unless individually hidden) will become visible on the public notice board.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Make Public",
            onPress: () =>
              updateReportProject.mutate({ id: project.id, patch: { isPublic: true } }),
          },
        ]
      );
    } else {
      updateReportProject.mutate({ id: project.id, patch: { isPublic: false } });
    }
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.bgCanvas }]}>
      <View
        style={[
          styles.header,
          { paddingTop: insets.top + 8, borderBottomColor: theme.borderHairline },
        ]}
      >
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={theme.textPrimary} />
        </Pressable>
        <View style={[styles.dot, { backgroundColor: project.color }]} />
        <Text numberOfLines={1} style={[styles.title, { color: theme.textPrimary }]}>
          {project.name}
        </Text>
        {!readOnly ? (
          <Pressable hitSlop={8} onPress={handleTogglePublic} style={styles.iconBtn}>
            <Ionicons
              name="globe-outline"
              size={18}
              color={project.isPublic ? theme.statusSuccess : theme.p1Urgent}
            />
          </Pressable>
        ) : null}
        <Pressable hitSlop={8} onPress={() => togglePinProject(project.id)} style={styles.iconBtn}>
          <Ionicons
            name={pinned ? "pin" : "pin-outline"}
            size={18}
            color={pinned ? theme.textPrimary : theme.textTertiary}
          />
        </Pressable>
        {!readOnly ? (
          <Pressable
            onPress={() => openNewReport(project.id)}
            style={[styles.addBtn, { backgroundColor: theme.accentSoft }]}
          >
            <Ionicons name="add" size={20} color={theme.textPrimary} />
          </Pressable>
        ) : null}
      </View>

      <FlashList
        data={items}
        keyExtractor={(r) => r.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => {
              void refetch();
            }}
            tintColor={theme.textSecondary}
          />
        }
        renderItem={({ item }) => {
          const nextStatus: ReportStatus =
            item.status === "new" ? "in_progress" : item.status === "in_progress" ? "done" : "new";
          const editable = canEditReport(viewer, item, projectMap, teams.length);
          const rowContent = (
            <Pressable
              onPress={() => router.push(`/report/${item.id}`)}
              style={[
                styles.row,
                { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
              ]}
            >
              <Text style={[styles.num, { color: theme.textTertiary }]}>#{item.number}</Text>
              <Text numberOfLines={2} style={[styles.rowTitle, { color: theme.textPrimary }]}>
                {item.title}
              </Text>
              <Text style={[styles.status, { color: statusColor(item.status, theme) }]}>
                {REPORT_STATUS_LABELS[item.status]}
              </Text>
            </Pressable>
          );

          if (!editable) return <View style={styles.rowSlot}>{rowContent}</View>;

          return (
            <View style={styles.rowSlot}>
              <SwipeableRow
                borderRadius={RADII.row}
                leftAction={{
                  label: REPORT_STATUS_LABELS[nextStatus],
                  icon: nextStatus === "done" ? "checkmark-circle" : "arrow-forward-circle",
                  color: statusColor(nextStatus, theme),
                  onTrigger: () => {
                    haptics.success();
                    updateReport.mutate({ id: item.id, patch: { status: nextStatus } });
                  },
                }}
              >
                {rowContent}
              </SwipeableRow>
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.center}>
            <Text style={{ color: theme.textSecondary }}>
              No reports in {project.name} yet.
            </Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  iconBtn: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  addBtn: {
    width: 34,
    height: 34,
    borderRadius: RADII.control,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  title: { flex: 1, fontSize: 17, fontWeight: "600" },
  list: { padding: 14 },
  rowSlot: { marginBottom: 9 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 13,
    borderRadius: RADII.row,
    borderWidth: StyleSheet.hairlineWidth,
  },
  num: { fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  rowTitle: { flex: 1, fontSize: 14, fontWeight: "500" },
  status: { fontSize: 11, fontWeight: "600" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
});
