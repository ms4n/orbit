import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import {
  addDays,
  formatFriendlyDate,
  formatRecurrenceLabel,
  getLocalToday,
  parseRecurrenceRule,
  type Task,
  type TaskPriority,
} from "@orbit/shared";
import { Icon } from "../../src/components/icons/Icon";
import { NotesEditor, PageTabs, type PageTab } from "../../src/components/NotesEditor";
import { SubtaskItem } from "../../src/components/TaskRow";
import {
  Button,
  Checkbox,
  Divider,
  IconButton,
  OptionRow,
  Popover,
  ProjectDot,
  SheetFrame,
  usePopover,
} from "../../src/components/ui";
import { useBootstrap, useOrbitMutations, useTaskDetail } from "../../src/hooks/useOrbitData";
import { api } from "../../src/lib/api";
import { haptics } from "../../src/lib/haptics";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { TYPE, priorityColor, themedColor, tint } from "../../src/theme/tokens";
import { startOrbitLiveActivity, stopOrbitLiveActivity } from "../../src/widgets/OrbitFocusActivity";

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  1: "P1 · Urgent",
  2: "P2 · High",
  3: "P3 · Normal",
  4: "P4 · Low",
};
const RECURRENCE: { value: string; label: string }[] = [
  { value: "", label: "Does not repeat" },
  { value: "daily", label: "Daily" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
];

/** Task detail: web `TaskInspector` (sheet variant), presented over the list. */
export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { theme } = useOrbitTheme();
  const { data: bootstrap } = useBootstrap();
  const { data: detail, isLoading } = useTaskDetail(id);
  const [open, setOpen] = useState(true);
  const close = () => setOpen(false);

  const fallback = (bootstrap?.tasks ?? []).find((t) => t.id === id) ?? null;
  const shown = detail?.task ?? fallback;

  return (
    <SheetFrame
      open={open}
      onClose={close}
      onExited={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/my-work"))}
      label={shown?.title ?? "Task"}
      full
      scroll={false}
    >
      {shown ? (
        <TaskPanel
          task={shown}
          pageBodies={new Map((detail?.task.pages ?? []).map((p) => [p.id, p.body]))}
          onClose={close}
        />
      ) : (
        <View style={styles.missing}>
          {isLoading ? (
            <ActivityIndicator color={theme.textSecondary} />
          ) : (
            <>
              <Text style={[TYPE.meta, { color: theme.textTertiary }]}>This task no longer exists.</Text>
              <Button label="Close" onPress={close} />
            </>
          )}
        </View>
      )}
    </SheetFrame>
  );
}

function TaskPanel({
  task,
  pageBodies,
  onClose,
}: {
  task: Omit<Task, "pages"> & { pages: { id: string; title: string }[] };
  pageBodies: Map<string, string>;
  onClose: () => void;
}) {
  const { theme } = useOrbitTheme();
  const { data: bootstrap } = useBootstrap();
  const {
    invalidateAll,
    createTask,
    updateTask,
    toggleCompleteTask,
    deleteTask,
    restoreTask,
    addTaskPage,
    updateTaskPage,
    deleteTaskPage,
  } = useOrbitMutations();

  const [titleDraft, setTitleDraft] = useState(task.title);
  const [activeTab, setActiveTab] = useState("notes");
  const [newPageId, setNewPageId] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [urlDraft, setUrlDraft] = useState(task.externalUrl ?? "");
  const [estimateDraft, setEstimateDraft] = useState(task.estimatedMinutes ? String(task.estimatedMinutes) : "");
  const [labelName, setLabelName] = useState("");
  const labelPop = usePopover();
  const projectPop = usePopover();

  useEffect(() => {
    setTitleDraft(task.title);
  }, [task.id, task.title]);

  const today = getLocalToday();
  const completed = task.status === "completed";
  const projects = (bootstrap?.projects ?? []).filter((p) => !p.archivedAt);
  const project = task.projectId ? projects.find((p) => p.id === task.projectId) : undefined;
  const labels = bootstrap?.labels ?? [];
  const categories = bootstrap?.categories ?? [];
  const category = task.categoryId ? categories.find((c) => c.id === task.categoryId) : undefined;
  const reminders = (bootstrap?.reminders ?? []).filter((r) => r.taskId === task.id && !r.sentAt);
  const subtasks = (bootstrap?.tasks ?? []).filter((t) => t.parentTaskId === task.id && !t.deletedAt);
  const taskPages = task.pages ?? [];
  const taskLabels = task.labels ?? [];
  const activePage = activeTab === "notes" ? null : (taskPages.find((p) => p.id === activeTab) ?? null);
  const tabs: PageTab[] = [{ id: "notes", title: "Notes" }, ...taskPages.map((p) => ({ id: p.id, title: p.title }))];
  const markdown = activePage ? (pageBodies.get(activePage.id) ?? "") : (task.description ?? "");
  const rule = parseRecurrenceRule(task.recurrenceRule);

  const patch = (p: Parameters<typeof updateTask.mutate>[0]["patch"]) =>
    updateTask.mutate({ id: task.id, patch: { ...p, version: task.version } });

  const saveTitle = () => {
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === task.title) return;
    patch({ title: trimmed });
  };

  const saveNotes = async (next: string) => {
    try {
      if (activePage) {
        await updateTaskPage.mutateAsync({ taskId: task.id, pageId: activePage.id, input: { body: next } });
      } else {
        await updateTask.mutateAsync({ id: task.id, patch: { description: next, version: task.version } });
      }
    } catch (err) {
      Alert.alert("Save failed", err instanceof Error ? err.message : "Try again.");
      throw err;
    }
  };

  const uploadImage = async (): Promise<string | null> => {
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.82 });
    if (picked.canceled || !picked.assets[0]) return null;
    const asset = picked.assets[0];
    try {
      const uploaded = await api.uploadAttachment(
        asset.uri,
        asset.fileName ?? `attachment-${Date.now()}.jpg`,
        asset.mimeType ?? "image/jpeg"
      );
      return `![${uploaded.name}](${uploaded.url})`;
    } catch (err) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Try again.");
      return null;
    }
  };

  const addTab = async (title: string) => {
    try {
      const res = await addTaskPage.mutateAsync({ taskId: task.id, input: { title, body: "" } });
      setNewPageId(res.page.id);
      setActiveTab(res.page.id);
    } catch (err) {
      Alert.alert("Couldn't add tab", err instanceof Error ? err.message : "Try again.");
    }
  };

  const toggleLabel = (labelId: string) => {
    const current = taskLabels.map((l) => l.id);
    patch({ labelIds: current.includes(labelId) ? current.filter((x) => x !== labelId) : [...current, labelId] });
  };

  const addLabel = async () => {
    const trimmed = labelName.trim();
    if (!trimmed) return;
    try {
      const created = await api.createLabel(trimmed);
      setLabelName("");
      patch({ labelIds: [...taskLabels.map((l) => l.id), created.label.id] });
      invalidateAll();
    } catch (err) {
      Alert.alert("Couldn't create label", err instanceof Error ? err.message : "Try again.");
    }
  };

  const addSubtask = () => {
    const trimmed = subtaskTitle.trim();
    if (!trimmed) return;
    createTask.mutate({
      title: trimmed,
      priority: 3,
      status: "open",
      parentTaskId: task.id,
      projectId: task.projectId,
    });
    setSubtaskTitle("");
  };

  const addReminder = async (hours: number) => {
    try {
      await api.createReminder(task.id, new Date(Date.now() + hours * 3600000).toISOString());
      invalidateAll();
      haptics.success();
    } catch (err) {
      Alert.alert("Couldn't set reminder", err instanceof Error ? err.message : "Try again.");
    }
  };

  const pinLive = async () => {
    const ok = await startOrbitLiveActivity(
      {
        kind: "task",
        badge: `P${task.priority}`,
        title: task.title,
        subtitle: task.scheduledDate ? `Scheduled ${task.scheduledDate}` : "Focus session in Orbit",
        statusLabel: completed ? "Done" : "Focusing",
        accentHex: priorityColor(task.priority, theme),
      },
      `orbit://task/${task.id}`,
      task.id
    );
    if (ok) {
      haptics.success();
      Alert.alert("Pinned to Dynamic Island", "This task is now live on your Lock Screen & Dynamic Island.");
    } else {
      Alert.alert("Dynamic Island unavailable", "Live Activities require an iOS build with Live Activities enabled.");
    }
  };

  const trash = () =>
    Alert.alert("Move to trash?", `Trash "${task.title}"?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Trash",
        style: "destructive",
        onPress: async () => {
          await deleteTask.mutateAsync(task.id).catch(() => {});
          onClose();
        },
      },
    ]);

  const summary = [
    project?.name,
    task.scheduledDate ? formatFriendlyDate(task.scheduledDate, today) : null,
    task.deadline ? `Due ${formatFriendlyDate(task.deadline, today)}` : null,
    `P${task.priority}`,
    task.status === "waiting" ? "Waiting" : null,
    task.recurrenceRule ? formatRecurrenceLabel(task.recurrenceRule) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const inputStyle = [
    styles.fieldInput,
    { color: theme.textPrimary, backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
  ];

  return (
    <View style={styles.panel}>
      <View style={styles.topBar}>
        {project ? <ProjectDot color={project.color} /> : null}
        <Text numberOfLines={1} style={[styles.crumb, { color: theme.textTertiary }]}>
          {project?.name ?? "Inbox"}
        </Text>
        <View style={styles.flex1} />
        {Platform.OS === "ios" && !task.deletedAt ? (
          <IconButton
            round
            size={40}
            icon="Live"
            label="Pin task to Dynamic Island"
            color={theme.statusSuccess}
            onPress={() => void pinLive()}
          />
        ) : null}
        {task.deletedAt ? (
          <IconButton
            round
            size={40}
            icon="RotateCcw"
            label="Restore task"
            color={theme.statusSuccess}
            onPress={async () => {
              await restoreTask.mutateAsync(task.id).catch(() => {});
              onClose();
            }}
          />
        ) : (
          <IconButton round size={40} icon="Trash2" label="Move to trash" onPress={trash} />
        )}
        <IconButton round size={40} icon="X" label="Close" onPress={onClose} />
      </View>

      <ScrollView
        style={styles.flex1}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.body}
      >
        <View style={styles.titleRow}>
          <View style={styles.titleCheck}>
            <Checkbox
              checked={completed}
              priority={task.priority}
              onPress={() => {
                haptics.light();
                toggleCompleteTask.mutate({ id: task.id, completed });
                if (!completed) stopOrbitLiveActivity(task.id).catch(() => {});
              }}
            />
          </View>
          <TextInput
            value={titleDraft}
            onChangeText={setTitleDraft}
            onBlur={saveTitle}
            multiline
            scrollEnabled={false}
            placeholder="Task title"
            placeholderTextColor={theme.textTertiary}
            selectionColor={theme.focusRing}
            style={[styles.title, { color: theme.textPrimary }, completed && styles.strike]}
          />
        </View>

        <View style={styles.tabRow}>
          <PageTabs
            tabs={tabs}
            activeId={activeTab}
            onSelect={(tab) => {
              setActiveTab(tab);
              setNewPageId(null);
            }}
            editable
            onAdd={(title) => void addTab(title)}
            suggestions={["Checklist", "Spec", "Links"]}
            onDelete={
              activePage
                ? () => {
                    deleteTaskPage.mutate({ taskId: task.id, pageId: activePage.id });
                    setActiveTab("notes");
                  }
                : undefined
            }
          />
        </View>

        <NotesEditor
          docKey={`${task.id}:${activeTab}`}
          value={markdown}
          editable
          placeholder="Write notes…"
          startEditing={Boolean(activePage && newPageId === activePage.id)}
          onSave={saveNotes}
          onUpload={uploadImage}
        />

        <View style={styles.chipsRow}>
          <View style={styles.labels}>
            {taskLabels.map((l) => {
              const c = themedColor(l.color, theme);
              return (
                <Pressable
                  key={l.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove label ${l.name}`}
                  onPress={() => toggleLabel(l.id)}
                  style={[styles.label, { backgroundColor: tint(c, 0.16) }]}
                >
                  <Text style={[styles.labelText, { color: c }]}>{l.name}</Text>
                  <Icon name="X" size={10} color={c} />
                </Pressable>
              );
            })}
            <Pressable
              ref={labelPop.anchor}
              accessibilityRole="button"
              accessibilityLabel="Add label"
              hitSlop={8}
              onPress={labelPop.show}
              style={[styles.addLabel, { borderColor: theme.borderStrong }]}
            >
              <Icon name="Plus" size={12} color={theme.textSecondary} />
            </Pressable>
          </View>
          <Pressable
            ref={projectPop.anchor}
            accessibilityRole="button"
            accessibilityLabel={`Project, ${project?.name ?? "Inbox"}`}
            onPress={projectPop.show}
            style={[styles.projectPill, { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline }]}
          >
            {project ? (
              <ProjectDot color={project.color} />
            ) : (
              <Icon name="Inbox" size={14} color={theme.textSecondary} />
            )}
            <Text numberOfLines={1} style={[styles.projectPillText, { color: theme.textSecondary }]}>
              {project?.name ?? "Inbox"}
            </Text>
            <Icon name="ChevronDown" size={14} color={theme.textTertiary} />
          </Pressable>
        </View>

        <View>
          <View style={styles.subHead}>
            <Icon name="GitBranch" size={12} color={theme.textTertiary} />
            <Text style={[TYPE.sectionHeader, { color: theme.textTertiary }]}>Subtasks</Text>
            {subtasks.length > 0 ? (
              <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>
                {subtasks.filter((s) => s.status === "completed").length}/{subtasks.length}
              </Text>
            ) : null}
          </View>
          {subtasks.map((s) => (
            <SubtaskItem
              key={s.id}
              task={s}
              onToggle={() => toggleCompleteTask.mutate({ id: s.id, completed: s.status === "completed" })}
            />
          ))}
          <View style={styles.subAdd}>
            <Icon name="Plus" size={14} color={theme.textTertiary} />
            <TextInput
              value={subtaskTitle}
              onChangeText={setSubtaskTitle}
              onSubmitEditing={addSubtask}
              blurOnSubmit={false}
              placeholder="Add subtask"
              placeholderTextColor={theme.textTertiary}
              returnKeyType="done"
              style={[styles.subAddInput, { color: theme.textPrimary }]}
            />
          </View>
        </View>

        <View style={[styles.details, { borderTopColor: theme.borderHairline }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: details }}
            onPress={() => setDetails((v) => !v)}
            style={styles.detailsToggle}
          >
            <View style={{ transform: [{ rotate: details ? "90deg" : "0deg" }] }}>
              <Icon name="ChevronRight" size={14} color={theme.textSecondary} />
            </View>
            <Text style={[TYPE.sectionHeader, { color: theme.textSecondary }]}>Details</Text>
            <Text numberOfLines={1} style={[styles.summary, { color: theme.textTertiary }]}>
              {summary}
            </Text>
          </Pressable>

          {details ? (
            <View style={styles.fields}>
              <Field label="External / Linear URL" wide>
                <View style={styles.urlRow}>
                  <TextInput
                    value={urlDraft}
                    onChangeText={setUrlDraft}
                    onBlur={() => {
                      const next = urlDraft.trim() || null;
                      if (next !== (task.externalUrl ?? null)) patch({ externalUrl: next });
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    placeholder="https://"
                    placeholderTextColor={theme.textTertiary}
                    style={[inputStyle, styles.flex1]}
                  />
                  {task.externalUrl ? (
                    <IconButton
                      icon="ExternalLink"
                      label="Open link"
                      iconSize={16}
                      onPress={() => Linking.openURL(task.externalUrl!).catch(() => {})}
                    />
                  ) : null}
                </View>
              </Field>

              <SelectField
                label="Scheduled"
                value={task.scheduledDate ? formatFriendlyDate(task.scheduledDate, today) : "No date"}
                options={[
                  { key: today, label: "Today" },
                  { key: addDays(today, 1), label: "Tomorrow" },
                  { key: addDays(today, 7), label: "Next week" },
                  { key: "", label: "No date" },
                ]}
                selected={task.scheduledDate ?? ""}
                onPick={(k) => patch({ scheduledDate: k || null })}
              />
              <SelectField
                label="Hard Deadline"
                value={task.deadline ? formatFriendlyDate(task.deadline, today) : "None"}
                options={[
                  { key: today, label: "Today" },
                  { key: addDays(today, 1), label: "Tomorrow" },
                  { key: addDays(today, 3), label: "In 3 days" },
                  { key: addDays(today, 7), label: "In a week" },
                  { key: "", label: "None" },
                ]}
                selected={task.deadline ?? ""}
                onPick={(k) => patch({ deadline: k || null })}
              />
              <SelectField
                label="Status"
                value={task.status === "waiting" ? "Waiting" : completed ? "Completed" : "Open"}
                options={[
                  { key: "open", label: "Open" },
                  { key: "waiting", label: "Waiting" },
                  { key: "completed", label: "Completed" },
                ]}
                selected={task.status}
                onPick={(k) => {
                  if (k === "completed" || completed) {
                    toggleCompleteTask.mutate({ id: task.id, completed });
                    if (k === "waiting") patch({ status: "waiting" });
                  } else {
                    patch({ status: k as "open" | "waiting" });
                  }
                }}
              />
              <SelectField
                label="Priority"
                value={PRIORITY_LABELS[task.priority]}
                options={([1, 2, 3, 4] as TaskPriority[]).map((p) => ({ key: String(p), label: PRIORITY_LABELS[p] }))}
                selected={String(task.priority)}
                onPick={(k) => patch({ priority: Number(k) as TaskPriority })}
              />
              <SelectField
                label="Recurrence"
                value={RECURRENCE.find((r) => r.value === (rule?.freq ?? ""))?.label ?? "Does not repeat"}
                options={RECURRENCE.map((r) => ({ key: r.value, label: r.label }))}
                selected={rule?.freq ?? ""}
                onPick={(k) =>
                  patch({ recurrenceRule: k ? JSON.stringify({ freq: k, interval: 1, mode: "scheduled" }) : null })
                }
              />
              <SelectField
                label="Category"
                value={category?.name ?? "None"}
                options={[...categories.map((c) => ({ key: c.id, label: c.name })), { key: "", label: "None" }]}
                selected={task.categoryId ?? ""}
                onPick={(k) => patch({ categoryId: k || null })}
              />
              <Field label="Estimate (min)">
                <TextInput
                  value={estimateDraft}
                  onChangeText={(v) => setEstimateDraft(v.replace(/[^0-9]/g, ""))}
                  onBlur={() => {
                    const n = estimateDraft ? Math.min(1440, Math.max(1, Number(estimateDraft))) : null;
                    if (n !== (task.estimatedMinutes ?? null)) patch({ estimatedMinutes: n });
                  }}
                  keyboardType="number-pad"
                  placeholder="30"
                  placeholderTextColor={theme.textTertiary}
                  style={inputStyle}
                />
              </Field>

              <Field label={`Reminders${reminders.length > 0 ? ` (${reminders.length})` : ""}`} wide>
                {reminders.map((rem) => (
                  <View key={rem.id} style={styles.reminder}>
                    <Icon name="Bell" size={13} color={theme.textTertiary} />
                    <Text style={[styles.reminderText, { color: theme.textSecondary }]}>
                      {new Date(rem.remindAt).toLocaleString(undefined, {
                        day: "numeric",
                        month: "short",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </Text>
                    <Pressable
                      accessibilityLabel="Remove reminder"
                      hitSlop={10}
                      onPress={() => api.deleteReminder(rem.id).then(invalidateAll).catch(() => {})}
                    >
                      <Icon name="X" size={13} color={theme.textTertiary} />
                    </Pressable>
                  </View>
                ))}
                <View style={styles.reminderAdd}>
                  {[
                    { label: "In 1 hour", hours: 1 },
                    { label: "In 3 hours", hours: 3 },
                    { label: "Tomorrow", hours: 24 },
                  ].map((r) => (
                    <Button
                      key={r.label}
                      label={r.label}
                      icon="Bell"
                      height={32}
                      onPress={() => void addReminder(r.hours)}
                    />
                  ))}
                </View>
              </Field>
            </View>
          ) : null}
        </View>
      </ScrollView>

      <Popover open={labelPop.open} onClose={labelPop.hide} anchor={labelPop.anchor} width={240}>
        {labels.map((l) => (
          <OptionRow
            key={l.id}
            label={l.name}
            selected={task.labels.some((x) => x.id === l.id)}
            left={<ProjectDot color={l.color} />}
            onPress={() => toggleLabel(l.id)}
          />
        ))}
        {labels.length > 0 ? <Divider inset={6} /> : null}
        <View style={styles.newLabel}>
          <Icon name="Plus" size={14} color={theme.textTertiary} />
          <TextInput
            value={labelName}
            onChangeText={setLabelName}
            onSubmitEditing={() => void addLabel()}
            placeholder="New label"
            placeholderTextColor={theme.textTertiary}
            returnKeyType="done"
            style={[styles.newLabelInput, { color: theme.textPrimary }]}
          />
        </View>
      </Popover>

      <Popover open={projectPop.open} onClose={projectPop.hide} anchor={projectPop.anchor} width={240} align="end">
        <OptionRow
          label="Inbox"
          selected={!task.projectId}
          left={<Icon name="Inbox" size={14} color={theme.palette.blue} />}
          onPress={() => {
            projectPop.hide();
            patch({ projectId: null });
          }}
        />
        {projects.map((p) => (
          <OptionRow
            key={p.id}
            label={p.name}
            selected={task.projectId === p.id}
            left={<ProjectDot color={p.color} />}
            onPress={() => {
              projectPop.hide();
              patch({ projectId: p.id });
            }}
          />
        ))}
      </Popover>
    </View>
  );
}

/** Web `FieldLabel`: 12px tertiary label over its control. */
function Field({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  const { theme } = useOrbitTheme();
  return (
    <View style={[styles.field, wide && styles.fieldWide]}>
      <Text style={[styles.fieldLabel, { color: theme.textTertiary }]}>{label}</Text>
      {children}
    </View>
  );
}

function SelectField({
  label,
  value,
  options,
  selected,
  onPick,
}: {
  label: string;
  value: string;
  options: { key: string; label: string }[];
  selected: string;
  onPick: (key: string) => void;
}) {
  const { theme } = useOrbitTheme();
  const pop = usePopover();
  return (
    <Field label={label}>
      <Pressable
        ref={pop.anchor}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${value}`}
        onPress={pop.show}
        style={[styles.select, { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline }]}
      >
        <Text numberOfLines={1} style={[styles.selectText, { color: theme.textPrimary }]}>
          {value}
        </Text>
        <Icon name="ChevronDown" size={13} color={theme.textTertiary} />
      </Pressable>
      <Popover open={pop.open} onClose={pop.hide} anchor={pop.anchor} width={220}>
        {options.map((o) => (
          <OptionRow
            key={o.key || "none"}
            label={o.label}
            selected={o.key === selected}
            onPress={() => {
              pop.hide();
              if (o.key !== selected) onPick(o.key);
            }}
          />
        ))}
      </Popover>
    </Field>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1, minWidth: 0 },
  tabular: { fontVariant: ["tabular-nums"] },
  missing: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, minHeight: 220 },
  panel: { flex: 1 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 20,
    paddingRight: 10,
    paddingBottom: 4,
  },
  crumb: { fontSize: 13, flexShrink: 1 },
  body: { paddingHorizontal: 20, paddingBottom: 28, gap: 14 },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  titleCheck: { height: 26, justifyContent: "center" },
  title: { flex: 1, fontSize: 19, lineHeight: 26, fontWeight: "600", letterSpacing: -0.28, padding: 0 },
  strike: { textDecorationLine: "line-through", opacity: 0.6 },
  tabRow: { flexDirection: "row" },
  chipsRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  labels: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  label: {
    height: 24,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  labelText: { fontSize: 12, fontWeight: "500" },
  addLabel: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
  },
  projectPill: {
    height: 36,
    maxWidth: 170,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 12,
    paddingRight: 10,
    borderRadius: 18,
    borderWidth: 1,
  },
  projectPillText: { fontSize: 13.5, fontWeight: "500", flexShrink: 1 },
  subHead: { flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 4 },
  subAdd: { height: 40, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 6 },
  subAddInput: { flex: 1, fontSize: 14, paddingVertical: 8 },
  details: { borderTopWidth: 1, paddingTop: 4 },
  detailsToggle: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 },
  summary: { flex: 1, fontSize: 12, textAlign: "right" },
  fields: { flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 12, paddingTop: 4 },
  field: { flexBasis: "46%", flexGrow: 1, gap: 4 },
  fieldWide: { flexBasis: "100%" },
  fieldLabel: { fontSize: 12, fontWeight: "500" },
  fieldInput: {
    minHeight: 36,
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13.5,
  },
  urlRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  select: {
    minHeight: 36,
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  selectText: { flex: 1, fontSize: 13.5 },
  reminder: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 30 },
  reminderText: { flex: 1, fontSize: 13 },
  reminderAdd: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  newLabel: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 42, paddingHorizontal: 12 },
  newLabelInput: { flex: 1, fontSize: 14.5, paddingVertical: 8 },
});
