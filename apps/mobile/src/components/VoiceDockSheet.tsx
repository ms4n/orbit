import React, { useEffect, useRef, useState } from "react";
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
import { useRouter } from "expo-router";
import * as Crypto from "expo-crypto";
import { Ionicons } from "@expo/vector-icons";
import { AudioModule, RecordingPresets, useAudioRecorder } from "expo-audio";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { useOrbitMutations } from "../hooks/useOrbitData";
import {
  canUndoActions,
  isReportAction,
  sendAssistantCommand,
  sendAssistantVoice,
  undoAssistantActions,
  type AssistantAction,
  type AssistantAttachment,
  type AssistantResult,
} from "../lib/assistantApi";
import { reportsApi } from "../lib/reportsApi";
import {
  listVoiceBackups,
  removeVoiceBackup,
  saveVoiceBackup,
  type VoiceBackupClip,
} from "../lib/voiceBackup";
import { useWorkspace } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";
import { syncOrbitVoiceWidget } from "../widgets/OrbitVoiceWidget";
import {
  saveLastVoiceActionState,
  summarizeAssistantResult,
} from "../widgets/voiceWidgetTypes";
import { OrbitOrb } from "./OrbitOrb";

interface Turn extends AssistantResult {
  id: string;
  undone?: boolean;
}

