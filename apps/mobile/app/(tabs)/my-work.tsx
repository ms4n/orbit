import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  REPORT_STATUS_LABELS,
  addDays,
  classifyUpcomingBucket,
  evaluateFilterAst,
  formatFriendlyDate,
  formatLocalDate,
  getLocalToday,
  isOverdue,
  isWithinNext48Hours,
  type Category,
  type Report,
  type ReportStatus,
  type Task,
} from "@orbit/shared";
import { BoardGlyph, CalendarGlyph, Icon, ListGlyph, type IconName } from "../../src/components/icons/Icon";
import { InlineAddTask, TaskRow, softTint, type TaskRowActions } from "../../src/components/TaskRow";
import {
  Badge,
  BottomSheet,
  Button,
  Checkbox,
  EmptyNote,
  Glass,
  IconButton,
  MobileHeader,
  PrimaryIconButton,
  ProgressRing,
  ProjectDot,
  Segmented,
  TeamDot,
} from "../../src/components/ui";
import { useBootstrap, useOrbitMutations, useReports } from "../../src/hooks/useOrbitData";
import { api } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth";
import { haptics } from "../../src/lib/haptics";
import { TYPE_META } from "../../src/lib/reportMeta";
import { useWorkspace, type PersonalTaskView } from "../../src/lib/workspaceContext";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { TYPE, themedColor, type OrbitTheme } from "../../src/theme/tokens";

type PaletteKey = keyof OrbitTheme["palette"];
type ListMode = "list" | "board" | "calendar";
type CategoryPick = string | null | "none";

/** Web `PERSONAL_LISTS`: the four system lists and their tinted icons. */
const PERSONAL_LISTS: { key: PersonalTaskView; label: string; icon: IconName; color: PaletteKey }[] = [
  { key: "inbox", label: "Inbox", icon: "Inbox", color: "blue" },
  { key: "today", label: "Today", icon: "SunMedium", color: "orange" },
  { key: "upcoming", label: "Upcoming", icon: "Calendar", color: "red" },
  { key: "waiting", label: "Waiting", icon: "Clock", color: "purple" },
];

const VIEW_TITLES: Record<string, string> = {
  all: "All tasks",
  today: "Today",
  inbox: "Inbox",
  upcoming: "Upcoming",
  waiting: "Waiting",
  completed: "Completed",
  trash: "Trash",
};

const EMPTY_COPY: Record<string, string> = {
  inbox: "Inbox zero.",
  today: "All clear for today.",
  upcoming: "Nothing scheduled ahead.",
  waiting: "Nothing waiting on others.",
  all: "No open tasks anywhere.",
  completed: "No completed tasks yet.",
  trash: "Trash is empty.",
};

interface TaskSection {
  id: string;
  label: string;
  tasks: Task[];
  color?: string;
  urgent?: boolean;
  impliedDate?: string;
}

function countFor(view: PersonalTaskView, tasks: Task[], today: string): number {
  const live = tasks.filter((t) => !t.deletedAt && !t.parentTaskId);
  switch (view) {
    case "inbox":
      return live.filter((t) => t.status === "open" && !t.projectId && !t.scheduledDate).length;
    case "today":
      return live.filter((t) => t.status === "open" && t.scheduledDate !== null && t.scheduledDate <= today).length;
    case "upcoming":
      return live.filter((t) => t.status === "open" && t.scheduledDate !== null && t.scheduledDate > today).length;
    case "waiting":
      return live.filter((t) => t.status === "waiting").length;
    default:
      return live.filter((t) => t.status !== "completed").length;
  }
}

