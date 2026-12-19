import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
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
  canEditReport,
  reportProjectIds,
  reportTeamIds,
  reportTimeline,
  type ReportComment,
  type ReportPriority,
  type ReportStatus,
} from "@orbit/shared";
import { MarkdownView } from "../../src/components/MarkdownView";
import {
  useOrbitMutations,
  useReportByRef,
  useReportComments,
  useReports,
} from "../../src/hooks/useOrbitData";
import { useAuth } from "../../src/lib/auth";
import { haptics } from "../../src/lib/haptics";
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
  const { user } = useAuth();
  const { setScreenContext, setVoiceOpen } = useWorkspace();
  const { data, isLoading: listLoading } = useReports();

  const cachedReport = useMemo(
    () =>
      (data?.reports ?? []).find(
        (r) => r.id === id || (id && String(r.number) === id.replace(/^#/, ""))
      ) ?? null,
    [data?.reports, id]
  );

  // Fall back to direct GET /api/v1/reports/:ref so cold-start deep links (#number or UUID) never dead-end.
  const { data: fetchedData, isLoading: refLoading } = useReportByRef(id, !cachedReport);
  const report = cachedReport ?? fetchedData?.report ?? null;

  const {
    createTask,
    updateReport,
    deleteReport,
    addReportPage,
    updateReportPage,
    deleteReportPage,
    addReportComment,
    updateReportComment,
    deleteReportComment,
  } = useOrbitMutations();

  const teams = data?.teams ?? [];
  const users = data?.users ?? [];
  const projects = data?.projects ?? [];
  const viewer = data?.viewer;

  const projectMap = useMemo(() => {
    const map = new Map<string, { name: string; color: string; teamId?: string | null; isPublic: boolean }>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const editable = useMemo(
    () => (report ? canEditReport(viewer, report, projectMap, teams.length) : false),
    [viewer, report, projectMap, teams.length]
  );

  const [titleDraft, setTitleDraft] = useState("");
  const [activeTab, setActiveTab] = useState<string>("overview");
  const initializedReportIdRef = useRef<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftBody, setDraftBody] = useState("");
  const [addingTab, setAddingTab] = useState(false);
  const [newTabTitle, setNewTabTitle] = useState("");
  const [commentText, setCommentText] = useState("");
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState("");
  const [composing, setComposing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadingCommentImg, setUploadingCommentImg] = useState(false);
  const [showMetaPickers, setShowMetaPickers] = useState(false);

  // Open initially on pinnedPageId when present, matching Orbit web.
  useEffect(() => {
    if (!report) return;
    setTitleDraft(report.title);
    if (initializedReportIdRef.current !== report.id) {
      initializedReportIdRef.current = report.id;
      const pinnedValid =
        report.pinnedPageId && report.pages.some((p) => p.id === report.pinnedPageId);
      setActiveTab(pinnedValid ? report.pinnedPageId! : "overview");
      setEditing(false);
    } else if (activeTab !== "overview" && !report.pages.some((p) => p.id === activeTab)) {
      setActiveTab("overview");
    }
  }, [report, activeTab]);

  useFocusEffect(
    useCallback(() => {
      if (report) setScreenContext({ reportId: report.id });
    }, [report, setScreenContext])
  );

  const activePage = useMemo(() => {
    if (!report || activeTab === "overview") return null;
    return report.pages.find((p) => p.id === activeTab) ?? null;
  }, [report, activeTab]);

  // Order tabs: pinned tab first (if not Overview), then Overview, then remaining tabs.
  const orderedTabs = useMemo(() => {
    if (!report) return [] as Array<{ id: string; title: string; pinned: boolean }>;
    const pinnedId = report.pinnedPageId ?? null;
    const pinnedPage = pinnedId ? report.pages.find((p) => p.id === pinnedId) : null;
    const tabs: Array<{ id: string; title: string; pinned: boolean }> = [];
    if (pinnedPage) {
      tabs.push({ id: pinnedPage.id, title: pinnedPage.title, pinned: true });
    }
    tabs.push({ id: "overview", title: "Overview", pinned: !pinnedPage });
    for (const p of report.pages) {
      if (p.id !== pinnedPage?.id) {
        tabs.push({ id: p.id, title: p.title, pinned: false });
      }
    }
    return tabs;
  }, [report]);

  const { data: commentsData } = useReportComments(
    report?.id,
    activePage ? activePage.id : undefined
  );

  if (!report) {
    return (
      <View style={[styles.screen, { backgroundColor: theme.bgCanvas }]}>
        <View
          style={[
            styles.header,
            { paddingTop: insets.top + 6, borderBottomColor: theme.borderHairline },
          ]}
        >
          <Pressable onPress={() => router.back()} hitSlop={10} style={styles.iconBtn}>
            <Ionicons name="chevron-back" size={22} color={theme.textPrimary} />
          </Pressable>
          <Text style={[styles.headerNum, { color: theme.textSecondary }]}>Report</Text>
        </View>
        <View style={styles.center}>
          {listLoading || refLoading ? (
            <ActivityIndicator color={theme.textSecondary} />
          ) : (
            <Text style={{ color: theme.textSecondary }}>Report not found.</Text>
          )}
        </View>
      </View>
    );
  }

  const currentMarkdown = activePage ? activePage.body : report.body;
  const timeline = reportTimeline(report);
  const comments = commentsData?.comments ?? [];
  const currentProjectIds = reportProjectIds(report);
  const currentTeamIds = reportTeamIds(report);
  const hasPublicProject = currentProjectIds.some((pid) => projectMap.get(pid)?.isPublic);
  const viewerEmail = (viewer?.email ?? user?.email ?? "").toLowerCase();

  const saveTitle = () => {
    if (!editable) return;
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === report.title) return;
    updateReport.mutate({ id: report.id, patch: { title: trimmed } });
  };

  const startEdit = () => {
    if (!editable) return;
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
        await updateReport.mutateAsync({ id: report.id, patch: { body: draftBody } });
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
    if (!editable) return;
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

  const handleAttachCommentImage = async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.82,
    });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    setUploadingCommentImg(true);
    try {
      const uploaded = await reportsApi.uploadFile(
        asset.uri,
        asset.fileName ?? `comment-${Date.now()}.jpg`,
        asset.mimeType ?? "image/jpeg"
      );
      const md = `![${uploaded.name}](${uploaded.url})`;
      setCommentText((prev) => (prev.trim() ? `${prev.trim()}\n\n${md}` : md));
    } catch (err) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setUploadingCommentImg(false);
    }
  };

  const handleAddTab = async () => {
    if (!editable) return;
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

  const handleTogglePinTab = () => {
    if (!editable) return;
    const nextPinnedId = activePage
      ? report.pinnedPageId === activePage.id
        ? null
        : activePage.id
      : null;
    haptics.light();
    updateReport.mutate({ id: report.id, patch: { pinnedPageId: nextPinnedId } });
  };

  const handleToggleHiddenFromPublic = () => {
    if (!editable) return;
    if (report.hiddenFromPublic) {
      if (!hasPublicProject) {
        Alert.alert(
          "No public project",
          "Assign this report to a public project before publishing it to the public board."
        );
        return;
      }
      Alert.alert(
        "Publish to public board?",
        `#${report.number} will become visible on the public notice board and at /r/${report.number}.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Publish",
            onPress: () =>
              updateReport.mutate({ id: report.id, patch: { hiddenFromPublic: false } }),
          },
        ]
      );
    } else {
      updateReport.mutate({ id: report.id, patch: { hiddenFromPublic: true } });
    }
  };

  const toggleOwner = (email: string) => {
    if (!editable) return;
    const lower = email.toLowerCase();
    const exists = report.owners.some((o) => o.toLowerCase() === lower);
    const next = exists
      ? report.owners.filter((o) => o.toLowerCase() !== lower)
      : [...report.owners, lower];
    updateReport.mutate({ id: report.id, patch: { owners: next } });
  };

  const toggleProject = (projectId: string) => {
    if (!editable) return;
    const exists = currentProjectIds.includes(projectId);
    const next = exists
      ? currentProjectIds.filter((p) => p !== projectId)
      : [...currentProjectIds, projectId];
    updateReport.mutate({ id: report.id, patch: { projects: next } });
  };

  const toggleTeam = (teamId: string) => {
    if (!editable) return;
    const exists = currentTeamIds.includes(teamId);
    const next = exists
      ? currentTeamIds.filter((t) => t !== teamId)
      : [...currentTeamIds, teamId];
    updateReport.mutate({ id: report.id, patch: { teams: next } });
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
      haptics.light();
    } catch (err) {
      Alert.alert("Couldn't post comment", err instanceof Error ? err.message : "Try again.");
    }
  };

  const handleSaveCommentEdit = async (comment: ReportComment) => {
    const body = editingCommentBody.trim();
    if (!body) return;
    try {
      await updateReportComment.mutateAsync({
        reportId: report.id,
        commentId: comment.id,
        body,
        pageId: activePage?.id,
      });
      setEditingCommentId(null);
      setEditingCommentBody("");
    } catch (err) {
      Alert.alert("Couldn't update comment", err instanceof Error ? err.message : "Try again.");
    }
  };

  const handleDeleteComment = (comment: ReportComment) => {
    Alert.alert("Delete comment?", "This cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          deleteReportComment.mutate({
            reportId: report.id,
            commentId: comment.id,
            pageId: activePage?.id,
          }),
      },
    ]);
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
      `orbit://report/${report.id}`,
      report.id
    );
    if (ok) {
      haptics.success();
      Alert.alert(
        "Pinned to Dynamic Island",
        `#${report.number} is now live on your Lock Screen & Dynamic Island.`
      );
    } else {
      Alert.alert(
        "Dynamic Island unavailable",
        "Live Activities require an iOS build with Live Activities enabled."
      );
    }
  };

  const handleCopyMarkdown = async () => {
    const md = `# #${report.number} ${report.title}\n\n${currentMarkdown}`;
    await Clipboard.setStringAsync(md).catch(() => {});
    haptics.success();
    Alert.alert("Copied", "Copied report as Markdown.");
  };

  const handleMakeInboxTask = async () => {
    try {
      await createTask.mutateAsync({
        title: `#${report.number} ${report.title}`,
        description: `Linked to Orbit report #${report.number}\n${reportsApi.publicReportUrl(report.number)}`,
        priority: report.priority === "urgent" ? 1 : report.priority === "high" ? 2 : 3,
        status: "open",
        scheduledDate: null,
      });
      Alert.alert("Added to Inbox", `Created personal task for #${report.number}.`);
    } catch (err) {
      Alert.alert("Couldn't create task", err instanceof Error ? err.message : "Try again.");
    }
  };

  const handleShare = async () => {
    const url = reportsApi.publicReportUrl(report.number);
    await Clipboard.setStringAsync(url).catch(() => {});
    Share.share({ message: `#${report.number} ${report.title}\n${url}`, url }).catch(() => {});
  };

  const handleDelete = () => {
    if (!editable) return;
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
        {!editable ? (
          <View style={[styles.viewOnlyBadge, { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline }]}>
            <Ionicons name="eye-outline" size={12} color={theme.textSecondary} />
            <Text style={[styles.viewOnlyText, { color: theme.textSecondary }]}>View only</Text>
          </View>
        ) : null}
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
        {editable ? (
          <Pressable onPress={handleDelete} style={styles.iconBtn}>
            <Ionicons name="trash-outline" size={18} color={theme.p1Urgent} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 36 }]}
        keyboardShouldPersistTaps="handled"
      >
        {editable ? (
          <TextInput
            value={titleDraft}
            onChangeText={setTitleDraft}
            onBlur={saveTitle}
            multiline
            style={[styles.title, { color: theme.textPrimary }]}
          />
        ) : (
          <Text style={[styles.title, { color: theme.textPrimary }]}>{report.title}</Text>
        )}

        {report.reporter || report.source ? (
          <Text style={[styles.byline, { color: theme.textTertiary }]}>
            {report.reporter ? `Reported by ${report.reporter}` : ""}
            {report.reporter && report.source ? " · " : ""}
            {report.source ? `via ${report.source}` : ""}
          </Text>
        ) : null}

        {/* Status + Flags */}
        <View style={styles.triageGroup}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
            {REPORT_STATUSES.map((st: ReportStatus) => {
              const active = report.status === st;
              return (
                <Pressable
                  key={st}
                  disabled={!editable}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    updateReport.mutate({ id: report.id, patch: { status: st } });
                    updateOrbitLiveActivity(
                      {
                        kind: "report",
                        badge: `#${report.number}`,
                        title: report.title,
                        subtitle: report.target ? `Target: ${report.target}` : "Live report tracker",
                        statusLabel: REPORT_STATUS_LABELS[st],
                        accentHex: statusColor(st, theme),
                      },
                      report.id
                    ).catch(() => {});
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? theme.bgActive : theme.bgSurface,
                      borderColor: active ? statusColor(st, theme) : theme.borderHairline,
                      opacity: editable || active ? 1 : 0.45,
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
              disabled={!editable}
              onPress={() =>
                updateReport.mutate({ id: report.id, patch: { needsInfo: !report.needsInfo } })
              }
              style={[
                styles.chip,
                {
                  backgroundColor: report.needsInfo ? "rgba(191,90,242,0.2)" : theme.bgSurface,
                  borderColor: report.needsInfo ? theme.statusWaiting : theme.borderHairline,
                  opacity: editable || report.needsInfo ? 1 : 0.45,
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
              disabled={!editable}
              onPress={handleToggleHiddenFromPublic}
              style={[
                styles.chip,
                {
                  backgroundColor: theme.bgSurface,
                  borderColor: theme.borderHairline,
                  opacity: editable ? 1 : 0.55,
                },
              ]}
            >
              <Ionicons
                name="globe-outline"
                size={13}
                color={report.hiddenFromPublic || !hasPublicProject ? theme.p1Urgent : theme.statusSuccess}
              />
              <Text style={[styles.chipText, { color: theme.textSecondary }]}>
                {report.hiddenFromPublic || !hasPublicProject ? "Private" : "Public"}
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
                  disabled={!editable}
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
                      opacity: editable || active ? 1 : 0.45,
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
                  disabled={!editable}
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
                      opacity: editable || active ? 1 : 0.45,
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

          {/* People, Projects, Teams & Quick Actions row */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rowGap}>
            <Pressable
              onPress={() => setShowMetaPickers((v) => !v)}
              style={[
                styles.chip,
                {
                  backgroundColor: showMetaPickers ? theme.bgActive : theme.bgSurface,
                  borderColor: theme.borderHairline,
                },
              ]}
            >
              <Ionicons name="people-outline" size={14} color={theme.textSecondary} />
              <Text style={[styles.chipText, { color: theme.textPrimary }]}>
                {report.owners.length > 0 ? `${report.owners.length} owner(s)` : "Assign"} ·{" "}
                {currentProjectIds.length} proj
              </Text>
            </Pressable>
            <Pressable
              onPress={handleMakeInboxTask}
              style={[styles.chip, { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline }]}
            >
              <Ionicons name="checkbox-outline" size={14} color={theme.textSecondary} />
              <Text style={[styles.chipText, { color: theme.textSecondary }]}>Add to Inbox</Text>
            </Pressable>
            <Pressable
              onPress={handleCopyMarkdown}
              style={[styles.chip, { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline }]}
            >
              <Ionicons name="copy-outline" size={13} color={theme.textSecondary} />
              <Text style={[styles.chipText, { color: theme.textSecondary }]}>Copy MD</Text>
            </Pressable>
          </ScrollView>
        </View>

        {/* Owners / Projects / Teams assignment panel */}
        {showMetaPickers ? (
          <View
            style={[
              styles.card,
              { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
            ]}
          >
            {users.length > 0 ? (
              <View style={styles.pickerGroup}>
                <Text style={[styles.cardHeaderTitle, { color: theme.textSecondary }]}>Owners</Text>
                <View style={styles.wrapRow}>
                  {users.map((u) => {
                    const selected = report.owners.some(
                      (o) => o.toLowerCase() === u.email.toLowerCase()
                    );
                    return (
                      <Pressable
                        key={u.email}
                        disabled={!editable}
                        onPress={() => toggleOwner(u.email)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: selected ? theme.focusRingSoft : theme.bgCanvas,
                            borderColor: selected ? theme.focusRing : theme.borderHairline,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            { color: selected ? theme.focusRing : theme.textPrimary },
                          ]}
                        >
                          {u.name || u.email.split("@")[0]}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {projects.length > 0 ? (
              <View style={styles.pickerGroup}>
                <Text style={[styles.cardHeaderTitle, { color: theme.textSecondary }]}>Projects</Text>
                <View style={styles.wrapRow}>
                  {projects.map((p) => {
                    const selected = currentProjectIds.includes(p.id);
                    return (
                      <Pressable
                        key={p.id}
                        disabled={!editable}
                        onPress={() => toggleProject(p.id)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: selected ? theme.bgActive : theme.bgCanvas,
                            borderColor: selected ? p.color : theme.borderHairline,
                          },
                        ]}
                      >
                        <View style={[styles.dot, { backgroundColor: p.color }]} />
                        <Text style={[styles.chipText, { color: theme.textPrimary }]}>{p.name}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {teams.length > 0 ? (
              <View style={styles.pickerGroup}>
                <Text style={[styles.cardHeaderTitle, { color: theme.textSecondary }]}>Teams</Text>
                <View style={styles.wrapRow}>
                  {teams.map((t) => {
                    const selected = currentTeamIds.includes(t.id);
                    return (
                      <Pressable
                        key={t.id}
                        disabled={!editable}
                        onPress={() => toggleTeam(t.id)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: selected ? theme.bgActive : theme.bgCanvas,
                            borderColor: selected ? t.color : theme.borderHairline,
                          },
                        ]}
                      >
                        <View style={[styles.dot, { backgroundColor: t.color }]} />
                        <Text style={[styles.chipText, { color: theme.textPrimary }]}>{t.name}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Page Tabs (respects pinnedPageId) */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsRow}>
          {orderedTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <Pressable
                key={tab.id}
                onPress={() => {
                  setEditing(false);
                  setActiveTab(tab.id);
                }}
                style={[
                  styles.tabPill,
                  {
                    backgroundColor: active ? theme.accentPrimary : theme.bgSurface,
                    borderColor: theme.borderHairline,
                  },
                ]}
              >
                {tab.pinned && tab.id !== "overview" ? (
                  <Ionicons
                    name="pin"
                    size={12}
                    color={active ? theme.accentContrast : theme.focusRing}
                  />
                ) : null}
                <Text
                  style={[
                    styles.tabText,
                    { color: active ? theme.accentContrast : theme.textSecondary },
                  ]}
                >
                  {tab.title}
                </Text>
              </Pressable>
            );
          })}
          {editable ? (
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
          ) : null}
        </ScrollView>

        {addingTab && editable ? (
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
            {editable ? (
              <View style={styles.cardTools}>
                {activePage ? (
                  <>
                    <Pressable onPress={handleTogglePinTab} hitSlop={8}>
                      <Ionicons
                        name={report.pinnedPageId === activePage.id ? "pin" : "pin-outline"}
                        size={16}
                        color={
                          report.pinnedPageId === activePage.id
                            ? theme.focusRing
                            : theme.textTertiary
                        }
                      />
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        if (!activePage.isPublic && !hasPublicProject) {
                          Alert.alert(
                            "No public project",
                            "Assign this report to a public project before making a tab public."
                          );
                          return;
                        }
                        updateReportPage.mutate({
                          reportId: report.id,
                          pageId: activePage.id,
                          input: { isPublic: !activePage.isPublic },
                        });
                      }}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="globe-outline"
                        size={16}
                        color={activePage.isPublic ? theme.statusSuccess : theme.textTertiary}
                      />
                    </Pressable>
                  </>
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
            ) : null}
          </View>

          {editing && editable ? (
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
            <MarkdownView
              markdown={currentMarkdown}
              emptyPlaceholder={editable ? "Tap the pencil to add notes." : "No notes yet."}
            />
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

        {/* Comments (always allowed, including cross-team public items) */}
        <View
          style={[
            styles.card,
            { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
          ]}
        >
          <Text style={[styles.cardHeaderTitle, { color: theme.textSecondary }]}>
            Comments ({comments.length})
          </Text>
          {comments.map((c) => {
            const isOwnComment =
              Boolean(viewerEmail) && c.authorEmail?.toLowerCase() === viewerEmail;
            const canModifyComment = isOwnComment || Boolean(viewer?.isSuperAdmin);
            const isEditingThis = editingCommentId === c.id;

            return (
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
                    {canModifyComment && !isEditingThis ? (
                      <>
                        <Pressable
                          onPress={() => {
                            setEditingCommentId(c.id);
                            setEditingCommentBody(c.body);
                          }}
                          hitSlop={8}
                        >
                          <Ionicons name="create-outline" size={14} color={theme.textTertiary} />
                        </Pressable>
                        <Pressable onPress={() => handleDeleteComment(c)} hitSlop={8}>
                          <Ionicons name="trash-outline" size={13} color={theme.textTertiary} />
                        </Pressable>
                      </>
                    ) : null}
                  </View>
                </View>

                {isEditingThis ? (
                  <View style={styles.editCommentWrap}>
                    <TextInput
                      value={editingCommentBody}
                      onChangeText={setEditingCommentBody}
                      multiline
                      autoFocus
                      style={[
                        styles.editCommentInput,
                        {
                          color: theme.textPrimary,
                          backgroundColor: theme.bgCanvas,
                          borderColor: theme.borderHairline,
                        },
                      ]}
                    />
                    <View style={styles.editCommentActions}>
                      <Pressable onPress={() => setEditingCommentId(null)}>
                        <Text style={{ color: theme.textSecondary, fontSize: 12 }}>Cancel</Text>
                      </Pressable>
                      <Pressable onPress={() => handleSaveCommentEdit(c)}>
                        <Text style={{ color: theme.focusRing, fontSize: 12, fontWeight: "600" }}>
                          Save
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <MarkdownView markdown={c.body} />
                )}
              </View>
            );
          })}

          <View
            style={[
              styles.commentComposer,
              { backgroundColor: theme.bgCanvas, borderColor: theme.borderHairline },
            ]}
          >
            <Pressable
              onPress={handleAttachCommentImage}
              disabled={uploadingCommentImg}
              style={styles.commentAttachBtn}
            >
              {uploadingCommentImg ? (
                <ActivityIndicator size="small" color={theme.textSecondary} />
              ) : (
                <Ionicons name="image-outline" size={18} color={theme.textSecondary} />
              )}
            </Pressable>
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
  viewOnlyBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    height: 24,
    borderRadius: RADII.pill,
    borderWidth: StyleSheet.hairlineWidth,
    marginLeft: 6,
  },
  viewOnlyText: { fontSize: 11, fontWeight: "600" },
  flex1: { flex: 1 },
  body: { padding: 14, gap: 14 },
  title: { fontSize: 20, fontWeight: "700", letterSpacing: -0.35, lineHeight: 26 },
  byline: { fontSize: 12, marginTop: -8 },
  triageGroup: { gap: 8 },
  rowGap: { flexDirection: "row", alignItems: "center", gap: 7 },
  wrapRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  pickerGroup: { gap: 8 },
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
    gap: 5,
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
  smallBtn: {
    paddingHorizontal: 14,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    borderRadius: RADII.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 12,
  },
  cardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  cardHeaderTitle: {
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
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
  editCommentWrap: { gap: 6 },
  editCommentInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.control,
    padding: 10,
    fontSize: 14,
    minHeight: 64,
  },
  editCommentActions: { flexDirection: "row", justifyContent: "flex-end", gap: 14 },
  commentComposer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.row,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  commentAttachBtn: { width: 28, height: 30, alignItems: "center", justifyContent: "center" },
  commentInput: { flex: 1, fontSize: 14, maxHeight: 100 },
  sendBtn: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