export function VoiceDockSheet() {
  const router = useRouter();
  const { theme } = useOrbitTheme();
  const { voiceOpen, voiceDraft, clearVoiceDraft, setVoiceOpen, screenContext } = useWorkspace();
  const { invalidateAll } = useOrbitMutations();

  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<AssistantAttachment[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [backups, setBackups] = useState<VoiceBackupClip[]>([]);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const refreshBackups = () => {
    listVoiceBackups()
      .then(setBackups)
      .catch(() => {});
  };

  useEffect(() => {
    if (voiceOpen) {
      refreshBackups();
      if (voiceDraft) {
        if (voiceDraft.text) setText(voiceDraft.text);
        if (voiceDraft.attachments?.length) setAttachments(voiceDraft.attachments);
        clearVoiceDraft();
      }
    }
  }, [voiceOpen, voiceDraft, clearVoiceDraft]);

  useEffect(() => {
    if (!recording) {
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      setElapsedSec(0);
      return;
    }
    timerRef.current = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [recording]);

  const close = async () => {
    if (recording) {
      setRecording(false);
      await recorder.stop().catch(() => {});
      await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    }
    setVoiceOpen(false);
  };

  const pushResult = (result: AssistantResult) => {
    setTurns((prev) => [...prev, { ...result, id: `${Date.now()}-${prev.length}` }]);
    invalidateAll();
    const widgetProps = summarizeAssistantResult(result);
    syncOrbitVoiceWidget(widgetProps);
    void saveLastVoiceActionState(result, widgetProps.lastAction, widgetProps.openUrl);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
  };

  const handleSendText = async () => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || busy) return;
    setBusy(true);
    const pendingAttachments = [...attachments];
    setText("");
    setAttachments([]);
    try {
      const result = await sendAssistantCommand(trimmed, screenContext, pendingAttachments);
      pushResult(result);
    } catch (err) {
      setText(trimmed);
      setAttachments(pendingAttachments);
      Alert.alert("Assistant error", err instanceof Error ? err.message : "Try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleVoice = async () => {
    if (busy) return;
    if (recording) {
      setRecording(false);
      setBusy(true);
      let capturedUri: string | null = null;
      const idemKey = Crypto.randomUUID();
      try {
        await recorder.stop();
        await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
        capturedUri = recorder.uri ?? null;
        if (!capturedUri) throw new Error("No audio captured.");
        const result = await sendAssistantVoice(capturedUri, screenContext, "audio/m4a", idemKey);
        pushResult(result);
      } catch (err) {
        if (capturedUri) {
          await saveVoiceBackup({
            id: idemKey,
            uri: capturedUri,
            idempotencyKey: idemKey,
            screenContext,
            createdAt: new Date().toISOString(),
            error: err instanceof Error ? err.message : "Upload failed",
          });
          refreshBackups();
        }
        Alert.alert(
          "Voice command failed",
          capturedUri
            ? "Saved your recording locally so you can retry it."
            : err instanceof Error
              ? err.message
              : "Try again."
        );
      } finally {
        setBusy(false);
      }
      return;
    }

    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Microphone needed", "Allow microphone access in Settings to speak to Orbit.", [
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
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    } catch (err) {
      await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
      Alert.alert("Couldn't start mic", err instanceof Error ? err.message : "Try again.");
    }
  };

  const handleRetryBackup = async (clip: VoiceBackupClip) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await sendAssistantVoice(
        clip.uri,
        clip.screenContext,
        "audio/m4a",
        clip.idempotencyKey
      );
      await removeVoiceBackup(clip.id);
      refreshBackups();
      pushResult(result);
    } catch (err) {
      Alert.alert("Retry failed", err instanceof Error ? err.message : "Still offline.");
    } finally {
      setBusy(false);
    }
  };

  const handlePickImage = async () => {
    if (attachments.length >= 4) {
      Alert.alert("Limit reached", "Up to 4 images can be attached per command.");
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.8,
    });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    setUploading(true);
    try {
      const uploaded = await reportsApi.uploadFile(
        asset.uri,
        asset.fileName ?? `photo-${Date.now()}.jpg`,
        asset.mimeType ?? "image/jpeg"
      );
      setAttachments((prev) => [...prev, uploaded]);
    } catch (err) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setUploading(false);
    }
  };

  const handleUndo = async (turn: Turn) => {
    setUndoingId(turn.id);
    try {
      await undoAssistantActions(turn.actions);
      setTurns((prev) => prev.map((t) => (t.id === turn.id ? { ...t, undone: true } : t)));
      invalidateAll();
    } catch (err) {
      Alert.alert("Undo failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setUndoingId(null);
    }
  };

  const openActionTarget = (action: AssistantAction) => {
    if (isReportAction(action) && action.type !== "report_deleted") {
      setVoiceOpen(false);
      router.push(`/report/${action.reportId}`);
      return;
    }
    if ("taskId" in action && action.taskId && action.type !== "deleted") {
      setVoiceOpen(false);
      router.push(`/task/${action.taskId}`);
    }
  };

  const contextLabel = screenContext.reportId
    ? "Linked to open report"
    : screenContext.reportProjectId
      ? "Linked to open project"
      : screenContext.activeTeam
        ? `Team: ${screenContext.activeTeam}`
        : "Global workspace";

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  return (
    <Modal visible={voiceOpen} transparent animationType="slide" onRequestClose={close}>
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
            <View style={styles.titleWrap}>
              <OrbitOrb
                size={30}
                phase={busy ? "thinking" : recording ? "listening" : "idle"}
              />
              <View>
                <Text style={[styles.title, { color: theme.textPrimary }]}>Orbit Assistant</Text>
                <Text style={[styles.contextText, { color: theme.textSecondary }]}>
                  {contextLabel}
                </Text>
              </View>
            </View>
            <View style={styles.headerActions}>
              {turns.length > 0 ? (
                <Pressable onPress={() => setTurns([])} hitSlop={8}>
                  <Text style={{ color: theme.textSecondary, fontSize: 13 }}>Clear</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={close} hitSlop={10}>
                <Ionicons name="close" size={20} color={theme.textSecondary} />
              </Pressable>
            </View>
          </View>

          <ScrollView
            ref={scrollRef}
            style={styles.history}
            contentContainerStyle={styles.historyContent}
            keyboardShouldPersistTaps="handled"
          >
            {backups.map((clip) => (
              <View
                key={clip.id}
                style={[
                  styles.backupCard,
                  { backgroundColor: "rgba(255,159,10,0.14)", borderColor: theme.p2High },
                ]}
              >
                <View style={styles.backupMeta}>
                  <Ionicons name="mic-outline" size={16} color={theme.p2High} />
                  <Text numberOfLines={1} style={[styles.backupText, { color: theme.textPrimary }]}>
                    Unsent voice clip · {new Date(clip.createdAt).toLocaleTimeString()}
                  </Text>
                </View>
                <View style={styles.backupActions}>
                  <Pressable
                    onPress={() => {
                      void removeVoiceBackup(clip.id).then(refreshBackups);
                    }}
                  >
                    <Text style={{ color: theme.textSecondary, fontSize: 12, fontWeight: "600" }}>
                      Discard
                    </Text>
                  </Pressable>
                  <Pressable onPress={() => { void handleRetryBackup(clip); }}>
                    <Text style={{ color: theme.focusRing, fontSize: 12, fontWeight: "700" }}>
                      Retry
                    </Text>
                  </Pressable>
                </View>
              </View>
            ))}
            {turns.length === 0 ? (
              <View style={styles.empty}>
                <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                  Speak or type anything
                </Text>
                <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                  "Add a bug for checkout crash", "Move my overdue tasks to tomorrow", or "Summarize what's in progress."
                </Text>
              </View>
            ) : (
              turns.map((turn) => (
                <View key={turn.id} style={styles.turn}>
                  {turn.transcript ? (
                    <View
                      style={[
                        styles.userBubble,
                        { backgroundColor: theme.bgActive, borderColor: theme.borderHairline },
                      ]}
                    >
                      <Text style={[styles.userText, { color: theme.textPrimary }]}>
                        {turn.transcript}
                      </Text>
                    </View>
                  ) : null}

                  <View
                    style={[
                      styles.assistantBubble,
                      { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
                    ]}
                  >
                    <Text style={[styles.replyText, { color: theme.textPrimary }]}>
                      {turn.reply}
                    </Text>

                    {turn.actions.length > 0 ? (
                      <View style={styles.actionsWrap}>
                        {turn.actions.map((a, idx) => (
                          <Pressable
                            key={idx}
                            onPress={() => openActionTarget(a)}
                            style={[
                              styles.actionChip,
                              { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
                            ]}
                          >
                            <Ionicons name="checkmark-circle" size={14} color={theme.statusSuccess} />
                            <Text numberOfLines={1} style={[styles.actionChipText, { color: theme.textPrimary }]}>
                              {isReportAction(a) ? `#${a.number} ${a.title}` : a.title}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}

                    {canUndoActions(turn.actions) ? (
                      <Pressable
                        disabled={turn.undone || undoingId === turn.id}
                        onPress={() => handleUndo(turn)}
                        style={styles.undoRow}
                      >
                        <Ionicons
                          name="arrow-undo-outline"
                          size={14}
                          color={turn.undone ? theme.textTertiary : theme.focusRing}
                        />
                        <Text
                          style={[
                            styles.undoText,
                            { color: turn.undone ? theme.textTertiary : theme.focusRing },
                          ]}
                        >
                          {turn.undone ? "Undone" : undoingId === turn.id ? "Undoing..." : "Undo"}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ))
            )}
            {busy ? (
              <View style={styles.thinkingRow}>
                <ActivityIndicator size="small" color={theme.focusRing} />
                <Text style={[styles.thinkingText, { color: theme.textSecondary }]}>
                  Thinking...
                </Text>
              </View>
            ) : null}
          </ScrollView>

          {attachments.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.attachRow}
            >
              {attachments.map((att, idx) => (
                <View
                  key={att.url}
                  style={[
                    styles.attachChip,
                    { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
                  ]}
                >
                  <Ionicons name="image-outline" size={13} color={theme.focusRing} />
                  <Text numberOfLines={1} style={[styles.attachName, { color: theme.textPrimary }]}>
                    {att.name}
                  </Text>
                  <Pressable
                    onPress={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    hitSlop={6}
                  >
                    <Ionicons name="close-circle" size={15} color={theme.textTertiary} />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          ) : null}

          {recording ? (
            <View
              style={[
                styles.recordingBar,
                { backgroundColor: "rgba(255,69,58,0.14)", borderColor: theme.p1Urgent },
              ]}
            >
              <View style={[styles.recDot, { backgroundColor: theme.p1Urgent }]} />
              <Text style={[styles.recText, { color: theme.textPrimary }]}>
                Listening {formatDuration(elapsedSec)}
              </Text>
              <Pressable
                onPress={async () => {
                  setRecording(false);
                  await recorder.stop().catch(() => {});
                }}
                style={styles.recCancel}
              >
                <Text style={{ color: theme.textSecondary, fontWeight: "600", fontSize: 13 }}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={handleToggleVoice}
                style={[styles.recSend, { backgroundColor: theme.p1Urgent }]}
              >
                <Ionicons name="send" size={14} color="#FFFFFF" />
                <Text style={{ color: "#FFFFFF", fontWeight: "600", fontSize: 13 }}>Send</Text>
              </Pressable>
            </View>
          ) : (
            <View
              style={[
                styles.composer,
                { backgroundColor: theme.bgCanvas, borderColor: theme.borderStrong },
              ]}
            >
              <Pressable onPress={handlePickImage} disabled={uploading || busy} style={styles.compBtn}>
                {uploading ? (
                  <ActivityIndicator size="small" color={theme.textSecondary} />
                ) : (
                  <Ionicons name="image-outline" size={20} color={theme.textSecondary} />
                )}
              </Pressable>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder="Ask Orbit or give a command..."
                placeholderTextColor={theme.textTertiary}
                multiline
                style={[styles.compInput, { color: theme.textPrimary }]}
              />
              {text.trim() || attachments.length > 0 ? (
                <Pressable
                  disabled={busy}
                  onPress={handleSendText}
                  style={[styles.sendCircle, { backgroundColor: theme.accentPrimary }]}
                >
                  <Ionicons name="arrow-up" size={18} color={theme.accentContrast} />
                </Pressable>
              ) : (
                <Pressable
                  disabled={busy}
                  onPress={handleToggleVoice}
                  style={[styles.micCircle, { backgroundColor: theme.focusRing }]}
                >
                  <Ionicons name="mic" size={18} color="#FFFFFF" />
                </Pressable>
              )}
            </View>
          )}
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
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 28,
    maxHeight: "86%",
    minHeight: 380,
    gap: 10,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(142,142,147,0.4)",
    alignSelf: "center",
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  titleWrap: { flexDirection: "row", alignItems: "center", gap: 10 },
  title: { fontSize: 16, fontWeight: "700" },
  contextText: { fontSize: 11 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 14 },
  history: { flexGrow: 1, maxHeight: 360 },
  historyContent: { gap: 12, paddingVertical: 8 },
  empty: { paddingVertical: 30, alignItems: "center", gap: 8, paddingHorizontal: 14 },
  emptyTitle: { fontSize: 15, fontWeight: "600" },
  emptySub: { fontSize: 13, textAlign: "center", lineHeight: 19 },
  turn: { gap: 6 },
  userBubble: {
    alignSelf: "flex-end",
    maxWidth: "84%",
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  userText: { fontSize: 14, lineHeight: 20 },
  assistantBubble: {
    alignSelf: "flex-start",
    width: "100%",
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 10,
  },
  replyText: { fontSize: 14, lineHeight: 20 },
  actionsWrap: { gap: 6 },
  actionChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADII.control,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionChipText: { flex: 1, fontSize: 13, fontWeight: "500" },
  undoRow: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start" },
  undoText: { fontSize: 12, fontWeight: "600" },
  thinkingRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
  thinkingText: { fontSize: 13 },
  attachRow: { gap: 8, paddingBottom: 2 },
  attachChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    height: 30,
    borderRadius: RADII.pill,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 180,
  },
  attachName: { fontSize: 12, flexShrink: 1 },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    borderWidth: 1,
    borderRadius: 24,
    paddingLeft: 8,
    paddingRight: 6,
    paddingVertical: 6,
  },
  compBtn: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  compInput: { flex: 1, fontSize: 15, maxHeight: 110, paddingVertical: 6 },
  sendCircle: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  micCircle: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  recordingBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderRadius: 24,
    paddingHorizontal: 14,
    height: 48,
  },
  recDot: { width: 10, height: 10, borderRadius: 5 },
  recText: { flex: 1, fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
  recCancel: { paddingHorizontal: 8 },
  backupCard: {
    borderRadius: RADII.row,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 6,
  },
  backupMeta: { flexDirection: "row", alignItems: "center", gap: 6 },
  backupText: { flex: 1, fontSize: 12, fontWeight: "600" },
  backupActions: { flexDirection: "row", justifyContent: "flex-end", gap: 16 },
  recSend: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    height: 32,
    borderRadius: 16,
  },
});