export default function MyWorkScreen() {
  const { theme } = useOrbitTheme();
  const { taskView, setScreenContext } = useWorkspace();

  useFocusEffect(
    useCallback(() => {
      setScreenContext({});
    }, [setScreenContext])
  );

  return (
    <View style={[styles.screen, { backgroundColor: theme.bgSurface }]}>
      {taskView === "my-work" ? <MyWorkView /> : <TaskListView />}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* My Work (web MyWorkView)                                             */
/* ------------------------------------------------------------------ */

function MyWorkView() {
  const { theme } = useOrbitTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { setTaskView, setSearchOpen } = useWorkspace();
  const { data: bootstrap, isRefetching, refetch } = useBootstrap();
  const { data: reportsData, refetch: refetchReports } = useReports();
  const [doneOpen, setDoneOpen] = useState(false);

  const today = getLocalToday();
  const tasks = bootstrap?.tasks ?? [];
  const teams = reportsData?.teams ?? [];
  const projects = reportsData?.projects ?? [];
  const email = (reportsData?.viewer?.email ?? user?.email ?? "").toLowerCase();

  const assigned = useMemo(() => {
    if (!email) return [];
    return (reportsData?.reports ?? [])
      .filter((r) => r.owners.some((o) => o.toLowerCase() === email))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [reportsData?.reports, email]);
  const openCount = assigned.filter((r) => r.status !== "done").length;

  const teamOf = (r: Report) => {
    const tid = r.teamIds?.[0] ?? projects.find((p) => p.id === (r.projectIds?.[0] ?? r.projectId))?.teamId;
    return tid ? teams.find((t) => t.id === tid) : undefined;
  };

  const groups: ReportStatus[] = ["in_progress", "new", "done"];

  return (
    <>
      <MobileHeader
        title="My Work"
        count={openCount}
        right={<IconButton icon="Search" label="Search" onPress={() => setSearchOpen(true)} />}
      />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.myWork, { paddingBottom: insets.bottom + 110 }]}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => {
              void refetch();
              void refetchReports();
            }}
            tintColor={theme.textSecondary}
          />
        }
      >
        <View>
          <Text style={[TYPE.meta, styles.blockLabel, { color: theme.textTertiary }]}>Personal Tasks</Text>
          <View style={styles.tiles}>
            {PERSONAL_LISTS.map((l) => (
              <Pressable
                key={l.key}
                accessibilityRole="button"
                accessibilityLabel={`${l.label}, ${countFor(l.key, tasks, today)}`}
                onPress={() => {
                  haptics.light();
                  setTaskView(l.key);
                }}
                style={({ pressed }) => [
                  styles.tile,
                  {
                    backgroundColor: pressed ? theme.bgActive : theme.bgSurface,
                    borderColor: theme.borderHairline,
                  },
                ]}
              >
                <Icon name={l.icon} size={18} color={theme.palette[l.color]} />
                <Text style={[styles.tileLabel, { color: theme.textPrimary }]}>{l.label}</Text>
                <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>
                  {countFor(l.key, tasks, today)}
                </Text>
              </Pressable>
            ))}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              haptics.light();
              setTaskView("all");
            }}
            hitSlop={8}
            style={styles.allTasks}
          >
            <Icon name="ListChecks" size={14} color={theme.textSecondary} />
            <Text style={[TYPE.meta, { color: theme.textSecondary }]}>
              All tasks · {countFor("all", tasks, today)}
            </Text>
          </Pressable>
        </View>

        <View>
          <Text style={[TYPE.meta, styles.blockLabel, { color: theme.textTertiary }]}>Assigned to me</Text>
          {assigned.length === 0 ? (
            <EmptyNote>Nothing is assigned to you. Items you own on any team show here.</EmptyNote>
          ) : (
            <View style={styles.groups}>
              {groups.map((status) => {
                const list = assigned.filter((r) => r.status === status);
                if (list.length === 0) return null;
                const isDone = status === "done";
                const heading = (
                  <View style={styles.groupHead}>
                    {isDone ? (
                      <View style={{ transform: [{ rotate: doneOpen ? "0deg" : "-90deg" }] }}>
                        <Icon name="ChevronDown" size={14} color={theme.textTertiary} />
                      </View>
                    ) : null}
                    <Text style={[TYPE.meta, { color: theme.textSecondary, fontWeight: "500" }]}>
                      {REPORT_STATUS_LABELS[status]}
                    </Text>
                    <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>{list.length}</Text>
                  </View>
                );
                return (
                  <View key={status}>
                    {isDone ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: doneOpen }}
                        hitSlop={10}
                        onPress={() => setDoneOpen((v) => !v)}
                      >
                        {heading}
                      </Pressable>
                    ) : (
                      heading
                    )}
                    {!isDone || doneOpen ? (
                      <View style={styles.workRows}>
                        {list.map((r) => {
                          const meta = TYPE_META[r.type];
                          const team = teamOf(r);
                          return (
                            <Pressable
                              key={r.id}
                              accessibilityRole="button"
                              onPress={() => router.push(`/report/${r.id}`)}
                              style={({ pressed }) => [
                                styles.workRow,
                                {
                                  backgroundColor: pressed ? theme.bgActive : theme.bgSurface,
                                  borderColor: theme.borderHairline,
                                },
                              ]}
                            >
                              <Icon name={meta.icon} size={16} color={theme.palette[meta.color]} />
                              <View style={styles.flex1}>
                                <Text numberOfLines={1} style={[TYPE.taskTitle, { color: theme.textPrimary }]}>
                                  {r.title}
                                </Text>
                                <View style={styles.workMeta}>
                                  <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>
                                    #{r.number}
                                  </Text>
                                  {team ? (
                                    <View style={styles.inline}>
                                      <TeamDot color={team.color} size={6} />
                                      <Text numberOfLines={1} style={[TYPE.meta, { color: theme.textTertiary }]}>
                                        {team.name}
                                      </Text>
                                    </View>
                                  ) : null}
                                  {r.needsInfo ? (
                                    <Text style={[TYPE.meta, { color: theme.p1Urgent }]}>Needs info</Text>
                                  ) : null}
                                </View>
                              </View>
                            </Pressable>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Personal task list (web TaskListView)                                */
/* ------------------------------------------------------------------ */

function TaskListView() {
  const { theme } = useOrbitTheme();
  const insets = useSafeAreaInsets();
  const { taskView, setTaskView, setQuickCaptureOpen, openQuickCaptureWithDraft } = useWorkspace();
  const { data: bootstrap, isLoading, isRefetching, refetch } = useBootstrap();
  const { toggleCompleteTask, updateTask, deleteTask, restoreTask, createTask, invalidateAll } =
    useOrbitMutations();

  const [mode, setMode] = useState<ListMode>("list");
  const [categoryId, setCategoryId] = useState<CategoryPick>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  const [sortingAi, setSortingAi] = useState(false);
  const [editCats, setEditCats] = useState(false);
  const [undo, setUndo] = useState<{ label: string; run: () => void } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const today = getLocalToday();
  const allTasks = useMemo(() => bootstrap?.tasks ?? [], [bootstrap?.tasks]);
  const categories = bootstrap?.categories ?? [];
  const projects = useMemo(
    () => (bootstrap?.projects ?? []).filter((p) => !p.archivedAt),
    [bootstrap?.projects]
  );
  const projectId = taskView.startsWith("project:") ? taskView.slice(8) : null;
  const project = projectId ? projects.find((p) => p.id === projectId) : undefined;
  const savedView = taskView.startsWith("view:")
    ? (bootstrap?.savedViews ?? []).find((v) => v.id === taskView.slice(5))
    : undefined;
  const isArchive = taskView === "completed" || taskView === "trash";
  const title = project?.name ?? savedView?.name ?? VIEW_TITLES[taskView] ?? "Tasks";

  const subtasksOf = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of allTasks) {
      if (!t.parentTaskId) continue;
      map.set(t.parentTaskId, [...(map.get(t.parentTaskId) ?? []), t]);
    }
    return map;
  }, [allTasks]);

  const showUndo = (label: string, run: () => void) => {
    setUndo({ label, run });
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setUndo(null), 5000);
  };

  const actions: TaskRowActions = {
    toggleComplete: (task) => {
      const completed = task.status === "completed";
      toggleCompleteTask.mutate({ id: task.id, completed });
      showUndo(completed ? "Reopened task" : "Completed task", () =>
        toggleCompleteTask.mutate({ id: task.id, completed: !completed })
      );
    },
    reschedule: (task, date) => {
      haptics.light();
      const prev = task.scheduledDate;
      updateTask.mutate({ id: task.id, patch: { scheduledDate: date, version: task.version } });
      showUndo(`Rescheduled to ${formatFriendlyDate(date, today)}`, () =>
        updateTask.mutate({ id: task.id, patch: { scheduledDate: prev } })
      );
    },
    trash: (task) => {
      deleteTask.mutate(task.id);
      showUndo("Moved to Trash", () => restoreTask.mutate(task.id));
    },
    restore: (task) => restoreTask.mutate(task.id),
  };

  // Top-level tasks of this view, before the category filter.
  const viewTasks = useMemo(() => {
    const top = allTasks.filter((t) => !t.parentTaskId);
    const live = top.filter((t) => !t.deletedAt);
    if (taskView === "trash") return top.filter((t) => Boolean(t.deletedAt));
    if (taskView === "completed") {
      return live
        .filter((t) => t.status === "completed")
        .sort((a, b) => (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt));
    }
    if (projectId) return live.filter((t) => t.status !== "completed" && t.projectId === projectId);
    if (savedView) {
      return live.filter((t) => t.status !== "completed" && evaluateFilterAst(t, savedView.filterAst, today));
    }
    switch (taskView) {
      case "today":
        return live.filter(
          (t) =>
            t.status === "open" &&
            ((t.scheduledDate !== null && t.scheduledDate <= today) ||
              isOverdue(t.deadline, today) ||
              isWithinNext48Hours(t.deadline, today))
        );
      case "inbox":
        return live.filter((t) => t.status === "open" && !t.projectId && !t.scheduledDate);
      case "upcoming":
        return live
          .filter((t) => t.status === "open" && t.scheduledDate !== null && t.scheduledDate > today)
          .sort((a, b) => (a.scheduledDate ?? "").localeCompare(b.scheduledDate ?? ""));
      case "waiting":
        return live.filter((t) => t.status === "waiting");
      default:
        return live.filter((t) => t.status !== "completed");
    }
  }, [allTasks, taskView, projectId, savedView, today]);

  const keep = (t: Task) =>
    categoryId === null ? true : categoryId === "none" ? !t.categoryId : t.categoryId === categoryId;
  const shown = isArchive ? viewTasks : viewTasks.filter(keep);

  const sections: TaskSection[] = (() => {
    if (taskView === "today") {
      const overdue = shown.filter((t) => isOverdue(t.scheduledDate, today) || isOverdue(t.deadline, today));
      const dueToday = shown.filter((t) => t.scheduledDate === today && !overdue.includes(t));
      const soon = shown.filter((t) => !overdue.includes(t) && !dueToday.includes(t));
      const out: TaskSection[] = [];
      if (overdue.length > 0) out.push({ id: "overdue", label: "Overdue", tasks: overdue, urgent: true });
      out.push({ id: "today", label: overdue.length > 0 ? "Today" : "", tasks: dueToday, impliedDate: today });
      if (soon.length > 0) out.push({ id: "deadlines", label: "Upcoming Deadlines (48h)", tasks: soon });
      return out;
    }
    if (taskView === "upcoming") {
      const labels: [string, string][] = [
        ["tomorrow", "Tomorrow"],
        ["this_week", "This Week"],
        ["next_week", "Next Week"],
        ["later", "Later"],
      ];
      return labels
        .map(([key, label]) => ({
          id: key,
          label,
          tasks: shown.filter((t) => t.scheduledDate && classifyUpcomingBucket(t.scheduledDate, today) === key),
          impliedDate: key === "tomorrow" ? addDays(today, 1) : undefined,
        }))
        .filter((s) => s.tasks.length > 0);
    }
    if (taskView === "all") {
      const out: TaskSection[] = [];
      for (const p of projects) {
        const list = shown.filter((t) => t.projectId === p.id);
        if (list.length > 0) out.push({ id: `all:${p.id}`, label: p.name, tasks: list, color: p.color });
      }
      const rest = shown.filter((t) => !t.projectId || !projects.some((p) => p.id === t.projectId));
      if (rest.length > 0) out.push({ id: "all:none", label: out.length > 0 ? "No Project" : "", tasks: rest });
      return out;
    }
    return [{ id: taskView, label: "", tasks: shown }];
  })();

  const completedHere = (() => {
    if (isArchive) return [];
    const done = allTasks
      .filter((t) => !t.deletedAt && !t.parentTaskId && t.status === "completed")
      .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
    if (projectId) return done.filter((t) => t.projectId === projectId).slice(0, 50);
    if (taskView === "today") {
      return done.filter((t) => t.completedAt && formatLocalDate(new Date(t.completedAt)) === today);
    }
    if (taskView === "inbox") return done.filter((t) => !t.projectId).slice(0, 30);
    return done.slice(0, 30);
  })();

  const doneToday = allTasks.filter(
    (t) =>
      !t.deletedAt &&
      !t.parentTaskId &&
      t.status === "completed" &&
      t.completedAt &&
      formatLocalDate(new Date(t.completedAt)) === today
  ).length;
  const showRing = taskView === "today";
  const uncategorized = viewTasks.filter((t) => !t.categoryId).length;

  const createInline = (text: string) => {
    createTask.mutate({
      title: text,
      priority: 3,
      status: taskView === "waiting" ? "waiting" : "open",
      scheduledDate: taskView === "today" ? today : null,
      projectId: projectId ?? null,
      categoryId: categoryId && categoryId !== "none" ? categoryId : undefined,
    });
  };

  const handleAiSort = async () => {
    setSortingAi(true);
    try {
      const res = categories.length === 0 ? await api.suggestCategories() : await api.sortCategories();
      invalidateAll();
      haptics.success();
      Alert.alert("Sorted", `Categorized ${res.sorted} open tasks.`);
    } catch (err) {
      Alert.alert("AI Sort failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setSortingAi(false);
    }
  };

  const emptyCopy =
    categoryId !== null
      ? "No tasks in this category."
      : projectId
        ? "No open tasks in this project."
        : (EMPTY_COPY[taskView] ?? "No open tasks.");
  const glyph = (on: boolean) => (on ? theme.textPrimary : theme.textTertiary);

  return (
    <>
      <MobileHeader
        titleNode={
          <View style={styles.titleNode}>
            {project ? <ProjectDot color={project.color} /> : null}
            <Text numberOfLines={1} style={[TYPE.headerTitle, styles.shrink, { color: theme.textPrimary }]}>
              {title}
            </Text>
            {!showRing ? (
              <Text style={[TYPE.headerCount, styles.tabular, { color: theme.textTertiary }]}>
                {viewTasks.length}
              </Text>
            ) : null}
          </View>
        }
        right={
          <View style={styles.headerRight}>
            {showRing ? <ProgressRing completed={doneToday} total={doneToday + viewTasks.length} /> : null}
            {isArchive ? (
              <Button label="My Work" variant="ghost" onPress={() => setTaskView("my-work")} />
            ) : (
              <>
                <Segmented<ListMode>
                  value={mode}
                  onChange={setMode}
                  segmentWidth={36}
                  height={30}
                  options={[
                    { value: "list", a11y: "List view", node: (on) => <ListGlyph color={glyph(on)} /> },
                    { value: "board", a11y: "Board view", node: (on) => <BoardGlyph color={glyph(on)} /> },
                    { value: "calendar", a11y: "Calendar view", node: (on) => <CalendarGlyph color={glyph(on)} /> },
                  ]}
                />
                <PrimaryIconButton label="New task" onPress={() => setQuickCaptureOpen(true)} />
              </>
            )}
          </View>
        }
        below={
          isArchive ? null : (
            <CategoryBar
              categories={categories}
              tasks={viewTasks}
              selected={categoryId}
              onSelect={setCategoryId}
              uncategorized={uncategorized}
              sorting={sortingAi}
              onAiSort={() => void handleAiSort()}
              onEdit={() => setEditCats(true)}
            />
          )
        }
      />

      {isLoading && !bootstrap ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.textSecondary} />
        </View>
      ) : mode === "board" && !isArchive ? (
        <TaskKanban
          tasks={shown}
          today={today}
          actions={actions}
          onMove={(t, status) => updateTask.mutate({ id: t.id, patch: { status, version: t.version } })}
        />
      ) : mode === "calendar" && !isArchive ? (
        <TaskCalendar
          tasks={allTasks.filter((t) => !t.deletedAt && !t.parentTaskId && t.status !== "completed" && keep(t))}
          today={today}
          onCreateOnDate={(iso) => openQuickCaptureWithDraft({ scheduledDate: iso })}
        />
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 120 }]}
          refreshControl={
            <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={theme.textSecondary} />
          }
        >
          {shown.length === 0 ? (
            <View style={styles.empty}>
              <Text style={[TYPE.taskTitle, { color: theme.textSecondary }]}>{emptyCopy}</Text>
              {!isArchive ? (
                <Text style={[TYPE.meta, { color: theme.textTertiary }]}>
                  Tap + to capture, or hold the orb to talk.
                </Text>
              ) : null}
            </View>
          ) : (
            <View style={styles.sections}>
              {sections.map((sec) => (
                <View key={sec.id}>
                  {sec.label ? (
                    <View style={styles.sectionHead}>
                      {sec.color ? <ProjectDot color={sec.color} /> : null}
                      <Text
                        style={[TYPE.sectionHeader, { color: sec.urgent ? theme.p1Urgent : theme.textSecondary }]}
                      >
                        {sec.label}
                      </Text>
                      <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>
                        {sec.tasks.length}
                      </Text>
                    </View>
                  ) : null}
                  <View style={styles.rows}>
                    {sec.tasks.map((t) => (
                      <TaskRow
                        key={t.id}
                        task={t}
                        subtasks={subtasksOf.get(t.id) ?? []}
                        today={today}
                        actions={actions}
                        impliedDate={sec.impliedDate}
                        done={taskView === "completed"}
                      />
                    ))}
                  </View>
                </View>
              ))}
            </View>
          )}

          {!isArchive ? <InlineAddTask onCreate={createInline} /> : null}

          {!isArchive ? (
            <View style={[styles.footer, { borderTopColor: theme.borderHairline }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showCompleted }}
                onPress={() => setShowCompleted((v) => !v)}
                style={styles.footerToggle}
              >
                <Icon name={showCompleted ? "ChevronDown" : "ChevronRight"} size={16} color={theme.textTertiary} />
                <Text style={[styles.footerText, { color: theme.textTertiary }]}>
                  {showCompleted ? "Hide completed" : "Show completed"}
                </Text>
              </Pressable>
              {showCompleted ? (
                completedHere.length === 0 ? (
                  <Text style={[TYPE.meta, styles.noCompleted, { color: theme.textTertiary }]}>
                    No completed tasks yet.
                  </Text>
                ) : (
                  <View style={styles.rows}>
                    {completedHere.map((t) => (
                      <TaskRow key={t.id} task={t} subtasks={[]} today={today} actions={actions} done />
                    ))}
                  </View>
                )
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      )}

      {undo ? (
        <View pointerEvents="box-none" style={[styles.undoHost, { bottom: insets.bottom + 92 }]}>
          <Glass radius={20} style={styles.undo}>
            <Text numberOfLines={1} style={[styles.undoText, { color: theme.textPrimary }]}>
              {undo.label}
            </Text>
            <Pressable
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => {
                haptics.light();
                undo.run();
                setUndo(null);
              }}
            >
              <Text style={[styles.undoBtn, { color: theme.focusRing }]}>Undo</Text>
            </Pressable>
          </Glass>
        </View>
      ) : null}

      <CategoryEditor
        open={editCats}
        onClose={() => setEditCats(false)}
        categories={categories}
        onChanged={invalidateAll}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Category bar                                                         */
/* ------------------------------------------------------------------ */

interface CategoryBarProps {
  categories: Category[];
  tasks: Task[];
  selected: CategoryPick;
  onSelect: (id: CategoryPick) => void;
  uncategorized: number;
  sorting: boolean;
  onAiSort: () => void;
  onEdit: () => void;
}

function CategoryBar({
  categories,
  tasks,
  selected,
  onSelect,
  uncategorized,
  sorting,
  onAiSort,
  onEdit,
}: CategoryBarProps) {
  const { theme } = useOrbitTheme();

  if (categories.length === 0) {
    if (tasks.length === 0) return null;
    return (
      <View style={styles.catBar}>
        <Pressable
          accessibilityRole="button"
          disabled={sorting}
          onPress={onAiSort}
          style={[styles.catChip, { backgroundColor: theme.bgHover }]}
        >
          {sorting ? (
            <ActivityIndicator size="small" color={theme.textSecondary} />
          ) : (
            <Icon name="Sparkles" size={14} color={theme.textSecondary} />
          )}
          <Text style={[styles.catText, { color: theme.textSecondary }]}>Sort into categories with AI</Text>
        </Pressable>
      </View>
    );
  }

  const allOn = selected === null;
  const noneOn = selected === "none";
  return (
    <View style={styles.catBar}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.flex1}
        contentContainerStyle={styles.catScroll}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: allOn }}
          onPress={() => onSelect(null)}
          style={[styles.catChip, { backgroundColor: allOn ? theme.textPrimary : theme.bgHover }]}
        >
          <Text style={[styles.catText, { color: allOn ? theme.bgCanvas : theme.textSecondary }]}>All</Text>
          <Text
            style={[
              styles.catText,
              styles.tabular,
              { color: allOn ? theme.bgCanvas : theme.textSecondary, opacity: 0.6 },
            ]}
          >
            {tasks.length}
          </Text>
        </Pressable>
        {categories.map((c) => {
          const on = selected === c.id;
          const color = themedColor(c.color, theme);
          const n = tasks.filter((t) => t.categoryId === c.id).length;
          return (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => onSelect(on ? null : c.id)}
              style={[styles.catChip, { backgroundColor: on ? softTint(color) : theme.bgHover }]}
            >
              <View style={[styles.catDot, { backgroundColor: color }]} />
              <Text style={[styles.catText, { color: on ? color : theme.textSecondary }]}>{c.name}</Text>
              <Text
                style={[styles.catText, styles.tabular, { color: on ? color : theme.textSecondary, opacity: 0.6 }]}
              >
                {n}
              </Text>
            </Pressable>
          );
        })}
        {uncategorized > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: noneOn }}
            onPress={() => onSelect(noneOn ? null : "none")}
            style={[styles.catChip, { backgroundColor: noneOn ? theme.bgActive : theme.bgHover }]}
          >
            <Text style={[styles.catText, { color: noneOn ? theme.textPrimary : theme.textSecondary }]}>
              Uncategorized
            </Text>
            <Text style={[styles.catText, styles.tabular, { color: theme.textSecondary, opacity: 0.6 }]}>
              {uncategorized}
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>
      {uncategorized > 0 ? (
        sorting ? (
          <View style={styles.catSpinner}>
            <ActivityIndicator size="small" color={theme.textSecondary} />
          </View>
        ) : (
          <IconButton icon="Sparkles" label="Sort uncategorized tasks with AI" iconSize={16} onPress={onAiSort} />
        )
      ) : null}
      <IconButton icon="Pencil" label="Edit categories" iconSize={16} onPress={onEdit} />
    </View>
  );
}

function CategoryEditor({
  open,
  onClose,
  categories,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  onChanged: () => void;
}) {
  const { theme } = useOrbitTheme();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const add = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await api.createCategory(trimmed);
      setName("");
      onChanged();
      haptics.success();
    } catch (err) {
      Alert.alert("Couldn't add category", err instanceof Error ? err.message : "Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet open={open} onClose={onClose} label="Categories" showLabel>
      <View style={styles.catEditor}>
        {categories.map((c) => (
          <View key={c.id} style={styles.catEditRow}>
            <View style={[styles.catDot, { backgroundColor: themedColor(c.color, theme) }]} />
            <Text style={[TYPE.taskTitle, { color: theme.textPrimary }]}>{c.name}</Text>
          </View>
        ))}
        <View style={[styles.catAdd, { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline }]}>
          <Icon name="Plus" size={16} color={theme.textTertiary} />
          <TextInput
            value={name}
            onChangeText={setName}
            onSubmitEditing={() => void add()}
            placeholder="New category"
            placeholderTextColor={theme.textTertiary}
            returnKeyType="done"
            style={[styles.catAddInput, { color: theme.textPrimary }]}
          />
          {busy ? <ActivityIndicator size="small" color={theme.textSecondary} /> : null}
        </View>
      </View>
    </BottomSheet>
  );
}

/* ------------------------------------------------------------------ */
/* Board and calendar modes (web KanbanView, CalendarView)              */
/* ------------------------------------------------------------------ */

function TaskKanban({
  tasks,
  today,
  actions,
  onMove,
}: {
  tasks: Task[];
  today: string;
  actions: TaskRowActions;
  onMove: (task: Task, status: "open" | "waiting") => void;
}) {
  const { theme } = useOrbitTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const colW = Math.min(380, Math.round(width * 0.84));
  const columns: { key: "open" | "waiting"; label: string }[] = [
    { key: "open", label: "Open" },
    { key: "waiting", label: "Waiting" },
  ];
  return (
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: insets.bottom + 110 }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={colW + 12}
        contentContainerStyle={styles.kanban}
      >
        {columns.map((col) => {
          const list = tasks.filter((t) => (col.key === "waiting" ? t.status === "waiting" : t.status === "open"));
          return (
            <View
              key={col.key}
              style={[styles.kCol, { width: colW, backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline }]}
            >
              <View style={styles.kHead}>
                <Text style={[TYPE.sectionHeader, { color: theme.textSecondary }]}>{col.label}</Text>
                <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>{list.length}</Text>
              </View>
              {list.map((t) => (
                <Pressable
                  key={t.id}
                  accessibilityRole="button"
                  onPress={() => router.push(`/task/${t.id}`)}
                  style={[styles.kCard, { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline }]}
                >
                  <View style={styles.kCardTop}>
                    <Checkbox checked={false} priority={t.priority} onPress={() => actions.toggleComplete(t)} />
                    <Text numberOfLines={3} style={[TYPE.taskTitle, styles.flex1, { color: theme.textPrimary }]}>
                      {t.title}
                    </Text>
                  </View>
                  <View style={styles.kCardMeta}>
                    {t.priority <= 2 ? (
                      <Badge label={`P${t.priority}`} tone={t.priority === 1 ? "urgent" : "high"} />
                    ) : null}
                    {t.scheduledDate ? <Badge label={formatFriendlyDate(t.scheduledDate, today)} /> : null}
                    <View style={styles.flex1} />
                    <Button
                      label={col.key === "open" ? "Move to Waiting" : "Move to Open"}
                      variant="ghost"
                      height={28}
                      onPress={() => onMove(t, col.key === "open" ? "waiting" : "open")}
                    />
                  </View>
                </Pressable>
              ))}
              {list.length === 0 ? <EmptyNote>Nothing here.</EmptyNote> : null}
            </View>
          );
        })}
      </ScrollView>
    </ScrollView>
  );
}

