import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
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
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import * as Crypto from "expo-crypto";
import { AudioModule, RecordingPresets, useAudioRecorder } from "expo-audio";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { useOrbitMutations, useReports } from "../hooks/useOrbitData";
import {
  canUndoActions,
  isReportAction,
  sendAssistantCommand,
  sendAssistantVoice,
  undoAssistantActions,
  type AssistantAction,
  type AssistantAttachment,
  type AssistantResult,
  type AssistantScreenContext,
} from "../lib/assistantApi";
import { haptics } from "../lib/haptics";
import { reportsApi } from "../lib/reportsApi";
import { listVoiceBackups, removeVoiceBackup, saveVoiceBackup, type VoiceBackupClip } from "../lib/voiceBackup";
import { useWorkspace } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { TYPE } from "../theme/tokens";
import { syncOrbitVoiceWidget } from "../widgets/OrbitVoiceWidget";
import { saveLastVoiceActionState, summarizeAssistantResult } from "../widgets/voiceWidgetTypes";
import { Icon } from "./icons/Icon";
import { VoiceThinkBars } from "./OrbitOrb";
import { Glass } from "./ui";

interface Turn extends AssistantResult {
  id: string;
  undone?: boolean;
}

/** Dock geometry (see OrbitDock): 60 tall, 10 above it for the composer. */
const DOCK_HEIGHT = 60;
const STACK_GAP = 10;
const LIMIT_SECONDS = 60;
const LIMIT_WARN_SECONDS = 50;
const MAX_ATTACHMENTS = 4;

/**
 * The voice composer: web `VoiceDock`'s typing box. A glass pill floating
 * directly above the dock, `[clip] tell orbit what to do [mic] [send]`, with
 * the reply, unsent recordings and the attached report stacked above it.
 */
