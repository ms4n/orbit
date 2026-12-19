import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { addDays, getLocalToday, type TaskPriority } from "@orbit/shared";
import { MarkdownView } from "../../src/components/MarkdownView";
import { useBootstrap, useOrbitMutations, useTaskDetail } from "../../src/hooks/useOrbitData";
import { api } from "../../src/lib/api";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { RADII, priorityColor } from "../../src/theme/tokens";
import { startOrbitLiveActivity, stopOrbitLiveActivity } from "../../src/widgets/OrbitFocusActivity";

const PRIORITIES: TaskPriority[] = [1, 2, 3, 4];

export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useOrbitTheme();
  const { data: bootstrap } = useBootstrap();
  const { data: detailData, isLoading } = useTaskDetail(id);
  const {
    updateTask,
    toggleCompleteTask,
    deleteTask,
    restoreTask,
    addTaskPage,
    updateTaskPage,
    deleteTaskPage,
  } = useOrbitMutations();

  const task = detailData?.task ?? null;
  const fallbackTask = useMemo(
    () => (bootstrap?.tasks ?? []).find((t) => t.id === id) ?? null,
    [bootstrap?.tasks, id]
  );
  const shown = task ?? fallbackTask;

  const [titleDraft, setTitleDraft] = useState("");
  const [activeTab, setActiveTab] = useState<string>("notes");
  const [editing, setEditing] = useState(false);
  const [draftBody, setDraftBody] = useState("");
  const [addingTab, setAddingTab] = useState(false);
  const [newTabTitle, setNewTabTitle] = useState("");
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (shown) setTitleDraft(shown.title);
  }, [shown?.id, shown?.title]);

  const activePage = useMemo(() => {
    if (!task || activeTab === "notes") return null;
    return task.pages.find((p) => p.id === activeTab) ?? null;
  }, [task, activeTab]);

  if (!shown) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bgCanvas }]}>
        {isLoading ? (
          <ActivityIndicator color={theme.textSecondary} />
        ) : (
          <Text style={{ color: theme.textSecondary }}>Task not found.</Text>
        )}
      </View>
    );
  }

  const handlePinTaskLiveActivity = async () => {
    const ok = await startOrbitLiveActivity(
      {
        kind: "task",
        badge: `P${shown.priority}`,
        title: shown.title,
        subtitle: shown.scheduledDate ? `Scheduled ${shown.scheduledDate}` : "Focus session in Orbit",
        statusLabel: shown.status === "completed" ? "Done" : "Focusing",
        accentHex: priorityColor(shown.priority, theme),
      },
      `orbit://task/${shown.id}`
    );
    if (ok) {
      Alert.alert("Pinned to Dynamic Island", "This task is now live on your Lock Screen & Dynamic Island.");
    } else {
      Alert.alert("Dynamic Island unavailable", "Live Activities require an iOS build with Live Activities enabled.");
    }
  };

  const today = getLocalToday();
  const tomorrow = addDays(today, 1);
  const nextWeek = addDays(today, 7);
  const isCompleted = shown.status === "completed";
  const currentMarkdown = activePage ? activePage.body : (shown.description ?? "");

  const saveTitle = () => {
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === shown.title) return;
    updateTask.mutate({ id: shown.id, patch: { title: trimmed, version: shown.version } });
  };

  const saveNotes = async () => {
    try {
      if (activePage) {
        await updateTaskPage.mutateAsync({
          taskId: shown.id,
          pageId: activePage.id,
          input: { body: draftBody },
        });
      } else {
        await updateTask.mutateAsync({
          id: shown.id,
          patch: { description: draftBody, version: shown.version },
        });
      }
      setEditing(false);
    } catch (err) {
      Alert.alert("Save failed", err instanceof Error ? err.message : "Try again.");
    }
  };

  const handleAddTab = async () => {
    const trimmed = newTabTitle.trim();
    if (!trimmed) return;
    try {
      const res = await addTaskPage.mutateAsync({
        taskId: shown.id,
        input: { title: trimmed, body: "" },
      });
      setNewTabTitle("");
      setAddingTab(false);
      setActiveTab(res.page.id);
      setDraftBody("");
      setEditing(true);
    } catch (err) {
      Alert.alert("Couldn't add tab", err instanceof Error ? err.message : "Try again.");
    }
  };

  const handleUploadImage = async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.82,
    });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    setUploading(true);
    try {
      const uploaded = await api.uploadAttachment(
        asset.uri,
        asset.fileName ?? `attachment-${Date.now()}.jpg`,
        asset.mimeType ?? "image/jpeg"
      );
      const md = `![${uploaded.name}](${uploaded.url})`;
      if (editing) {
        setDraftBody((prev) => (prev.trim() ? `${prev.trim()}\n\n${md}` : md));
      } else {
        const next = currentMarkdown.trim() ? `${currentMarkdown.trim()}\n\n${md}` : md;
        if (activePage) {
          await updateTaskPage.mutateAsync({
            taskId: shown.id,
            pageId: activePage.id,
            input: { body: next },
          });
        } else {
          await updateTask.mutateAsync({
            id: shown.id,
            patch: { description: next, version: shown.version },
          });
        }
      }
    } catch (err) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: theme.bgCanvas }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View
        style={[
          styles.header,
          { paddingTop: insets.top + 6, borderBottomColor: theme.borderHairline },
        ]}
      >
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.iconBtn}>
          <Ionicons name="chevron-back" size={22} color={theme.textPrimary} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: theme.textSecondary }]}>Task</Text>
        <View style={styles.flex1} />
        {Platform.OS === "ios" && !shown.deletedAt ? (
          <Pressable
            accessibilityLabel="Pin task to Dynamic Island"
            onPress={handlePinTaskLiveActivity}
            style={styles.iconBtn}
          >
            <Ionicons name="radio-outline" size={19} color={theme.statusSuccess} />
          </Pressable>
        ) : null}
        {shown.deletedAt ? (
          <Pressable
            onPress={async () => {
              await restoreTask.mutateAsync(shown.id);
              router.back();
            }}
            style={styles.iconBtn}
          >
            <Ionicons name="refresh" size={19} color={theme.statusSuccess} />
          </Pressable>
        ) : (
          <Pressable
            onPress={() => {
              Alert.alert("Move to trash?", `Trash "${shown.title}"?`, [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Trash",
                  style: "destructive",
                  onPress: async () => {
                    await deleteTask.mutateAsync(shown.id).catch(() => {});
                    router.back();
                  },
                },
              ]);
            }}
            style={styles.iconBtn}
          >
            <Ionicons name="trash-outline" size={18} color={theme.p1Urgent} />
          </Pressable>
        )}
      </View>

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 36 }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.titleRow}>
          <Pressable
            onPress={() => {
              toggleCompleteTask.mutate({ id: shown.id, completed: isCompleted });
              if (!isCompleted) stopOrbitLiveActivity().catch(() => {});
            }}
            style={[
              styles.checkbox,
              {
                borderColor: isCompleted
                  ? theme.statusSuccess
                  : priorityColor(shown.priority, theme),
                backgroundColor: isCompleted ? theme.statusSuccess : "transparent",
              },
            ]}
          >
            {isCompleted ? <Ionicons name="checkmark" size={15} color="#FFFFFF" /> : null}
          </Pressable>
          <TextInput
            value={titleDraft}
            onChangeText={setTitleDraft}
            onBlur={saveTitle}
            multiline
            style={[styles.titleInput, { color: theme.textPrimary }]}
          />
        </View>

        {/* Schedule & Priority controls */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
          {[
            { label: "Today", date: today },
            { label: "Tomorrow", date: tomorrow },
            { label: "Next week", date: nextWeek },
            { label: "Someday", date: null },
          ].map((preset) => {
            const active = shown.scheduledDate === preset.date;
            const handlePinTaskLiveActivity = async () => {
    const ok = await startOrbitLiveActivity(
      {
        kind: "task",
        badge: `P${shown.priority}`,
        title: shown.title,
        subtitle: shown.scheduledDate ? `Scheduled ${shown.scheduledDate}` : "Focus session in Orbit",
        statusLabel: shown.status === "completed" ? "Done" : "Focusing",
        accentHex: priorityColor(shown.priority, theme),
      },
      `orbit://task/${shown.id}`
    );
    if (ok) {
      Alert.alert("Pinned to Dynamic Island", "This task is now live on your Lock Screen & Dynamic Island.");
    } else {
      Alert.alert("Dynamic Island unavailable", "Live Activities require an iOS build with Live Activities enabled.");
    }
  };

  return (
              <Pressable
                key={preset.label}
                onPress={() =>
                  updateTask.mutate({
                    id: shown.id,
                    patch: { scheduledDate: preset.date, version: shown.version },
                  })
                }
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? theme.focusRingSoft : theme.bgSurface,
                    borderColor: active ? theme.focusRing : theme.borderHairline,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? theme.focusRing : theme.textSecondary },
                  ]}
                >
                  {preset.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
          {PRIORITIES.map((p) => {
            const active = shown.priority === p;
            const handlePinTaskLiveActivity = async () => {
    const ok = await startOrbitLiveActivity(
      {
        kind: "task",
        badge: `P${shown.priority}`,
        title: shown.title,
        subtitle: shown.scheduledDate ? `Scheduled ${shown.scheduledDate}` : "Focus session in Orbit",
        statusLabel: shown.status === "completed" ? "Done" : "Focusing",
        accentHex: priorityColor(shown.priority, theme),
      },
      `orbit://task/${shown.id}`
    );
    if (ok) {
      Alert.alert("Pinned to Dynamic Island", "This task is now live on your Lock Screen & Dynamic Island.");
    } else {
      Alert.alert("Dynamic Island unavailable", "Live Activities require an iOS build with Live Activities enabled.");
    }
  };

  return (
              <Pressable
                key={p}
                onPress={() =>
                  updateTask.mutate({
                    id: shown.id,
                    patch: { priority: p, version: shown.version },
                  })
                }
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? theme.bgActive : theme.bgSurface,
                    borderColor: active ? priorityColor(p, theme) : theme.borderHairline,
                  },
                ]}
              >
                <View style={[styles.dot, { backgroundColor: priorityColor(p, theme) }]} />
                <Text style={[styles.chipText, { color: theme.textPrimary }]}>P{p}</Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() =>
              updateTask.mutate({
                id: shown.id,
                patch: {
                  status: shown.status === "waiting" ? "open" : "waiting",
                  version: shown.version,
                },
              })
            }
            style={[
              styles.chip,
              {
                backgroundColor:
                  shown.status === "waiting" ? "rgba(191,90,242,0.2)" : theme.bgSurface,
                borderColor:
                  shown.status === "waiting" ? theme.statusWaiting : theme.borderHairline,
              },
            ]}
          >
            <Text
              style={[
                styles.chipText,
                { color: shown.status === "waiting" ? theme.statusWaiting : theme.textSecondary },
              ]}
            >
              Waiting
            </Text>
          </Pressable>
        </ScrollView>

        {/* Task Markdown Tabs */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
          <Pressable
            onPress={() => {
              setEditing(false);
              setActiveTab("notes");
            }}
            style={[
              styles.tabPill,
              {
                backgroundColor: activeTab === "notes" ? theme.accentPrimary : theme.bgSurface,
                borderColor: theme.borderHairline,
              },
            ]}
          >
            <Text
              style={[
                styles.tabText,
                { color: activeTab === "notes" ? theme.accentContrast : theme.textSecondary },
              ]}
            >
              Notes
            </Text>
          </Pressable>
          {(task?.pages ?? shown.pages).map((p) => {
            const active = activeTab === p.id;
            const handlePinTaskLiveActivity = async () => {
    const ok = await startOrbitLiveActivity(
      {
        kind: "task",
        badge: `P${shown.priority}`,
        title: shown.title,
        subtitle: shown.scheduledDate ? `Scheduled ${shown.scheduledDate}` : "Focus session in Orbit",
        statusLabel: shown.status === "completed" ? "Done" : "Focusing",
        accentHex: priorityColor(shown.priority, theme),
      },
      `orbit://task/${shown.id}`
    );
    if (ok) {
      Alert.alert("Pinned to Dynamic Island", "This task is now live on your Lock Screen & Dynamic Island.");
    } else {
      Alert.alert("Dynamic Island unavailable", "Live Activities require an iOS build with Live Activities enabled.");
    }
  };

  return (
              <Pressable
                key={p.id}
                onPress={() => {
                  setEditing(false);
                  setActiveTab(p.id);
                }}
                style={[
                  styles.tabPill,
                  {
                    backgroundColor: active ? theme.accentPrimary : theme.bgSurface,
                    borderColor: theme.borderHairline,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.tabText,
                    { color: active ? theme.accentContrast : theme.textSecondary },
                  ]}
                >
                  {p.title}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => setAddingTab((v) => !v)}
            style={[
              styles.tabPill,
              { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
            ]}
          >
            <Ionicons name="add" size={14} color={theme.textSecondary} />
            <Text style={[styles.tabText, { color: theme.textSecondary }]}>Tab</Text>
          </Pressable>
        </ScrollView>

        {addingTab ? (
          <View
            style={[
              styles.addTabRow,
              { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
            ]}
          >
            <TextInput
              autoFocus
              value={newTabTitle}
              onChangeText={setNewTabTitle}
              placeholder="Tab title (e.g. Checklist, Spec)"
              placeholderTextColor={theme.textTertiary}
              style={[styles.addTabInput, { color: theme.textPrimary }]}
              onSubmitEditing={handleAddTab}
            />
            <Pressable
              onPress={handleAddTab}
              style={[styles.smallBtn, { backgroundColor: theme.accentPrimary }]}
            >
              <Text style={{ color: theme.accentContrast, fontWeight: "600", fontSize: 13 }}>
                Add
              </Text>
            </Pressable>
          </View>
        ) : null}

        <View
          style={[
            styles.card,
            { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
          ]}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.cardHeaderTitle, { color: theme.textSecondary }]}>
              {activePage ? activePage.title : "Notes"}
            </Text>
            <View style={styles.cardTools}>
              <Pressable onPress={handleUploadImage} disabled={uploading} hitSlop={8}>
                {uploading ? (
                  <ActivityIndicator size="small" color={theme.textSecondary} />
                ) : (
                  <Ionicons name="image-outline" size={17} color={theme.textSecondary} />
                )}
              </Pressable>
              {editing ? (
                <>
                  <Pressable onPress={() => setEditing(false)} hitSlop={8}>
                    <Text style={{ color: theme.textSecondary, fontSize: 13 }}>Cancel</Text>
                  </Pressable>
                  <Pressable onPress={saveNotes} hitSlop={8}>
                    <Text style={{ color: theme.focusRing, fontWeight: "600", fontSize: 13 }}>
                      Save
                    </Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Pressable
                    onPress={() => {
                      setDraftBody(currentMarkdown);
                      setEditing(true);
                    }}
                    hitSlop={8}
                  >
                    <Ionicons name="create-outline" size={17} color={theme.textPrimary} />
                  </Pressable>
                  {activePage ? (
                    <Pressable
                      onPress={() =>
                        deleteTaskPage.mutate({ taskId: shown.id, pageId: activePage.id })
                      }
                      hitSlop={8}
                    >
                      <Ionicons name="trash-outline" size={16} color={theme.p1Urgent} />
                    </Pressable>
                  ) : null}
                </>
              )}
            </View>
          </View>

          {editing ? (
            <TextInput
              value={draftBody}
              onChangeText={setDraftBody}
              multiline
              autoFocus
              placeholder="Write Markdown notes..."
              placeholderTextColor={theme.textTertiary}
              style={[
                styles.editor,
                {
                  color: theme.textPrimary,
                  backgroundColor: theme.bgCanvas,
                  borderColor: theme.borderHairline,
                },
              ]}
            />
          ) : (
            <MarkdownView markdown={currentMarkdown} emptyPlaceholder="Tap the pencil to add notes." />
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  headerTitle: { fontSize: 15, fontWeight: "600" },
  flex1: { flex: 1 },
  body: { padding: 14, gap: 14 },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: RADII.checkbox,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  titleInput: { flex: 1, fontSize: 20, fontWeight: "700", lineHeight: 26 },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 7 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 31,
    paddingHorizontal: 11,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: "600" },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  tabPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 32,
    paddingHorizontal: 13,
    borderRadius: RADII.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabText: { fontSize: 13, fontWeight: "600" },
  addTabRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 8,
    borderRadius: RADII.row,
    borderWidth: StyleSheet.hairlineWidth,
  },
  addTabInput: { flex: 1, fontSize: 14, paddingHorizontal: 6 },
  smallBtn: { paddingHorizontal: 14, height: 32, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  card: {
    borderRadius: RADII.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 12,
  },
  cardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  cardHeaderTitle: { fontSize: 12, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.4 },
  cardTools: { flexDirection: "row", alignItems: "center", gap: 14 },
  editor: {
    minHeight: 160,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.control,
    padding: 12,
    fontSize: 14,
    lineHeight: 20,
    textAlignVertical: "top",
  },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
