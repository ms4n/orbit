import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { getLocalToday, parseQuickCapture } from "@orbit/shared";
import { useBootstrap, useOrbitMutations } from "../hooks/useOrbitData";
import { useWorkspace } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";

export function QuickCaptureSheet() {
  const { theme } = useOrbitTheme();
  const {
    quickCaptureOpen,
    quickCaptureDraft,
    clearQuickCaptureDraft,
    setQuickCaptureOpen,
    taskView,
  } = useWorkspace();
  const { data: bootstrap } = useBootstrap();
  const { createTask } = useOrbitMutations();

  const [raw, setRaw] = useState("");
  const [notes, setNotes] = useState("");
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);

  useEffect(() => {
    if (quickCaptureOpen) {
      setDismissedIds([]);
      if (quickCaptureDraft) {
        if (quickCaptureDraft.text) setRaw(quickCaptureDraft.text);
        if (quickCaptureDraft.notes) setNotes(quickCaptureDraft.notes);
        clearQuickCaptureDraft();
      }
    }
  }, [quickCaptureOpen, quickCaptureDraft, clearQuickCaptureDraft]);

  const parsed = useMemo(() => {
    if (!raw.trim()) return null;
    return parseQuickCapture(raw, { dismissedTokenIds: new Set(dismissedIds) });
  }, [raw, dismissedIds]);

  const matchedProject = useMemo(() => {
    if (!parsed?.projectQuery || !bootstrap?.projects) return null;
    const q = parsed.projectQuery.toLowerCase();
    return (
      bootstrap.projects.find((p) => !p.archivedAt && p.name.toLowerCase() === q) ??
      bootstrap.projects.find((p) => !p.archivedAt && p.name.toLowerCase().includes(q)) ??
      null
    );
  }, [parsed?.projectQuery, bootstrap?.projects]);

  const close = () => {
    setQuickCaptureOpen(false);
  };

  const handleSubmit = async () => {
    const text = raw.trim();
    if (!text) return;
    const p = parseQuickCapture(text, { dismissedTokenIds: new Set(dismissedIds) });

    // Only default to Today when capturing from Today/My Work; otherwise land in Inbox (null)!
    const defaultDate = taskView === "today" || taskView === "my-work" ? getLocalToday() : null;
    const defaultProjectId = taskView.startsWith("project:") ? taskView.slice("project:".length) : null;

    try {
      await createTask.mutateAsync({
        title: p.title || text,
        description: notes.trim() || null,
        priority: p.priority ?? 3,
        scheduledDate: p.scheduledDate ?? defaultDate,
        deadline: p.deadline,
        estimatedMinutes: p.estimatedMinutes,
        status: p.status,
        projectId: matchedProject?.id ?? defaultProjectId,
        labelNames: p.labelNames.length > 0 ? p.labelNames : undefined,
      });
      setRaw("");
      setNotes("");
      setDismissedIds([]);
      close();
    } catch (err) {
      Alert.alert("Couldn't create task", err instanceof Error ? err.message : "Try again.");
    }
  };

  return (
    <Modal visible={quickCaptureOpen} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Pressable style={[styles.scrim, { backgroundColor: theme.bgScrim }]} onPress={close} />
        <View
          style={[
            styles.sheet,
            { backgroundColor: theme.bgSurface, borderColor: theme.borderStrong },
          ]}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={[styles.headerTitle, { color: theme.textPrimary }]}>Quick Capture</Text>
            <Pressable onPress={close} hitSlop={10}>
              <Ionicons name="close" size={20} color={theme.textSecondary} />
            </Pressable>
          </View>

          <TextInput
            autoFocus
            value={raw}
            onChangeText={setRaw}
            placeholder="Ship mobile app tomorrow p1 #work @ios 30m"
            placeholderTextColor={theme.textTertiary}
            returnKeyType="done"
            onSubmitEditing={handleSubmit}
            style={[
              styles.input,
              {
                color: theme.textPrimary,
                backgroundColor: theme.bgCanvas,
                borderColor: theme.borderHairline,
              },
            ]}
          />

          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="Optional notes (Markdown supported)..."
            placeholderTextColor={theme.textTertiary}
            multiline
            style={[
              styles.notesInput,
              {
                color: theme.textPrimary,
                backgroundColor: theme.bgCanvas,
                borderColor: theme.borderHairline,
              },
            ]}
          />

          {parsed && parsed.tokens.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chips}
            >
              {parsed.tokens.map((tok) => (
                <Pressable
                  key={tok.id}
                  onPress={() => setDismissedIds((prev) => [...prev, tok.id])}
                  style={[
                    styles.chip,
                    { backgroundColor: theme.accentSoft, borderColor: theme.borderHairline },
                  ]}
                >
                  <Text style={[styles.chipText, { color: theme.textPrimary }]}>
                    {tok.kind === "project" && matchedProject
                      ? `# ${matchedProject.name}`
                      : tok.label}{" "}
                    ×
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : (
            <Text style={[styles.hint, { color: theme.textTertiary }]}>
              Supports: tomorrow, fri, p1-p4, #project, @label, 30m, waiting
            </Text>
          )}

          <View style={styles.footer}>
            <Pressable
              onPress={close}
              style={[styles.secondaryBtn, { borderColor: theme.borderHairline }]}
            >
              <Text style={[styles.secondaryText, { color: theme.textSecondary }]}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={!raw.trim() || createTask.isPending}
              onPress={handleSubmit}
              style={[
                styles.primaryBtn,
                {
                  backgroundColor: theme.accentPrimary,
                  opacity: !raw.trim() || createTask.isPending ? 0.45 : 1,
                },
              ]}
            >
              {createTask.isPending ? (
                <ActivityIndicator color={theme.accentContrast} size="small" />
              ) : (
                <Text style={[styles.primaryText, { color: theme.accentContrast }]}>Add Task</Text>
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  scrim: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  sheet: {
    borderTopLeftRadius: RADII.sheet,
    borderTopRightRadius: RADII.sheet,
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 28,
    gap: 12,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(142,142,147,0.4)",
    alignSelf: "center",
    marginBottom: 4,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "600",
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.row,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  notesInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.row,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    minHeight: 72,
    textAlignVertical: "top",
  },
  chips: {
    gap: 6,
    paddingVertical: 2,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipText: {
    fontSize: 12,
    fontWeight: "500",
  },
  hint: {
    fontSize: 12,
  },
  footer: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 4,
  },
  secondaryBtn: {
    paddingHorizontal: 16,
    height: 40,
    borderRadius: RADII.control,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryText: {
    fontSize: 14,
    fontWeight: "500",
  },
  primaryBtn: {
    paddingHorizontal: 20,
    height: 40,
    borderRadius: RADII.control,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 100,
  },
  primaryText: {
    fontSize: 14,
    fontWeight: "600",
  },
});