function TaskCalendar({
  tasks,
  today,
  onCreateOnDate,
}: {
  tasks: Task[];
  today: string;
  onCreateOnDate: (iso: string) => void;
}) {
  const { theme } = useOrbitTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const now = new Date();
  const isCurrent = now.getFullYear() === year && now.getMonth() === month;
  const cells: (string | null)[] = [
    ...Array.from({ length: firstDay }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => formatLocalDate(new Date(year, month, i + 1))),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const byDate = new Map<string, Task[]>();
  for (const t of tasks) {
    const key = t.scheduledDate ?? t.deadline;
    if (!key) continue;
    byDate.set(key, [...(byDate.get(key) ?? []), t]);
  }
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={[styles.calendar, { paddingBottom: insets.bottom + 110 }]}
    >
      <View style={styles.calToolbar}>
        <Text style={[styles.calMonth, { color: theme.textPrimary }]}>
          {cursor.toLocaleString(undefined, { month: "long" })}{" "}
          <Text style={{ color: theme.textTertiary, fontWeight: "400" }}>{year}</Text>
        </Text>
        <View style={styles.inline}>
          <IconButton
            icon="ChevronLeft"
            label="Previous month"
            iconSize={16}
            onPress={() => setCursor(new Date(year, month - 1, 1))}
          />
          <Button
            label="Today"
            variant="ghost"
            disabled={isCurrent}
            onPress={() => {
              const d = new Date();
              setCursor(new Date(d.getFullYear(), d.getMonth(), 1));
            }}
          />
          <IconButton
            icon="ChevronRight"
            label="Next month"
            iconSize={16}
            onPress={() => setCursor(new Date(year, month + 1, 1))}
          />
        </View>
      </View>
      <View style={styles.calWeekdays}>
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <Text key={d} style={[styles.calWeekday, { color: theme.textTertiary }]}>
            {d}
          </Text>
        ))}
      </View>
      <View style={[styles.calGrid, { borderColor: theme.borderHairline, backgroundColor: theme.borderHairline }]}>
        {weeks.map((week, wi) => (
          <View key={wi} style={styles.calWeek}>
            {week.map((iso, di) => {
              const dayTasks = iso ? (byDate.get(iso) ?? []) : [];
              const isToday = iso === today;
              return (
                <Pressable
                  key={di}
                  disabled={!iso}
                  accessibilityLabel={iso ? `Add task on ${iso}` : undefined}
                  onPress={() => iso && onCreateOnDate(iso)}
                  style={[styles.calCell, { backgroundColor: theme.bgSurface }]}
                >
                  {iso ? (
                    <View style={[styles.calDay, isToday && { backgroundColor: theme.accentPrimary }]}>
                      <Text
                        style={[styles.calDayText, { color: isToday ? theme.accentContrast : theme.textTertiary }]}
                      >
                        {Number(iso.slice(-2))}
                      </Text>
                    </View>
                  ) : null}
                  {dayTasks.slice(0, 3).map((t) => (
                    <Pressable
                      key={t.id}
                      onPress={() => router.push(`/task/${t.id}`)}
                      style={[styles.calTask, { backgroundColor: theme.accentSoft }]}
                    >
                      <Text
                        numberOfLines={1}
                        ellipsizeMode="clip"
                        style={[styles.calTaskText, { color: theme.textPrimary }]}
                      >
                        {t.title}
                      </Text>
                    </Pressable>
                  ))}
                  {dayTasks.length > 3 ? (
                    <Text style={[styles.calMore, { color: theme.textTertiary }]}>+{dayTasks.length - 3} more</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex1: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  tabular: { fontVariant: ["tabular-nums"] },
  inline: { flexDirection: "row", alignItems: "center", gap: 5 },
  myWork: { paddingHorizontal: 12, paddingTop: 4, gap: 24 },
  blockLabel: { fontWeight: "500", paddingHorizontal: 4, marginBottom: 8 },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tile: {
    flexBasis: "48%",
    flexGrow: 1,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 9,
    borderWidth: 1,
  },
  tileLabel: { flex: 1, fontSize: 14, fontWeight: "500" },
  allTasks: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 8,
    paddingHorizontal: 4,
    alignSelf: "flex-start",
  },
  groups: { gap: 16 },
  groupHead: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 4, paddingBottom: 4 },
  workRows: { gap: 4 },
  workRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
  },
  workMeta: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 1 },
  titleNode: { flexDirection: "row", alignItems: "baseline", gap: 8, flexShrink: 1 },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  list: { paddingHorizontal: 12, paddingTop: 4 },
  sections: { gap: 24 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, paddingBottom: 6 },
  rows: { gap: 2 },
  empty: { alignItems: "center", gap: 6, paddingVertical: 48 },
  footer: { borderTopWidth: 1, marginTop: 12, paddingTop: 4 },
  footerToggle: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8 },
  footerText: { fontSize: 15, lineHeight: 20 },
  noCompleted: { paddingHorizontal: 8, paddingVertical: 8 },
  undoHost: { position: "absolute", left: 14, right: 14, alignItems: "center" },
  undo: { flexDirection: "row", alignItems: "center", gap: 14, height: 40, paddingHorizontal: 16 },
  undoText: { fontSize: 13.5, fontWeight: "500", flexShrink: 1 },
  undoBtn: { fontSize: 13.5, fontWeight: "600" },
  catBar: { flexDirection: "row", alignItems: "center", marginTop: 8, marginLeft: -4, gap: 2 },
  catScroll: { alignItems: "center", gap: 6, paddingRight: 8 },
  catChip: { height: 32, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, borderRadius: 16 },
  catText: { fontSize: 13, fontWeight: "500" },
  catDot: { width: 8, height: 8, borderRadius: 4 },
  catSpinner: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  catEditor: { paddingHorizontal: 16, paddingBottom: 8, gap: 4 },
  catEditRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40, paddingHorizontal: 4 },
  catAdd: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: 11,
    borderWidth: 1,
    marginTop: 6,
  },
  catAddInput: { flex: 1, fontSize: 15 },
  kanban: { paddingHorizontal: 12, gap: 12, alignItems: "flex-start" },
  kCol: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 8, minHeight: 160 },
  kHead: { flexDirection: "row", alignItems: "center", gap: 8, paddingBottom: 2 },
  kCard: { borderRadius: 9, borderWidth: 1, padding: 12, gap: 8 },
  kCardTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  kCardMeta: { flexDirection: "row", alignItems: "center", gap: 6 },
  calendar: { paddingHorizontal: 12 },
  calToolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
    marginBottom: 16,
  },
  calMonth: { fontSize: 14, fontWeight: "600", letterSpacing: -0.14 },
  calWeekdays: { flexDirection: "row", marginBottom: 6 },
  calWeekday: { flex: 1, paddingHorizontal: 6, fontSize: 11, fontWeight: "500" },
  calGrid: { borderRadius: 10, borderWidth: 1, overflow: "hidden", gap: 1 },
  calWeek: { flexDirection: "row", gap: 1 },
  calCell: { flex: 1, minHeight: 92, padding: 4, gap: 4 },
  calDay: { width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  calDayText: { fontSize: 11, fontWeight: "500", fontVariant: ["tabular-nums"] },
  calTask: { paddingHorizontal: 4, paddingVertical: 2, borderRadius: 4 },
  calTaskText: { fontSize: 10 },
  calMore: { fontSize: 10, paddingHorizontal: 4 },
});
