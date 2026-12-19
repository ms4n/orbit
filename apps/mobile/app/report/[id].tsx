import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import {
  REPORT_PRIORITIES,
  REPORT_STATUSES,
  REPORT_STATUS_LABELS,
  REPORT_TARGET_PRESETS,
  reportTimeline,
  type ReportPriority,
  type ReportStatus,
} from "@orbit/shared";
import { MarkdownView } from "../../src/components/MarkdownView";
import { useOrbitMutations, useReportComments, useReports } from "../../src/hooks/useOrbitData";
import { reportsApi } from "../../src/lib/reportsApi";
import { useWorkspace } from "../../src/lib/workspaceContext";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { RADII, priorityColor, statusColor } from "../../src/theme/tokens";
import { startOrbitLiveActivity, updateOrbitLiveActivity } from "../../src/widgets/OrbitFocusActivity";

export default function ReportDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useOrbitTheme();
  const { setScreenContext, setVoiceOpen } = useWorkspace();
  const { data } = useReports();
  const {
    updateReport,
    deleteReport,
    addReportPage,
    updateReportPage,
    deleteReportPage,
    addReportComment,
    deleteReportComment,
  } = useOrbitMutations();

  const report = useMemo(
    () => (data?.reports ?? []).find((r) => r.id === id) ?? null,
    [data?.reports, id]
  );

  const [activeTab, setActiveTab] = useState<string>("overview");
  const [editing, setEditing] = useState(false);
  const [draftBody, setDraftBody] = useState("");
  const [addingTab, setAddingTab] = useState(false);
  const [newTabTitle, setNewTabTitle] = useState("");
  const [commentText, setCommentText] = useState("");
  const [composing, setComposing] = useState(false);
  const [uploading, setUploading] = useState(false);

  const activePage = useMemo(() => {
    if (!report || activeTab === "overview") return null;
    return report.pages.find((p) => p.id === activeTab) ?? null;
  }, [report, activeTab]);

  const { data: commentsData } = useReportComments(
    report?.id,
    activePage ? activePage.id : undefined
  );

  useEffect(() => {
    if (report) {
      setScreenContext({ reportId: report.id });
    }
    return () => setScreenContext({});
  }, [report, setScreenContext]);

  useEffect(() => {
    if (!report) return;
    if (activeTab !== "overview" && !report.pages.some((p) => p.id === activeTab)) {
      setActiveTab("overview");
    }
  }, [report, activeTab]);

  if (!report) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bgCanvas }]}>
        <Text style={{ color: theme.textSecondary }}>Report not found.</Text>
      </View>
    );
  }

  const currentMarkdown = activePage ? activePage.body : report.body;
  const timeline = reportTimeline(report);
  const comments = commentsData?.comments ?? [];

  const startEdit = () => {
    setDraftBody(currentMarkdown);
    setEditing(true);
  };

  const saveEdit = async () => {
    try {
      if (activePage) {
        await updateReportPage.mutateAsync({
          reportId: report.id,
          pageId: activePage.id,
          input: { body: draftBody },
        });
      } else {
        await updateReport.mutateAsync({
          id: report.id,
          patch: { body: draftBody },
        });
      }
      setEditing(false);
    } catch (err) {
      Alert.alert("Save failed", err instanceof Error ? err.message : "Try again.");
    }
  };

  const handleAiTidy = async () => {
    setComposing(true);
    try {
      const res = await reportsApi.compose({
        kind: activePage ? "page" : "report",
        type: report.type,
        title: activePage ? activePage.title : report.title,
        text: draftBody,
      });
      if (res.body) setDraftBody(res.body);
    } catch (err) {
      Alert.alert("AI Tidy failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setComposing(false);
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
      const uploaded = await reportsApi.uploadFile(
        asset.uri,
        asset.fileName ?? `image-${Date.now()}.jpg`,
        asset.mimeType ?? "image/jpeg"
      );
      const md = `![${uploaded.name}](${uploaded.url})`;
      if (editing) {
        setDraftBody((prev) => (prev.trim() ? `${prev.trim()}\n\n${md}` : md));
      } else {
        const nextBody = currentMarkdown.trim() ? `${currentMarkdown.trim()}\n\n${md}` : md;
        if (activePage) {
          await updateReportPage.mutateAsync({
            reportId: report.id,
            pageId: activePage.id,
            input: { body: nextBody },
          });
        } else {
          await updateReport.mutateAsync({ id: report.id, patch: { body: nextBody } });
        }
      }
    } catch (err) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setUploading(false);
    }
  };

  const handleAddTab = async () => {
    const trimmed = newTabTitle.trim();
    if (!trimmed) return;
    try {
      const res = await addReportPage.mutateAsync({
        reportId: report.id,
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

  const handleAddComment = async () => {
    const body = commentText.trim();
    if (!body) return;
    try {
      await addReportComment.mutateAsync({
        reportId: report.id,
        input: { body, pageId: activePage ? activePage.id : null },
      });
      setCommentText("");
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } catch (err) {
      Alert.alert("Couldn't post comment", err instanceof Error ? err.message : "Try again.");
    }
  };

  const handlePinToDynamicIsland = async () => {
    const ok = await startOrbitLiveActivity(
      {
        kind: "report",
        badge: `#${report.number}`,
        title: report.title,
        subtitle: report.target ? `Target: ${report.target}` : "Live report tracker",
        statusLabel: REPORT_STATUS_LABELS[report.status],
        accentHex: statusColor(report.status, theme),
      },
      `orbit://report/${report.id}`
    );
    if (ok) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      Alert.alert("Pinned to Dynamic Island", `#${report.number} is now live on your Lock Screen & Dynamic Island.`);
    } else {
      Alert.alert("Dynamic Island unavailable", "Live Activities require an iOS build with Live Activities enabled.");
    }
  };

  const handleShare = async () => {
    const url = reportsApi.publicReportUrl(report.number);
    await Clipboard.setStringAsync(url).catch(() => {});
    Share.share({ message: `#${report.number} ${report.title}\n${url}`, url }).catch(() => {});
  };

  const handleDelete = () => {
    Alert.alert("Delete report?", `Delete #${report.number} "${report.title}" permanently?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          await deleteReport.mutateAsync(report.id).catch(() => {});
          router.back();
        },
      },
    ]);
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
        <Text style={[styles.headerNum, { color: theme.textSecondary }]}>#{report.number}</Text>
        <View style={styles.flex1} />
        <Pressable onPress={() => setVoiceOpen(true)} style={styles.iconBtn}>
          <Ionicons name="mic-outline" size={19} color={theme.focusRing} />
        </Pressable>
        {Platform.OS === "ios" ? (
          <Pressable
            accessibilityLabel="Pin report to Dynamic Island"
            onPress={handlePinToDynamicIsland}
            style={styles.iconBtn}
          >
            <Ionicons name="radio-outline" size={19} color={theme.statusSuccess} />
          </Pressable>
        ) : null}
        <Pressable onPress={handleShare} style={styles.iconBtn}>
          <Ionicons name="share-outline" size={19} color={theme.textPrimary} />
        </Pressable>
        <Pressable onPress={handleDelete} style={styles.iconBtn}>
          <Ionicons name="trash-outline" size={18} color={theme.p1Urgent} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 36 }]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[styles.title, { color: theme.textPrimary }]}>{report.title}</Text>

        {/* Status pills */}
        <View style={styles.triageGroup}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
            {REPORT_STATUSES.map((st: ReportStatus) => {
              const active = report.status === st;
              return (
                <Pressable
                  key={st}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    updateReport.mutate({ id: report.id, patch: { status: st } });
                    updateOrbitLiveActivity({
                      kind: "report",
                      badge: `#${report.number}`,
                      title: report.title,
                      subtitle: report.target ? `Target: ${report.target}` : "Live report tracker",
                      statusLabel: REPORT_STATUS_LABELS[st],
                      accentHex: statusColor(st, theme),
                    }).catch(() => {});
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? theme.bgActive : theme.bgSurface,
                      borderColor: active ? statusColor(st, theme) : theme.borderHairline,
                    },
                  ]}
                >
                  <View style={[styles.dot, { backgroundColor: statusColor(st, theme) }]} />
                  <Text style={[styles.chipText, { color: theme.textPrimary }]}>
                    {REPORT_STATUS_LABELS[st]}
                  </Text>
                </Pressable>
              );
            })}

            <Pressable
              onPress={() =>
                updateReport.mutate({ id: report.id, patch: { needsInfo: !report.needsInfo } })
              }
              style={[
                styles.chip,
                {
                  backgroundColor: report.needsInfo ? "rgba(191,90,242,0.2)" : theme.bgSurface,
                  borderColor: report.needsInfo ? theme.statusWaiting : theme.borderHairline,
                },
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  { color: report.needsInfo ? theme.statusWaiting : theme.textSecondary },
                ]}
              >
                Needs info
              </Text>
            </Pressable>

            <Pressable
              onPress={() =>
                updateReport.mutate({
                  id: report.id,
                  patch: { hiddenFromPublic: !report.hiddenFromPublic },
                })
              }
              style={[
                styles.chip,
                {
                  backgroundColor: theme.bgSurface,
                  borderColor: theme.borderHairline,
                },
              ]}
            >
              <Ionicons
                name="globe-outline"
                size={13}
                color={report.hiddenFromPublic ? theme.p1Urgent : theme.statusSuccess}
              />
              <Text style={[styles.chipText, { color: theme.textSecondary }]}>
                {report.hiddenFromPublic ? "Hidden" : "Public"}
              </Text>
            </Pressable>
          </ScrollView>

          {/* Priority + Target row */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
            {REPORT_PRIORITIES.map((p: ReportPriority) => {
              const active = report.priority === p;
              return (
                <Pressable
                  key={p}
                  onPress={() =>
                    updateReport.mutate({
                      id: report.id,
                      patch: { priority: active ? null : p },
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
                  <Text style={[styles.chipText, { color: theme.textPrimary, textTransform: "capitalize" }]}>
                    {p}
                  </Text>
                </Pressable>
              );
            })}
            {REPORT_TARGET_PRESETS.map((preset) => {
              const active = report.target === preset;
              return (
                <Pressable
                  key={preset}
                  onPress={() =>
                    updateReport.mutate({
                      id: report.id,
                      patch: { target: active ? null : preset },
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
                    {preset}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Page Tabs */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsRow}>
          <Pressable
            onPress={() => {
              setEditing(false);
              setActiveTab("overview");
            }}
            style={[
              styles.tabPill,
              {
                backgroundColor: activeTab === "overview" ? theme.accentPrimary : theme.bgSurface,
                borderColor: theme.borderHairline,
              },
            ]}
          >
            <Text
              style={[
                styles.tabText,
                { color: activeTab === "overview" ? theme.accentContrast : theme.textSecondary },
              ]}
            >
              Overview
            </Text>
          </Pressable>
          {report.pages.map((p) => {
            const active = activeTab === p.id;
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
              placeholder="Tab title (e.g. Investigation, Proof)"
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

        {/* Content Card */}
        <View
          style={[
            styles.card,
            { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
          ]}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.cardHeaderTitle, { color: theme.textSecondary }]}>
              {activePage ? activePage.title : "Overview"}
            </Text>
            <View style={styles.cardTools}>
              {activePage ? (
                <Pressable
                  onPress={() =>
                    updateReportPage.mutate({
                      reportId: report.id,
                      pageId: activePage.id,
                      input: { isPublic: !activePage.isPublic },
                    })
                  }
                  hitSlop={8}
                >
                  <Ionicons
                    name="globe-outline"
                    size={16}
                    color={activePage.isPublic ? theme.statusSuccess : theme.textTertiary}
                  />
                </Pressable>
              ) : null}
              <Pressable onPress={handleUploadImage} disabled={uploading} hitSlop={8}>
                {uploading ? (
                  <ActivityIndicator size="small" color={theme.textSecondary} />
                ) : (
                  <Ionicons name="image-outline" size={17} color={theme.textSecondary} />
                )}
              </Pressable>
              {editing ? (
                <>
                  <Pressable onPress={handleAiTidy} disabled={composing} hitSlop={8}>
                    {composing ? (
                      <ActivityIndicator size="small" color={theme.focusRing} />
                    ) : (
                      <Ionicons name="sparkles-outline" size={17} color={theme.focusRing} />
                    )}
                  </Pressable>
                  <Pressable onPress={() => setEditing(false)} hitSlop={8}>
                    <Text style={{ color: theme.textSecondary, fontSize: 13 }}>Cancel</Text>
                  </Pressable>
                  <Pressable onPress={saveEdit} hitSlop={8}>
                    <Text style={{ color: theme.focusRing, fontWeight: "600", fontSize: 13 }}>
                      Save
                    </Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Pressable onPress={startEdit} hitSlop={8}>
                    <Ionicons name="create-outline" size={17} color={theme.textPrimary} />
                  </Pressable>
                  {activePage ? (
                    <Pressable
                      onPress={() => {
                        Alert.alert("Delete tab?", `Remove "${activePage.title}"?`, [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Delete",
                            style: "destructive",
                            onPress: () =>
                              deleteReportPage.mutate({
                                reportId: report.id,
                                pageId: activePage.id,
                              }),
                          },
                        ]);
                      }}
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

        {/* Timeline */}
        <View
          style={[
            styles.card,
            { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
          ]}
        >
          <Text style={[styles.cardHeaderTitle, { color: theme.textSecondary }]}>Timeline</Text>
          <View style={styles.timelineList}>
            {timeline.map((ev, idx) => (
              <View key={`${ev.status}-${idx}`} style={styles.timelineRow}>
                <View style={[styles.dot, { backgroundColor: statusColor(ev.status, theme) }]} />
                <Text style={[styles.timelineLabel, { color: theme.textPrimary }]}>
                  {REPORT_STATUS_LABELS[ev.status]}
                </Text>
                <Text style={[styles.timelineDate, { color: theme.textTertiary }]}>
                  {new Date(ev.at).toLocaleDateString()}
                </Text>
              </View>
            ))}
          </View>
        </View>

        {/* Comments */}
        <View
          style={[
            styles.card,
            { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
          ]}
        >
          <Text style={[styles.cardHeaderTitle, { color: theme.textSecondary }]}>
            Comments ({comments.length})
          </Text>
          {comments.map((c) => (
            <View
              key={c.id}
              style={[styles.commentBox, { borderTopColor: theme.borderHairline }]}
            >
              <View style={styles.commentHeader}>
                <Text style={[styles.commentAuthor, { color: theme.textPrimary }]}>
                  {c.authorName || c.authorEmail || "Guest"}
                </Text>
                <View style={styles.rowGap}>
                  <Text style={[styles.commentTime, { color: theme.textTertiary }]}>
                    {new Date(c.createdAt).toLocaleDateString()}
                  </Text>
                  <Pressable
                    onPress={() =>
                      deleteReportComment.mutate({
                        reportId: report.id,
                        commentId: c.id,
                        pageId: activePage?.id,
                      })
                    }
                    hitSlop={8}
                  >
                    <Ionicons name="trash-outline" size={13} color={theme.textTertiary} />
                  </Pressable>
                </View>
              </View>
              <MarkdownView markdown={c.body} />
            </View>
          ))}

          <View
            style={[
              styles.commentComposer,
              { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
            ]}
          >
            <TextInput
              value={commentText}
              onChangeText={setCommentText}
              placeholder="Add a comment..."
              placeholderTextColor={theme.textTertiary}
              multiline
              style={[styles.commentInput, { color: theme.textPrimary }]}
            />
            <Pressable
              disabled={!commentText.trim() || addReportComment.isPending}
              onPress={handleAddComment}
              style={[
                styles.sendBtn,
                {
                  backgroundColor: theme.accentPrimary,
                  opacity: !commentText.trim() || addReportComment.isPending ? 0.4 : 1,
                },
              ]}
            >
              <Ionicons name="arrow-up" size={16} color={theme.accentContrast} />
            </Pressable>
          </View>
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
    gap: 4,
  },
  iconBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  headerNum: { fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"] },
  flex1: { flex: 1 },
  body: { padding: 14, gap: 14 },
  title: { fontSize: 20, fontWeight: "700", letterSpacing: -0.35, lineHeight: 26 },
  triageGroup: { gap: 8 },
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
  tabsRow: { gap: 7 },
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
  timelineList: { gap: 8 },
  timelineRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  timelineLabel: { flex: 1, fontSize: 13, fontWeight: "500" },
  timelineDate: { fontSize: 12 },
  commentBox: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, gap: 6 },
  commentHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  commentAuthor: { fontSize: 13, fontWeight: "600" },
  commentTime: { fontSize: 11 },
  commentComposer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.row,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  commentInput: { flex: 1, fontSize: 14, maxHeight: 100 },
  sendBtn: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
