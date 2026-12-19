import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  REPORT_STATUS_LABELS,
  addDays,
  canEditReport,
  getLocalToday,
  type Task,
} from "@orbit/shared";
import { OrbitHeader } from "../../src/components/OrbitHeader";
import { SwipeableRow } from "../../src/components/SwipeableRow";
import { useBootstrap, useOrbitMutations, useReports } from "../../src/hooks/useOrbitData";
import { api } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth";
import { haptics } from "../../src/lib/haptics";
import { useWorkspace, type PersonalTaskView } from "../../src/lib/workspaceContext";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { RADII, priorityColor, statusColor } from "../../src/theme/tokens";

const VIEW_PILLS: Array<{ key: PersonalTaskView; label: string }> = [
  { key: "my-work", label: "My Work" },
  { key: "today", label: "Today" },
  { key: "inbox", label: "Inbox" },
  { key: "upcoming", label: "Upcoming" },
  { key: "waiting", label: "Waiting" },
  { key: "completed", label: "Completed" },
  { key: "trash", label: "Trash" },
];

export default function MyWorkScreen() {
  const router = useRouter();
  const { theme } = useOrbitTheme();
  const { user } = useAuth();
  const { taskView, setTaskView, setQuickCaptureOpen, setScreenContext } = useWorkspace();
  const { data: bootstrap, isLoading, isRefetching, refetch } = useBootstrap();
  const { data: reportsData, refetch: refetchReports } = useReports();
  const { toggleCompleteTask, updateTask, deleteTask, restoreTask, updateReport, invalidateAll } =
    useOrbitMutations();
  const [sortingAi, setSortingAi] = useState(false);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [undoToast, setUndoToast] = useState<{ label: string; undo: () => void } | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showUndo = useCallback((label: string, undo: () => void) => {
    setUndoToast({ label, undo });
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => setUndoToast(null), 5000);
  }, []);

  const today = getLocalToday();
  const tomorrow = addDays(today, 1);

  useFocusEffect(
    useCallback(() => {
      setScreenContext({});
    }, [setScreenContext])
  );

  const projectMap = useMemo(() => {
    const map = new Map<string, { name: string; color: string }>();
    for (const p of bootstrap?.projects ?? []) map.set(p.id, p);
    return map;
  }, [bootstrap?.projects]);

  const assignedReports = useMemo(() => {
    const email = user?.email?.toLowerCase();
    if (!email) return [];
    return (reportsData?.reports ?? []).filter(
      (r) => r.status !== "done" && r.owners.some((o) => o.toLowerCase() === email)
    );
  }, [reportsData?.reports, user?.email]);

  const reportProjectMap = useMemo(() => {
    const map = new Map<string, { teamId?: string | null }>();
    for (const p of reportsData?.projects ?? []) map.set(p.id, p);
    return map;
  }, [reportsData?.projects]);

  const categories = bootstrap?.categories ?? [];

  const filteredTasks = useMemo(() => {
    // Exclude subtasks from top-level task rows to match Orbit web.
    const tasks = (bootstrap?.tasks ?? []).filter((t) => !t.parentTaskId);
    const byCategory = (t: Task) => !selectedCategoryId || t.categoryId === selectedCategoryId;

    if (taskView.startsWith("project:")) {
      const pid = taskView.slice("project:".length);
      return tasks.filter((t) => !t.deletedAt && t.status !== "completed" && t.projectId === pid && byCategory(t));
    }
    switch (taskView) {
      case "my-work":
      case "today":
        return tasks.filter(
          (t) =>
            !t.deletedAt &&
            t.status === "open" &&
            t.scheduledDate !== null &&
            t.scheduledDate <= today &&
            byCategory(t)
        );
      case "inbox":
        return tasks.filter(
          (t) => !t.deletedAt && t.status === "open" && !t.projectId && !t.scheduledDate && byCategory(t)
        );
      case "upcoming":
        return tasks
          .filter((t) => !t.deletedAt && t.status === "open" && t.scheduledDate && t.scheduledDate > today && byCategory(t))
          .sort((a, b) => (a.scheduledDate ?? "").localeCompare(b.scheduledDate ?? ""));
      case "waiting":
        return tasks.filter((t) => !t.deletedAt && t.status === "waiting" && byCategory(t));
      case "completed":
        return tasks
          .filter((t) => !t.deletedAt && t.status === "completed")
          .sort((a, b) => (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt));
      case "trash":
        return tasks.filter((t) => Boolean(t.deletedAt));
      default:
        return tasks.filter((t) => !t.deletedAt && t.status === "open" && byCategory(t));
    }
  }, [bootstrap?.tasks, taskView, today, selectedCategoryId]);

  const overdueTasks = useMemo(
    () =>
      taskView === "today" || taskView === "my-work"
        ? filteredTasks.filter((t) => t.scheduledDate !== null && t.scheduledDate < today)
        : [],
    [filteredTasks, taskView, today]
  );

  const nonOverdueTasks = useMemo(
    () =>
      taskView === "today" || taskView === "my-work"
        ? filteredTasks.filter((t) => t.scheduledDate === null || t.scheduledDate >= today)
        : filteredTasks,
    [filteredTasks, taskView, today]
  );

  const headerTitle = useMemo(() => {
    if (taskView.startsWith("project:")) {
      const pid = taskView.slice("project:".length);
      return projectMap.get(pid)?.name ?? "List";
    }
    return VIEW_PILLS.find((v) => v.key === taskView)?.label ?? "My Work";
  }, [taskView, projectMap]);

  const handleAiSort = async () => {
    setSortingAi(true);
    try {
      const res =
        (bootstrap?.categories.length ?? 0) === 0
          ? await api.suggestCategories()
          : await api.sortCategories();
      invalidateAll();
      Alert.alert("Sorted", `Categorized ${res.sorted} open tasks.`);
    } catch (err) {
      Alert.alert("AI Sort failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setSortingAi(false);
    }
  };

  const renderTaskRow = (task: Task) => {
    const isCompleted = task.status === "completed";
    const isTrashed = Boolean(task.deletedAt);
    const proj = task.projectId ? projectMap.get(task.projectId) : null;
    const isOverdue = !isCompleted && task.scheduledDate && task.scheduledDate < today;

    return (
      <SwipeableRow
        key={task.id}
        borderRadius={RADII.row}
        leftAction={
          isTrashed
            ? {
                label: "Restore",
                icon: "refresh",
                color: theme.statusSuccess,
                onTrigger: () => restoreTask.mutate(task.id),
              }
            : {
                label: isCompleted ? "Reopen" : "Complete",
                icon: isCompleted ? "arrow-undo" : "checkmark-circle",
                color: isCompleted ? theme.palette.orange : theme.statusSuccess,
                onTrigger: () => {
                  toggleCompleteTask.mutate({ id: task.id, completed: isCompleted });
                  showUndo(isCompleted ? "Reopened task" : "Completed task", () =>
                    toggleCompleteTask.mutate({ id: task.id, completed: !isCompleted })
                  );
                },
              }
        }
        rightAction={
          isTrashed
            ? undefined
            : isCompleted || task.scheduledDate === tomorrow
              ? {
                  label: "Trash",
                  icon: "trash-outline",
                  color: theme.p1Urgent,
                  onTrigger: () => {
                    deleteTask.mutate(task.id);
                    showUndo("Moved to Trash", () => restoreTask.mutate(task.id));
                  },
                }
              : {
                  label: "Tomorrow",
                  icon: "calendar-outline",
                  color: theme.focusRing,
                  onTrigger: () => {
                    haptics.light();
                    const prevDate = task.scheduledDate;
                    updateTask.mutate({
                      id: task.id,
                      patch: { scheduledDate: tomorrow, version: task.version },
                    });
                    showUndo("Rescheduled to Tomorrow", () =>
                      updateTask.mutate({
                        id: task.id,
                        patch: { scheduledDate: prevDate },
                      })
                    );
                  },
                }
        }
      >
        <Pressable
          onPress={() => router.push(`/task/${task.id}`)}
          style={({ pressed }) => [
            styles.taskRow,
            {
              backgroundColor: theme.bgSurface,
              borderColor: theme.borderHairline,
              opacity: pressed ? 0.88 : 1,
            },
          ]}
        >
          <Pressable
            hitSlop={10}
            onPress={() => {
              if (isTrashed) {
                restoreTask.mutate(task.id);
              } else {
                toggleCompleteTask.mutate({ id: task.id, completed: isCompleted });
              }
            }}
            style={[
              styles.checkbox,
              {
                borderColor: isCompleted
                  ? theme.statusSuccess
                  : priorityColor(task.priority, theme),
                backgroundColor: isCompleted ? theme.statusSuccess : "transparent",
              },
            ]}
          >
            {isCompleted ? (
              <Ionicons name="checkmark" size={14} color="#FFFFFF" />
            ) : isTrashed ? (
              <Ionicons name="refresh" size={12} color={theme.textSecondary} />
            ) : null}
          </Pressable>

          <View style={styles.taskBody}>
            <Text
              numberOfLines={2}
              style={[
                styles.taskTitle,
                {
                  color: isCompleted ? theme.textSecondary : theme.textPrimary,
                  textDecorationLine: isCompleted ? "line-through" : "none",
                },
              ]}
            >
              {task.title}
            </Text>
            <View style={styles.taskMeta}>
              {task.scheduledDate ? (
                <Text
                  style={[
                    styles.metaText,
                    { color: isOverdue ? theme.p1Urgent : theme.textSecondary },
                  ]}
                >
                  {task.scheduledDate === today ? "Today" : task.scheduledDate}
                  {task.scheduledTime ? ` ${task.scheduledTime}` : ""}
                </Text>
              ) : null}
              {proj ? (
                <View style={styles.projInline}>
                  <View style={[styles.dot, { backgroundColor: proj.color }]} />
                  <Text style={[styles.metaText, { color: theme.textSecondary }]}>{proj.name}</Text>
                </View>
              ) : null}
              {task.pages.length > 0 ? (
                <Text style={[styles.metaText, { color: theme.textTertiary }]}>
                  +{task.pages.length} tab{task.pages.length > 1 ? "s" : ""}
                </Text>
              ) : null}
            </View>
          </View>
        </Pressable>
      </SwipeableRow>
    );
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.bgCanvas }]}>
      <OrbitHeader
        title={headerTitle}
        subtitle={`${filteredTasks.length} tasks`}
        onAddPress={() => setQuickCaptureOpen(true)}
        addLabel="Quick capture task"
        rightSlot={
          <Pressable
            accessibilityLabel="AI sort tasks"
            disabled={sortingAi}
            onPress={handleAiSort}
            style={styles.aiBtn}
          >
            {sortingAi ? (
              <ActivityIndicator size="small" color={theme.focusRing} />
            ) : (
              <Ionicons name="sparkles-outline" size={18} color={theme.textSecondary} />
            )}
          </Pressable>
        }
      />

      <View style={[styles.pillsWrap, { borderBottomColor: theme.borderHairline }]}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.pillsRow}
        >
          {VIEW_PILLS.map((v) => {
            const active = taskView === v.key;
            return (
              <Pressable
                key={v.key}
                onPress={() => setTaskView(v.key)}
                style={[
                  styles.pill,
                  {
                    backgroundColor: active ? theme.accentPrimary : theme.bgSurface,
                    borderColor: active ? theme.accentPrimary : theme.borderHairline,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.pillText,
                    { color: active ? theme.accentContrast : theme.textSecondary },
                  ]}
                >
                  {v.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {categories.length > 0 && taskView !== "completed" && taskView !== "trash" ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.catRow}
        >
          <Pressable
            onPress={() => setSelectedCategoryId(null)}
            style={[
              styles.catChip,
              {
                backgroundColor: !selectedCategoryId ? theme.bgActive : theme.bgSurface,
                borderColor: theme.borderHairline,
              },
            ]}
          >
            <Text style={[styles.catText, { color: theme.textPrimary }]}>All</Text>
          </Pressable>
          {categories.map((cat) => {
            const active = selectedCategoryId === cat.id;
            return (
              <Pressable
                key={cat.id}
                onPress={() => setSelectedCategoryId(active ? null : cat.id)}
                style={[
                  styles.catChip,
                  {
                    backgroundColor: active ? theme.bgActive : theme.bgSurface,
                    borderColor: active ? cat.color : theme.borderHairline,
                  },
                ]}
              >
                <View style={[styles.dot, { backgroundColor: cat.color }]} />
                <Text style={[styles.catText, { color: theme.textPrimary }]}>{cat.name}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {isLoading && !bootstrap ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.textSecondary} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={isRefetching}
              onRefresh={() => {
                refetch();
                refetchReports();
              }}
              tintColor={theme.textSecondary}
            />
          }
        >
          {taskView === "my-work" && assignedReports.length > 0 ? (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>
                Assigned To Me ({assignedReports.length})
              </Text>
              {assignedReports.map((r) => {
                const nextStatus = r.status === "new" ? "in_progress" : "done";
                const editable = canEditReport(
                  reportsData?.viewer,
                  r,
                  reportProjectMap,
                  reportsData?.teams?.length ?? 0
                );
                const row = (
                  <Pressable
                    onPress={() => router.push(`/report/${r.id}`)}
                    style={[
                      styles.reportRow,
                      { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
                    ]}
                  >
                    <Text style={[styles.reportNum, { color: theme.textTertiary }]}>#{r.number}</Text>
                    <Text numberOfLines={1} style={[styles.reportTitle, { color: theme.textPrimary }]}>
                      {r.title}
                    </Text>
                    <Text style={[styles.reportStatus, { color: statusColor(r.status, theme) }]}>
                      {REPORT_STATUS_LABELS[r.status]}
                    </Text>
                  </Pressable>
                );
                if (!editable) return <View key={r.id}>{row}</View>;
                return (
                  <SwipeableRow
                    key={r.id}
                    borderRadius={RADII.row}
                    leftAction={{
                      label: REPORT_STATUS_LABELS[nextStatus],
                      icon: nextStatus === "done" ? "checkmark-circle" : "arrow-forward-circle",
                      color: statusColor(nextStatus, theme),
                      onTrigger: () => {
                        haptics.success();
                        updateReport.mutate({ id: r.id, patch: { status: nextStatus } });
                      },
                    }}
                  >
                    {row}
                  </SwipeableRow>
                );
              })}
            </View>
          ) : null}

          {overdueTasks.length > 0 ? (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.p1Urgent }]}>
                Overdue ({overdueTasks.length})
              </Text>
              {overdueTasks.map(renderTaskRow)}
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>
              {taskView === "my-work" || taskView === "today" ? "Today" : headerTitle}
            </Text>
            {nonOverdueTasks.length > 0 ? (
              nonOverdueTasks.map(renderTaskRow)
            ) : overdueTasks.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="sunny-outline" size={30} color={theme.textTertiary} />
                <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                  Nothing here right now. Tap + or hold the Voice Orb to add a task.
                </Text>
              </View>
            ) : null}
          </View>
        </ScrollView>
      )}

      {undoToast ? (
        <View
          style={[
            styles.undoToast,
            { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong },
          ]}
        >
          <Text style={[styles.undoLabel, { color: theme.textPrimary }]}>{undoToast.label}</Text>
          <Pressable
            onPress={() => {
              undoToast.undo();
              setUndoToast(null);
            }}
            hitSlop={8}
          >
            <Text style={{ color: theme.focusRing, fontWeight: "700", fontSize: 13 }}>Undo</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  aiBtn: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  pillsWrap: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8 },
  pillsRow: { paddingHorizontal: 14, gap: 7 },
  pill: {
    height: 30,
    paddingHorizontal: 13,
    borderRadius: RADII.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  pillText: { fontSize: 12, fontWeight: "600" },
  catRow: { paddingHorizontal: 14, paddingTop: 8, gap: 6 },
  catChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  catText: { fontSize: 12, fontWeight: "500" },
  undoToast: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 94,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  undoLabel: { fontSize: 13, fontWeight: "600" },
  content: { padding: 14, gap: 20, paddingBottom: 112 },
  section: { gap: 8 },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    paddingHorizontal: 2,
  },
  reportRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 12,
    borderRadius: RADII.row,
    borderWidth: StyleSheet.hairlineWidth,
  },
  reportNum: { fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  reportTitle: { flex: 1, fontSize: 14, fontWeight: "500" },
  reportStatus: { fontSize: 11, fontWeight: "600" },
  taskRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingHorizontal: 13,
    paddingVertical: 12,
    borderRadius: RADII.row,
    borderWidth: StyleSheet.hairlineWidth,
  },
  checkbox: {
    width: 21,
    height: 21,
    borderRadius: RADII.checkbox,
    borderWidth: 1.8,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  taskBody: { flex: 1, gap: 4 },
  taskTitle: { fontSize: 15, fontWeight: "500", lineHeight: 20 },
  taskMeta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 },
  metaText: { fontSize: 12 },
  projInline: { flexDirection: "row", alignItems: "center", gap: 5 },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  emptyBox: { alignItems: "center", justifyContent: "center", paddingVertical: 40, gap: 10 },
  emptyText: { fontSize: 13, textAlign: "center", maxWidth: 260, lineHeight: 19 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
