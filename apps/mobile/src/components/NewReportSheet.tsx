import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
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
import { AudioModule, RecordingPresets, useAudioRecorder } from "expo-audio";
import * as ImagePicker from "expo-image-picker";
import * as Haptics from "expo-haptics";
import {
  REPORT_PRIORITIES,
  REPORT_TYPE_LABELS,
  boardTypes,
  teamProjects,
  type ReportPriority,
  type ReportType,
} from "@orbit/shared";
import { useOrbitMutations, useReports } from "../hooks/useOrbitData";
import { reportsApi } from "../lib/reportsApi";
import { useWorkspace } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII, priorityColor } from "../theme/tokens";

export function NewReportSheet() {
  const { theme } = useOrbitTheme();
  const { newReportOpen, newReportProjectId, newReportDraft, clearNewReportDraft, closeNewReport, activeTeamId } =
    useWorkspace();
  const { data: reportsData } = useReports();
  const { createReport } = useOrbitMutations();

  const [type, setType] = useState<ReportType>("bug");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [priority, setPriority] = useState<ReportPriority | null>(null);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [composing, setComposing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const activeTeam = useMemo(
    () => (reportsData?.teams ?? []).find((t) => t.id === activeTeamId) ?? null,
    [reportsData?.teams, activeTeamId]
  );

  const availableTypes = useMemo<ReportType[]>(
    () => (activeTeam ? boardTypes(activeTeam.boardMode) : ["bug", "feature", "task"]),
    [activeTeam]
  );

  const projects = useMemo(
    () => teamProjects(reportsData?.projects ?? [], activeTeamId),
    [reportsData?.projects, activeTeamId]
  );

  useEffect(() => {
    if (newReportOpen) {
      setSelectedProjectIds(newReportProjectId ? [newReportProjectId] : []);
      if (!availableTypes.includes(type)) setType(availableTypes[0] ?? "bug");
      if (newReportDraft) {
        if (newReportDraft.title) setTitle(newReportDraft.title);
        if (newReportDraft.body) setBody(newReportDraft.body);
        clearNewReportDraft();
      }
    }
  }, [newReportOpen, newReportProjectId, newReportDraft, clearNewReportDraft, availableTypes, type]);

  const safeClose = async () => {
    if (recording) {
      setRecording(false);
      await recorder.stop().catch(() => {});
      await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    }
    closeNewReport();
  };

  const handleToggleDictate = async () => {
    if (recording) {
      setRecording(false);
      setTranscribing(true);
      try {
        await recorder.stop();
        await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
        const uri = recorder.uri;
        if (uri) {
          const text = await reportsApi.transcribe(uri);
          if (text.trim()) {
            setBody((prev) => (prev.trim() ? `${prev.trim()}\n\n${text.trim()}` : text.trim()));
          }
        }
      } catch (err) {
        Alert.alert("Dictation failed", err instanceof Error ? err.message : "Try again.");
      } finally {
        setTranscribing(false);
      }
      return;
    }

    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Microphone needed", "Allow microphone access in Settings to dictate reports.", [
        { text: "Cancel", style: "cancel" },
        { text: "Open Settings", onPress: () => Linking.openSettings().catch(() => {}) },
      ]);
      return;
    }
    try {
      await AudioModule.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } catch (err) {
      await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
      Alert.alert("Could not start recording", err instanceof Error ? err.message : "Try again.");
    }
  };

  const handleAiTidy = async () => {
    if (!body.trim() && !title.trim()) return;
    setComposing(true);
    try {
      const res = await reportsApi.compose({
        kind: "report",
        type,
        title: title.trim() || undefined,
        text: body.trim() || title.trim(),
      });
      if (res.title) setTitle(res.title);
      if (res.body) setBody(res.body);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      Alert.alert("AI Tidy failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setComposing(false);
    }
  };

  const handleAttachImage = async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.82,
    });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    setUploading(true);
    try {
      const uploaded = await reportsApi.uploadFile(
        asset.uri,
        asset.fileName ?? `screenshot-${Date.now()}.jpg`,
        asset.mimeType ?? "image/jpeg"
      );
      const md = `![${uploaded.name}](${uploaded.url})`;
      setBody((prev) => (prev.trim() ? `${prev.trim()}\n\n${md}` : md));
    } catch (err) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async () => {
    if (!title.trim()) return;
    try {
      await createReport.mutateAsync({
        type,
        title: title.trim(),
        body: body.trim(),
        priority,
        projects: selectedProjectIds.length > 0 ? selectedProjectIds : undefined,
        teams: activeTeamId ? [activeTeamId] : undefined,
      });
      setTitle("");
      setBody("");
      setPriority(null);
      setSelectedProjectIds([]);
      await safeClose();
    } catch (err) {
      Alert.alert("Couldn't file report", err instanceof Error ? err.message : "Try again.");
    }
  };

  return (
    <Modal visible={newReportOpen} transparent animationType="slide" onRequestClose={() => { void safeClose(); }}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Pressable
          style={[styles.scrim, { backgroundColor: theme.bgScrim }]}
          onPress={() => { void safeClose(); }}
        />
        <View
          style={[
            styles.sheet,
            { backgroundColor: theme.bgSurface, borderColor: theme.borderStrong },
          ]}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={[styles.headerTitle, { color: theme.textPrimary }]}>New Item</Text>
            <Pressable onPress={() => { void safeClose(); }} hitSlop={10}>
              <Ionicons name="close" size={20} color={theme.textSecondary} />
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollBody}>
            {availableTypes.length > 1 ? (
              <View style={styles.typeRow}>
                {availableTypes.map((t) => {
                  const active = type === t;
                  return (
                    <Pressable
                      key={t}
                      onPress={() => setType(t)}
                      style={[
                        styles.pill,
                        {
                          backgroundColor: active ? theme.accentPrimary : theme.bgCanvas,
                          borderColor: theme.borderHairline,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.pillText,
                          { color: active ? theme.accentContrast : theme.textSecondary },
                        ]}
                      >
                        {REPORT_TYPE_LABELS[t].one}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Short, clear title"
              placeholderTextColor={theme.textTertiary}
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
              value={body}
              onChangeText={setBody}
              placeholder="Describe what happened, steps, or goal (Markdown supported)..."
              placeholderTextColor={theme.textTertiary}
              multiline
              style={[
                styles.bodyInput,
                {
                  color: theme.textPrimary,
                  backgroundColor: theme.bgCanvas,
                  borderColor: theme.borderHairline,
                },
              ]}
            />

            <View style={styles.toolsRow}>
              <Pressable
                onPress={handleToggleDictate}
                disabled={transcribing}
                style={[
                  styles.toolBtn,
                  {
                    backgroundColor: recording ? "rgba(255,69,58,0.18)" : theme.bgCanvas,
                    borderColor: recording ? theme.p1Urgent : theme.borderHairline,
                  },
                ]}
              >
                {transcribing ? (
                  <ActivityIndicator size="small" color={theme.textPrimary} />
                ) : (
                  <Ionicons
                    name={recording ? "stop-circle" : "mic-outline"}
                    size={16}
                    color={recording ? theme.p1Urgent : theme.textPrimary}
                  />
                )}
                <Text
                  style={[
                    styles.toolText,
                    { color: recording ? theme.p1Urgent : theme.textPrimary },
                  ]}
                >
                  {recording ? "Stop" : transcribing ? "Transcribing..." : "Dictate"}
                </Text>
              </Pressable>

              <Pressable
                onPress={handleAiTidy}
                disabled={composing || (!body.trim() && !title.trim())}
                style={[
                  styles.toolBtn,
                  {
                    backgroundColor: theme.bgCanvas,
                    borderColor: theme.borderHairline,
                    opacity: composing || (!body.trim() && !title.trim()) ? 0.5 : 1,
                  },
                ]}
              >
                {composing ? (
                  <ActivityIndicator size="small" color={theme.focusRing} />
                ) : (
                  <Ionicons name="sparkles-outline" size={15} color={theme.focusRing} />
                )}
                <Text style={[styles.toolText, { color: theme.textPrimary }]}>AI Tidy</Text>
              </Pressable>

              <Pressable
                onPress={handleAttachImage}
                disabled={uploading}
                style={[
                  styles.toolBtn,
                  { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
                ]}
              >
                {uploading ? (
                  <ActivityIndicator size="small" color={theme.textPrimary} />
                ) : (
                  <Ionicons name="image-outline" size={16} color={theme.textPrimary} />
                )}
                <Text style={[styles.toolText, { color: theme.textPrimary }]}>Photo</Text>
              </Pressable>
            </View>

            <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>Priority</Text>
            <View style={styles.wrapRow}>
              <Pressable
                onPress={() => setPriority(null)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: priority === null ? theme.bgActive : theme.bgCanvas,
                    borderColor: theme.borderHairline,
                  },
                ]}
              >
                <Text style={[styles.chipText, { color: theme.textSecondary }]}>None</Text>
              </Pressable>
              {REPORT_PRIORITIES.map((p) => {
                const active = priority === p;
                return (
                  <Pressable
                    key={p}
                    onPress={() => setPriority(p)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? theme.bgActive : theme.bgCanvas,
                        borderColor: active ? priorityColor(p, theme) : theme.borderHairline,
                      },
                    ]}
                  >
                    <View
                      style={[styles.dot, { backgroundColor: priorityColor(p, theme) }]}
                    />
                    <Text style={[styles.chipText, { color: theme.textPrimary }]}>{p}</Text>
                  </Pressable>
                );
              })}
            </View>

            {projects.length > 0 ? (
              <>
                <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>Projects</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.projRow}
                >
                  {projects.map((proj) => {
                    const active = selectedProjectIds.includes(proj.id);
                    return (
                      <Pressable
                        key={proj.id}
                        onPress={() =>
                          setSelectedProjectIds((prev) =>
                            prev.includes(proj.id)
                              ? prev.filter((id) => id !== proj.id)
                              : [...prev, proj.id]
                          )
                        }
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.bgActive : theme.bgCanvas,
                            borderColor: active ? proj.color : theme.borderHairline,
                          },
                        ]}
                      >
                        <View style={[styles.dot, { backgroundColor: proj.color }]} />
                        <Text style={[styles.chipText, { color: theme.textPrimary }]}>
                          {proj.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <Pressable
              onPress={() => { void safeClose(); }}
              style={[styles.secondaryBtn, { borderColor: theme.borderHairline }]}
            >
              <Text style={[styles.secondaryText, { color: theme.textSecondary }]}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={!title.trim() || createReport.isPending}
              onPress={handleSubmit}
              style={[
                styles.primaryBtn,
                {
                  backgroundColor: theme.accentPrimary,
                  opacity: !title.trim() || createReport.isPending ? 0.45 : 1,
                },
              ]}
            >
              {createReport.isPending ? (
                <ActivityIndicator color={theme.accentContrast} size="small" />
              ) : (
                <Text style={[styles.primaryText, { color: theme.accentContrast }]}>Create</Text>
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: "flex-end" },
  scrim: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  sheet: {
    borderTopLeftRadius: RADII.sheet,
    borderTopRightRadius: RADII.sheet,
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 28,
    maxHeight: "88%",
    gap: 10,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(142,142,147,0.4)",
    alignSelf: "center",
    marginBottom: 4,
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerTitle: { fontSize: 16, fontWeight: "600" },
  scrollBody: { gap: 12, paddingBottom: 8 },
  typeRow: { flexDirection: "row", gap: 8 },
  pill: {
    flex: 1,
    height: 34,
    borderRadius: RADII.control,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  pillText: { fontSize: 13, fontWeight: "600" },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.row,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
  },
  bodyInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.row,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    minHeight: 110,
    textAlignVertical: "top",
  },
  toolsRow: { flexDirection: "row", gap: 8 },
  toolBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    height: 34,
    borderRadius: RADII.control,
    borderWidth: StyleSheet.hairlineWidth,
  },
  toolText: { fontSize: 13, fontWeight: "500" },
  sectionLabel: { fontSize: 12, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.4 },
  wrapRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  projRow: { gap: 8 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    height: 32,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  chipText: { fontSize: 13, textTransform: "capitalize" },
  dot: { width: 8, height: 8, borderRadius: 4 },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: 10, paddingTop: 4 },
  secondaryBtn: {
    paddingHorizontal: 16,
    height: 40,
    borderRadius: RADII.control,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryText: { fontSize: 14, fontWeight: "500" },
  primaryBtn: {
    paddingHorizontal: 22,
    height: 40,
    borderRadius: RADII.control,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 100,
  },
  primaryText: { fontSize: 14, fontWeight: "600" },
});
