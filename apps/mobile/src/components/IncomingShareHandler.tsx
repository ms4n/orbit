import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useIncomingShare } from "expo-sharing";
import { Ionicons } from "@expo/vector-icons";
import type { AssistantAttachment } from "../lib/assistantApi";
import { haptics } from "../lib/haptics";
import { reportsApi } from "../lib/reportsApi";
import { useWorkspace } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";
import { OrbitOrbSvg } from "./OrbitIcons";

/**
 * Receives screenshots, URLs, and text shared from any iOS/Android app
 * (WhatsApp, Slack, Safari, Photos) via SDK 55+ expo-sharing Share Extension.
 */
export function IncomingShareHandler() {
  const { theme } = useOrbitTheme();
  const { openNewReport, openVoiceWithDraft, openQuickCaptureWithDraft } = useWorkspace();
  const { resolvedSharedPayloads, clearSharedPayloads, isResolving } = useIncomingShare();
  const [busyAction, setBusyAction] = useState<"report" | "voice" | "task" | null>(null);

  const visible = resolvedSharedPayloads.length > 0;

  const summary = useMemo(() => {
    const images: Array<{ uri: string; name: string; mimeType: string }> = [];
    const texts: string[] = [];

    for (const item of resolvedSharedPayloads) {
      if (item.contentType === "image" && item.contentUri) {
        images.push({
          uri: item.contentUri,
          name: item.originalName ?? `shared-${images.length + 1}.jpg`,
          mimeType: item.contentMimeType ?? item.mimeType ?? "image/jpeg",
        });
      } else if (item.contentType === "website" && item.contentUri) {
        texts.push(item.contentUri);
      } else if (item.value?.trim()) {
        texts.push(item.value.trim());
      }
    }
    return { images, texts, combinedText: texts.join("\n\n") };
  }, [resolvedSharedPayloads]);

  if (!visible && !isResolving) return null;

  const uploadSharedImages = async (): Promise<AssistantAttachment[]> => {
    const uploaded: AssistantAttachment[] = [];
    for (const img of summary.images.slice(0, 4)) {
      const res = await reportsApi.uploadFile(img.uri, img.name, img.mimeType);
      uploaded.push(res);
    }
    return uploaded;
  };

  const handleToReport = async () => {
    setBusyAction("report");
    try {
      const uploaded = await uploadSharedImages();
      const imageMd = uploaded.map((u) => `![${u.name}](${u.url})`).join("\n\n");
      const bodyParts = [summary.combinedText, imageMd].filter(Boolean);
      const firstLine = summary.texts[0]?.split("\n")[0]?.slice(0, 100) ?? "";
      const title = firstLine && !firstLine.startsWith("http") ? firstLine : "";
      clearSharedPayloads();
      haptics.success();
      openNewReport(null, { title, body: bodyParts.join("\n\n") });
    } catch (err) {
      Alert.alert("Couldn't attach share", err instanceof Error ? err.message : "Try again.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleToVoice = async () => {
    setBusyAction("voice");
    try {
      const uploaded = await uploadSharedImages();
      clearSharedPayloads();
      haptics.medium();
      openVoiceWithDraft({
        text: summary.combinedText || undefined,
        attachments: uploaded.length > 0 ? uploaded : undefined,
      });
    } catch (err) {
      Alert.alert("Couldn't attach share", err instanceof Error ? err.message : "Try again.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleToTask = () => {
    setBusyAction("task");
    const firstLine = summary.texts[0]?.split("\n")[0]?.slice(0, 120) ?? "Review shared item";
    const rest = summary.combinedText !== firstLine ? summary.combinedText : "";
    clearSharedPayloads();
    haptics.light();
    setBusyAction(null);
    openQuickCaptureWithDraft({ text: firstLine, notes: rest || undefined });
  };

  const dismiss = () => {
    clearSharedPayloads();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={dismiss}>
      <View style={styles.overlay}>
        <Pressable style={[styles.scrim, { backgroundColor: theme.bgScrim }]} onPress={dismiss} />
        <View
          style={[
            styles.sheet,
            { backgroundColor: theme.bgSurface, borderColor: theme.borderStrong },
          ]}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.textPrimary }]}>Shared to Orbit</Text>
            <Pressable onPress={dismiss} hitSlop={10}>
              <Ionicons name="close" size={20} color={theme.textSecondary} />
            </Pressable>
          </View>

          {summary.images.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.thumbs}
            >
              {summary.images.map((img) => (
                <Image
                  key={img.uri}
                  source={{ uri: img.uri }}
                  style={[styles.thumb, { borderColor: theme.borderHairline }]}
                  contentFit="cover"
                />
              ))}
            </ScrollView>
          ) : null}

          {summary.combinedText ? (
            <View
              style={[
                styles.previewBox,
                { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
              ]}
            >
              <Text numberOfLines={4} style={[styles.previewText, { color: theme.textPrimary }]}>
                {summary.combinedText}
              </Text>
            </View>
          ) : null}

          <View style={styles.actions}>
            <Pressable
              disabled={busyAction !== null}
              onPress={handleToReport}
              style={[
                styles.actionRow,
                { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
              ]}
            >
              <Ionicons name="bug-outline" size={20} color={theme.p2High} />
              <View style={styles.flex1}>
                <Text style={[styles.actionTitle, { color: theme.textPrimary }]}>
                  File as Bug / Feature Report
                </Text>
                <Text style={[styles.actionSub, { color: theme.textSecondary }]}>
                  Uploads screenshots inline and opens New Item
                </Text>
              </View>
              {busyAction === "report" ? (
                <ActivityIndicator size="small" color={theme.focusRing} />
              ) : (
                <Ionicons name="chevron-forward" size={16} color={theme.textTertiary} />
              )}
            </Pressable>

            <Pressable
              disabled={busyAction !== null}
              onPress={handleToVoice}
              style={[
                styles.actionRow,
                { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
              ]}
            >
              <OrbitOrbSvg size={22} />
              <View style={styles.flex1}>
                <Text style={[styles.actionTitle, { color: theme.textPrimary }]}>
                  Send to Orbit AI Assistant
                </Text>
                <Text style={[styles.actionSub, { color: theme.textSecondary }]}>
                  Let Claude inspect the screenshot or link with your command
                </Text>
              </View>
              {busyAction === "voice" ? (
                <ActivityIndicator size="small" color={theme.focusRing} />
              ) : (
                <Ionicons name="chevron-forward" size={16} color={theme.textTertiary} />
              )}
            </Pressable>

            <Pressable
              disabled={busyAction !== null}
              onPress={handleToTask}
              style={[
                styles.actionRow,
                { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
              ]}
            >
              <Ionicons name="checkmark-circle-outline" size={20} color={theme.statusSuccess} />
              <View style={styles.flex1}>
                <Text style={[styles.actionTitle, { color: theme.textPrimary }]}>
                  Save as Personal Task
                </Text>
                <Text style={[styles.actionSub, { color: theme.textSecondary }]}>
                  Opens Quick Capture prefilled with this content
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={theme.textTertiary} />
            </Pressable>
          </View>
        </View>
      </View>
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
    paddingBottom: 32,
    gap: 14,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(142,142,147,0.4)",
    alignSelf: "center",
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 17, fontWeight: "700" },
  thumbs: { gap: 8 },
  thumb: { width: 88, height: 88, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  previewBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.row,
    padding: 12,
  },
  previewText: { fontSize: 13, lineHeight: 19 },
  actions: { gap: 8 },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 13,
    borderRadius: RADII.card,
    borderWidth: StyleSheet.hairlineWidth,
  },
  flex1: { flex: 1, gap: 2 },
  actionTitle: { fontSize: 14, fontWeight: "600" },
  actionSub: { fontSize: 12 },
});