export function VoiceDockSheet() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme, mode } = useOrbitTheme();
  const { voiceOpen, voiceDraft, clearVoiceDraft, setVoiceOpen, screenContext } = useWorkspace();
  const { invalidateAll } = useOrbitMutations();
  const { data: reportsData } = useReports();

  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<AssistantAttachment[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [backups, setBackups] = useState<VoiceBackupClip[]>([]);
  const [hiddenBackups, setHiddenBackups] = useState<string[]>([]);
  const [detachedId, setDetachedId] = useState<string | null>(null);
  const [keyboardUp, setKeyboardUp] = useState(false);

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const refreshBackups = () => {
    listVoiceBackups()
      .then(setBackups)
      .catch(() => {});
  };

  useEffect(() => {
    if (!voiceOpen) return;
    refreshBackups();
    setError(null);
    if (voiceDraft) {
      if (voiceDraft.text) setText(voiceDraft.text);
      if (voiceDraft.attachments?.length) setAttachments(voiceDraft.attachments);
      clearVoiceDraft();
    }
  }, [voiceOpen, voiceDraft, clearVoiceDraft]);

  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () =>
      setKeyboardUp(true)
    );
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () =>
      setKeyboardUp(false)
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    if (!recording) {
      setElapsedSec(0);
      return;
    }
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);

  const attached =
    screenContext.reportId && screenContext.reportId !== detachedId
      ? (reportsData?.reports ?? []).find((r) => r.id === screenContext.reportId)
      : undefined;
  /** The context that rides along: the open report is left out once detached. */
  const commandContext = (): AssistantScreenContext => {
    if (!screenContext.reportId || screenContext.reportId !== detachedId) return screenContext;
    const { reportId: _omit, ...rest } = screenContext;
    return rest;
  };

  const stopRecorder = async (): Promise<string | null> => {
    setRecording(false);
    await recorder.stop().catch(() => {});
    await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    return recorder.uri ?? null;
  };

  const close = async () => {
    if (recording) await stopRecorder();
    Keyboard.dismiss();
    setVoiceOpen(false);
  };

  const pushResult = (result: AssistantResult) => {
    setError(null);
    setTurns((prev) => [...prev, { ...result, id: `${Date.now()}-${prev.length}` }].slice(-3));
    invalidateAll();
    const widgetProps = summarizeAssistantResult(result);
    syncOrbitVoiceWidget(widgetProps);
    void saveLastVoiceActionState(result, widgetProps.lastAction, widgetProps.openUrl);
    haptics.success();
  };

  const sendCommand = async (raw: string) => {
    const trimmed = raw.trim();
    if ((!trimmed && attachments.length === 0) || busy) return;
    setBusy(true);
    setError(null);
    const pendingAttachments = [...attachments];
    setText("");
    setAttachments([]);
    try {
      pushResult(await sendAssistantCommand(trimmed, commandContext(), pendingAttachments));
    } catch (err) {
      setText(trimmed);
      setAttachments(pendingAttachments);
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  /** Keeps a recording that could not be used, so it can be retried as a voice command. */
  const backupClip = async (uri: string, reason: string) => {
    const idemKey = Crypto.randomUUID();
    await saveVoiceBackup({
      id: idemKey,
      uri,
      idempotencyKey: idemKey,
      screenContext: commandContext(),
      createdAt: new Date().toISOString(),
      error: reason,
    });
    refreshBackups();
  };

  /** Mic off: the words go into the box to edit. With `thenSend` they are sent straight away. */
  const stopVoice = async (thenSend: boolean) => {
    if (!recording || committing) return;
    setCommitting(true);
    let uri: string | null = null;
    try {
      uri = await stopRecorder();
      if (!uri) throw new Error("No audio captured.");
      const heard = (await reportsApi.transcribe(uri)).trim();
      const next = [text.trim(), heard].filter(Boolean).join(" ");
      if (thenSend) {
        setCommitting(false);
        await sendCommand(next);
      } else {
        setText(next);
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Couldn't reach Orbit.";
      if (uri) await backupClip(uri, reason);
      else setError(reason);
    } finally {
      setCommitting(false);
    }
  };

  const startVoice = async () => {
    if (busy || committing) return;
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setError("Microphone is turned off for Orbit. Tap here to open Settings, or type instead.");
      return;
    }
    try {
      await AudioModule.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
      setError(null);
      haptics.medium();
    } catch (err) {
      await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
      setError(err instanceof Error ? err.message : "Couldn't start the microphone.");
    }
  };

  // The one-minute stop: the words land in the box, nothing is sent on its own.
  useEffect(() => {
    if (recording && elapsedSec >= LIMIT_SECONDS) void stopVoice(false);
    // stopVoice reads the latest state at call time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, elapsedSec]);

  const handleSend = () => {
    haptics.light();
    if (recording) void stopVoice(true);
    else void sendCommand(text);
  };

  const handleRetryBackup = async (clip: VoiceBackupClip) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await sendAssistantVoice(clip.uri, clip.screenContext, "audio/m4a", clip.idempotencyKey);
      await removeVoiceBackup(clip.id);
      refreshBackups();
      pushResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Still offline. The recording is kept.");
    } finally {
      setBusy(false);
    }
  };

  const handlePickImage = async () => {
    if (attachments.length >= MAX_ATTACHMENTS) {
      setError(`Up to ${MAX_ATTACHMENTS} images can ride along with one command.`);
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.8 });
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
      setError(err instanceof Error ? err.message : "Upload failed. Try again.");
    } finally {
      setUploading(false);
      inputRef.current?.focus();
    }
  };

  const handleUndo = async (turn: Turn) => {
    setUndoingId(turn.id);
    try {
      await undoAssistantActions(turn.actions);
      setTurns((prev) => prev.map((t) => (t.id === turn.id ? { ...t, undone: true } : t)));
      invalidateAll();
      haptics.success();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Undo failed. Try again.");
    } finally {
      setUndoingId(null);
    }
  };

  const openActionTarget = (action: AssistantAction) => {
    if (isReportAction(action) && action.type !== "report_deleted") {
      void close();
      router.push(`/report/${action.reportId}`);
      return;
    }
    if ("taskId" in action && action.taskId && action.type !== "deleted") {
      void close();
      router.push(`/task/${action.taskId}`);
    }
  };

  if (!voiceOpen) return null;

  const expanded = attachments.length > 0 || text.includes("\n") || text.length > 30;
  const canSend = !busy && !uploading && !committing && (recording || text.trim().length > 0 || attachments.length > 0);
  const unsent = backups.find((b) => !hiddenBackups.includes(b.id));
  const green = theme.voiceGreen;
  const mins = Math.floor(elapsedSec / 60);
  const secs = String(elapsedSec % 60).padStart(2, "0");
  const micDenied = Boolean(error?.startsWith("Microphone is turned off"));
  const restBottom = Math.max(insets.bottom - 12, 14) + DOCK_HEIGHT + STACK_GAP;

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => void close()}>
      <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <Pressable accessibilityLabel="Close" style={StyleSheet.absoluteFill} onPress={() => void close()} />
        <View
          pointerEvents="box-none"
          style={[styles.stack, { paddingBottom: keyboardUp ? STACK_GAP : restBottom, paddingTop: insets.top + 12 }]}
        >
          {turns.length > 0 ? (
            <ScrollView
              style={styles.turns}
              contentContainerStyle={styles.turnsContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {turns.map((turn) => (
                <Glass key={turn.id} radius={14} style={styles.bubble}>
                  <Pressable
                    accessibilityLabel="Dismiss"
                    onPress={() => setTurns((prev) => prev.filter((t) => t.id !== turn.id))}
                  >
                    {turn.transcript ? (
                      <Text numberOfLines={2} style={[TYPE.meta, styles.bubbleHeard, { color: theme.textTertiary }]}>
                        {turn.transcript}
                      </Text>
                    ) : null}
                    <Text style={[styles.bubbleText, { color: theme.textPrimary }]}>{turn.reply}</Text>
                  </Pressable>
                  {turn.actions.length > 0 ? (
                    <View style={styles.actions}>
                      {turn.actions.map((a, idx) => (
                        <Pressable
                          key={idx}
                          accessibilityRole="button"
                          onPress={() => openActionTarget(a)}
                          style={[styles.actionChip, { backgroundColor: theme.bgHover, borderColor: theme.borderHairline }]}
                        >
                          <Icon name="CheckCircle2" size={13} color={theme.statusSuccess} />
                          <Text numberOfLines={1} style={[styles.actionText, { color: theme.textPrimary }]}>
                            {isReportAction(a) ? `#${a.number} ${a.title}` : a.title}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                  {canUndoActions(turn.actions) ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={turn.undone || undoingId === turn.id}
                      hitSlop={8}
                      onPress={() => void handleUndo(turn)}
                      style={styles.undo}
                    >
                      <Icon name="Undo" size={13} color={turn.undone ? theme.textTertiary : green} />
                      <Text style={[styles.undoText, { color: turn.undone ? theme.textTertiary : green }]}>
                        {turn.undone ? "Undone" : undoingId === turn.id ? "Undoing…" : "Undo"}
                      </Text>
                    </Pressable>
                  ) : null}
                </Glass>
              ))}
            </ScrollView>
          ) : null}

          {error ? (
            <Glass radius={14} style={styles.bubble}>
              <Pressable
                accessibilityRole="alert"
                onPress={() => {
                  if (micDenied) Linking.openSettings().catch(() => {});
                  setError(null);
                }}
              >
                <Text style={[styles.bubbleText, { color: theme.p1Urgent }]}>{error}</Text>
              </Pressable>
            </Glass>
          ) : null}

          {unsent && !busy ? (
            <Glass radius={18} style={styles.card}>
              <View style={styles.cardTop}>
                <View style={[styles.cardBadge, { backgroundColor: theme.voiceGreenTint }]}>
                  <Icon name="WifiOff" size={16} color={green} />
                </View>
                <View style={styles.cardBody}>
                  <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>Didn't go through</Text>
                  <Text style={[styles.cardText, { color: theme.textSecondary }]}>
                    {unsent.error ?? "Couldn't reach Orbit."} Your recording is saved on this device.
                    {backups.length > 1 ? ` ${backups.length - 1} more waiting.` : ""}
                  </Text>
                </View>
                <Pressable
                  accessibilityLabel="Later"
                  hitSlop={10}
                  onPress={() => setHiddenBackups((prev) => [...prev, unsent.id])}
                  style={styles.cardClose}
                >
                  <Icon name="X" size={14} color={theme.textTertiary} />
                </Pressable>
              </View>
              <View style={styles.cardActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void handleRetryBackup(unsent)}
                  style={styles.retry}
                >
                  <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
                    <Defs>
                      <LinearGradient id="voiceRetry" x1="0" y1="0" x2="0" y2="1">
                        <Stop offset="0" stopColor="#7FB534" />
                        <Stop offset="1" stopColor="#4A7F0E" />
                      </LinearGradient>
                    </Defs>
                    <Rect width="100%" height="100%" fill="url(#voiceRetry)" />
                  </Svg>
                  <Icon name="RotateCcw" size={16} color="#FFFFFF" />
                  <Text style={styles.retryText}>Retry</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void removeVoiceBackup(unsent.id).then(refreshBackups)}
                  style={[styles.discard, { backgroundColor: theme.bgHover }]}
                >
                  <Text style={[styles.discardText, { color: theme.textSecondary }]}>Discard</Text>
                </Pressable>
              </View>
            </Glass>
          ) : null}

          {attached && !busy ? (
            <View style={[styles.reportChip, { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline }]}>
              <Text style={[styles.reportChipText, styles.tabular, { color: theme.textSecondary }]}>
                #{attached.number}
              </Text>
              <Text numberOfLines={1} style={[styles.reportChipText, styles.shrink, { color: theme.textSecondary }]}>
                {attached.title}
              </Text>
              <Pressable
                accessibilityLabel={`Leave #${attached.number} out of this command`}
                hitSlop={6}
                onPress={() => setDetachedId(attached.id)}
                style={styles.reportChipClose}
              >
                <Icon name="X" size={14} color={theme.textTertiary} />
              </Pressable>
            </View>
          ) : null}

          {recording && elapsedSec >= LIMIT_WARN_SECONDS ? (
            <Glass radius={20} style={styles.status}>
              <Text style={[styles.statusText, styles.tabular, { color: theme.textSecondary }]}>
                {mins}:{secs} · stops at 1:00
              </Text>
              <Pressable
                accessibilityLabel="Stop listening"
                hitSlop={6}
                onPress={() => void stopVoice(false)}
                style={styles.statusStop}
              >
                <View style={[styles.stopSquare, { backgroundColor: theme.textTertiary }]} />
              </Pressable>
            </Glass>
          ) : null}

          {busy ? (
            <Glass radius={21} style={styles.thinking}>
              <VoiceThinkBars dark={mode === "dark"} />
              <Text style={[styles.thinkingText, { color: theme.textPrimary }]}>Working on it</Text>
            </Glass>
          ) : (
            <Glass radius={expanded ? 22 : 24} style={styles.composer}>
              {attachments.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.strip}
                >
                  {attachments.map((att, idx) => (
                    <View key={att.url} style={styles.thumbWrap}>
                      <Image
                        source={{ uri: att.url }}
                        style={[styles.thumb, { backgroundColor: theme.bgHover }]}
                        contentFit="cover"
                      />
                      <Pressable
                        accessibilityLabel={`Remove ${att.name}`}
                        hitSlop={8}
                        onPress={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        style={[styles.thumbRemove, { backgroundColor: theme.bgElevatedSolid, borderColor: theme.borderStrong }]}
                      >
                        <Icon name="X" size={10} color={theme.textSecondary} />
                      </Pressable>
                    </View>
                  ))}
                </ScrollView>
              ) : null}
              {/* One tree, two arrangements, so the field keeps its focus when the box changes shape. */}
              <View style={expanded ? styles.composeCard : styles.composePill}>
                <TextInput
                  ref={inputRef}
                  value={text}
                  onChangeText={setText}
                  autoFocus
                  multiline
                  placeholder={recording ? "listening…" : "tell orbit what to do"}
                  placeholderTextColor={theme.textTertiary}
                  selectionColor={theme.focusRing}
                  accessibilityLabel="Type a command"
                  style={[
                    styles.input,
                    expanded ? styles.inputCard : styles.inputPill,
                    { color: theme.textPrimary },
                  ]}
                />
                <View style={[styles.composeActions, expanded && styles.composeActionsCard]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: recording, busy: committing }}
                    accessibilityLabel={committing ? "Writing in your last words" : recording ? "Stop voice input" : "Speak"}
                    onPress={() => {
                      haptics.light();
                      if (recording) void stopVoice(false);
                      else void startVoice();
                    }}
                    style={[styles.round, recording && { backgroundColor: theme.voiceGreenTint }]}
                  >
                    {committing ? (
                      <ActivityIndicator size="small" color={theme.textSecondary} />
                    ) : (
                      <Icon
                        name="Mic"
                        size={18}
                        color={recording ? green : theme.textTertiary}
                        strokeWidth={recording ? 1.9 : 1.6}
                      />
                    )}
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uploading ? "Uploading files" : "Send"}
                    disabled={!canSend}
                    onPress={handleSend}
                    style={[styles.round, { backgroundColor: theme.accentPrimary }, !canSend && styles.disabled]}
                  >
                    {uploading ? (
                      <ActivityIndicator size="small" color={theme.accentContrast} />
                    ) : (
                      <Icon name="ArrowUp" size={16} color={theme.accentContrast} />
                    )}
                  </Pressable>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Attach files"
                  disabled={uploading}
                  onPress={() => {
                    haptics.light();
                    void handlePickImage();
                  }}
                  style={[styles.round, styles.clip]}
                >
                  <Icon name="Paperclip" size={18} color={theme.textTertiary} />
                </Pressable>
              </View>
            </Glass>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  tabular: { fontVariant: ["tabular-nums"] },
  shrink: { flexShrink: 1 },
  stack: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "flex-end",
    gap: STACK_GAP,
    paddingHorizontal: 14,
  },
  turns: { flexGrow: 0, alignSelf: "stretch" },
  turnsContent: { alignItems: "flex-end", gap: STACK_GAP },
  bubble: { maxWidth: "100%", paddingHorizontal: 14, paddingVertical: 10 },
  bubbleHeard: { marginBottom: 4 },
  bubbleText: { fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  actionChip: {
    height: 28,
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 9,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionText: { fontSize: 12.5, fontWeight: "500", flexShrink: 1 },
  undo: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 8, alignSelf: "flex-start" },
  undoText: { fontSize: 12.5, fontWeight: "600" },
  card: { alignSelf: "stretch", padding: 14 },
  cardTop: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  cardBadge: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  cardBody: { flex: 1, minWidth: 0, paddingTop: 2 },
  cardTitle: { fontSize: 14, lineHeight: 18, fontWeight: "600" },
  cardText: { fontSize: 12.5, lineHeight: 17, marginTop: 2 },
  cardClose: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", marginTop: -4, marginRight: -4 },
  cardActions: { flexDirection: "row", gap: 8, marginTop: 12 },
  retry: {
    flex: 1,
    height: 40,
    borderRadius: 20,
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  retryText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
  discard: { height: 40, paddingHorizontal: 16, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  discardText: { fontSize: 14, fontWeight: "500" },
  reportChip: {
    height: 32,
    maxWidth: 280,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingLeft: 10,
    paddingRight: 2,
    borderRadius: 16,
    borderWidth: 1,
  },
  reportChipText: { fontSize: 13, fontWeight: "500" },
  reportChipClose: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  status: { height: 40, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 14, paddingRight: 4 },
  statusText: { fontSize: 13.5 },
  statusStop: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  stopSquare: { width: 8, height: 8, borderRadius: 2 },
  thinking: { height: 42, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 14, paddingRight: 16 },
  thinkingText: { fontSize: 13.5, lineHeight: 18, fontWeight: "500", letterSpacing: -0.13 },
  composer: { alignSelf: "stretch", minHeight: 48, padding: 6, gap: 4 },
  strip: { gap: 8, paddingLeft: 6, paddingRight: 4, paddingTop: 6 },
  thumbWrap: { width: 52, height: 52 },
  thumb: { width: 48, height: 48, borderRadius: 10, marginTop: 4 },
  thumbRemove: {
    position: "absolute",
    top: 0,
    right: 0,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  composePill: { flexDirection: "row", alignItems: "flex-end", gap: 4 },
  composeCard: { gap: 4 },
  input: { fontSize: 14, lineHeight: 20, paddingHorizontal: 6, paddingTop: 6, paddingBottom: 6, maxHeight: 132 },
  inputPill: { flex: 1, marginLeft: 40, marginBottom: 2 },
  inputCard: { alignSelf: "stretch" },
  composeActions: { flexDirection: "row", alignItems: "center", gap: 10 },
  composeActionsCard: { alignSelf: "flex-end", gap: 12 },
  round: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  clip: { position: "absolute", left: 0, bottom: 0 },
  disabled: { opacity: 0.3 },
});
