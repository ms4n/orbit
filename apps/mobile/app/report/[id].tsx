import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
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
import * as Clipboard from "expo-clipboard";
import * as ImagePicker from "expo-image-picker";
import {
  REPORT_STATUS_LABELS,
  REPORT_TARGET_PRESETS,
  canEditReport,
  reportProjectIds,
  reportTeamIds,
  reportTimeline,
  type Report,
  type ReportComment,
  type ReportPriority,
  type ReportStatus,
} from "@orbit/shared";
import { Icon, type IconName } from "../../src/components/icons/Icon";
import { MarkdownView } from "../../src/components/MarkdownView";
import { NotesEditor, PageTabs, type PageTab } from "../../src/components/NotesEditor";
import { OwnerStack } from "../../src/components/ReportBoard";
import {
  Button,
  EmptyNote,
  IconButton,
  OptionRow,
  Popover,
  ProjectDot,
  Segmented,
  SheetFrame,
  TeamDot,
  VisibilityIcon,
  ago,
  usePopover,
} from "../../src/components/ui";
import {
  useOrbitMutations,
  useReportByRef,
  useReportComments,
  useReports,
} from "../../src/hooks/useOrbitData";
import { useAuth } from "../../src/lib/auth";
import { haptics } from "../../src/lib/haptics";
import {
  PRIORITY_ORDER,
  STATUS_ORDER,
  TYPE_META,
  capitalize,
  formatIst,
  reportToMarkdown,
  userName,
} from "../../src/lib/reportMeta";
import { reportsApi } from "../../src/lib/reportsApi";
import { useWorkspace } from "../../src/lib/workspaceContext";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { TYPE, priorityColor, statusColor, themedColor, tint } from "../../src/theme/tokens";
import { startOrbitLiveActivity, updateOrbitLiveActivity } from "../../src/widgets/OrbitFocusActivity";

const TAB_SUGGESTIONS = ["Fix notes", "Proof", "Test results"];

/**
 * Report detail: web `ReportSheet` + `ReportPanel` (sheet variant). Presented
 * as a transparent modal route so it floats over the board like the PWA sheet.
 */
export default function ReportDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { theme } = useOrbitTheme();
  const { user } = useAuth();
  const { setScreenContext, setVoiceOpen } = useWorkspace();
  const { data, isLoading: listLoading } = useReports();
  const [open, setOpen] = useState(true);
  const close = () => setOpen(false);

  const cached = useMemo(
    () =>
      (data?.reports ?? []).find(
        (r) => r.id === id || (id && String(r.number) === id.replace(/^#/, ""))
      ) ?? null,
    [data?.reports, id]
  );
  // Direct GET by id or #number so cold-start deep links never dead-end.
  const { data: fetched, isLoading: refLoading } = useReportByRef(id, !cached);
  const report = cached ?? fetched?.report ?? null;

  useFocusEffect(
    useCallback(() => {
      if (report) setScreenContext({ reportId: report.id });
    }, [report, setScreenContext])
  );

  return (
    <SheetFrame
      open={open}
      onClose={close}
      onExited={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
      label={report ? `#${report.number} ${report.title}` : "Report"}
      full
      scroll={false}
    >
      {report ? (
        <ReportPanel
          report={report}
          viewerEmail={(data?.viewer?.email ?? user?.email ?? "").toLowerCase()}
          onClose={close}
          // The composer opens over the sheet with this report attached to the command.
          onAskAi={() => setVoiceOpen(true)}
        />
      ) : (
        <View style={styles.missing}>
          {listLoading || refLoading ? (
            <ActivityIndicator color={theme.textSecondary} />
          ) : (
            <>
              <Text style={[TYPE.meta, { color: theme.textTertiary }]}>This report no longer exists.</Text>
              <Button label="Close" onPress={close} />
            </>
          )}
        </View>
      )}
    </SheetFrame>
  );
}

/* ------------------------------------------------------------------ */
/* Panel                                                                */
/* ------------------------------------------------------------------ */

function ReportPanel({
  report,
  viewerEmail,
  onClose,
  onAskAi,
}: {
  report: Report;
  viewerEmail: string;
  onClose: () => void;
  onAskAi: () => void;
}) {
  const { theme } = useOrbitTheme();
  const { data } = useReports();
  const {
    createTask,
    updateReport,
    deleteReport,
    addReportPage,
    updateReportPage,
    deleteReportPage,
  } = useOrbitMutations();

  const teams = data?.teams ?? [];
  const users = data?.users ?? [];
  const projects = data?.projects ?? [];
  const viewer = data?.viewer;
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const editable = canEditReport(viewer, report, projectMap, teams.length);

  const [titleDraft, setTitleDraft] = useState(report.title);
  const [activeTab, setActiveTab] = useState<string>("overview");
  const [pane, setPane] = useState<"notes" | "comments">("notes");
  const [copied, setCopied] = useState(false);
  const [madeTask, setMadeTask] = useState(false);
  const [newPageId, setNewPageId] = useState<string | null>(null);
  const initialized = useRef<string | null>(null);

  // Open on the pinned tab (the readme) when there is one, like web.
  useEffect(() => {
    setTitleDraft(report.title);
    if (initialized.current !== report.id) {
      initialized.current = report.id;
      const pinnedValid = report.pinnedPageId && report.pages.some((p) => p.id === report.pinnedPageId);
      setActiveTab(pinnedValid ? report.pinnedPageId! : "overview");
    } else if (activeTab !== "overview" && !report.pages.some((p) => p.id === activeTab)) {
      setActiveTab("overview");
    }
  }, [report, activeTab]);

  const activePage = activeTab === "overview" ? null : (report.pages.find((p) => p.id === activeTab) ?? null);
  const pinnedPage = report.pinnedPageId ? report.pages.find((p) => p.id === report.pinnedPageId) : undefined;
  const tabs: PageTab[] = [
    ...(pinnedPage ? [{ id: pinnedPage.id, title: pinnedPage.title, pinned: true }] : []),
    { id: "overview", title: "Overview", pinned: !pinnedPage },
    ...report.pages.filter((p) => p.id !== pinnedPage?.id).map((p) => ({ id: p.id, title: p.title })),
  ];

  const meta = TYPE_META[report.type];
  const currentMarkdown = activePage ? activePage.body : report.body;
  const projectIds = reportProjectIds(report);
  const teamIds = reportTeamIds(report);
  const reportProjects = projectIds.map((pid) => projectMap.get(pid)).filter((p) => p !== undefined);
  const hasPublicProject = reportProjects.some((p) => p.isPublic);
  const isPublic = hasPublicProject && !report.hiddenFromPublic;
  const firstTeam = teamIds.length > 0 ? teams.find((t) => t.id === teamIds[0]) : undefined;
  const commentCount = report.commentCounts?.[activePage ? activePage.id : "overview"] ?? 0;
  const reporterName =
    report.reporter ?? (report.createdBy.startsWith("api:") ? null : userName(report.createdBy, users));

  const patch = (p: Parameters<typeof updateReport.mutate>[0]["patch"]) =>
    updateReport.mutate({ id: report.id, patch: p });

  const saveTitle = () => {
    const trimmed = titleDraft.trim();
    if (!editable || !trimmed || trimmed === report.title) return;
    patch({ title: trimmed });
  };

  const saveBody = async (next: string) => {
    try {
      if (activePage) {
        await updateReportPage.mutateAsync({ reportId: report.id, pageId: activePage.id, input: { body: next } });
      } else {
        await updateReport.mutateAsync({ id: report.id, patch: { body: next } });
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
      const uploaded = await reportsApi.uploadFile(
        asset.uri,
        asset.fileName ?? `image-${Date.now()}.jpg`,
        asset.mimeType ?? "image/jpeg"
      );
      return `![${uploaded.name}](${uploaded.url})`;
    } catch (err) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Try again.");
      return null;
    }
  };

  const tidy = async (draft: string): Promise<string | null> => {
    try {
      const res = await reportsApi.compose({
        kind: activePage ? "page" : "report",
        type: report.type,
        title: activePage ? activePage.title : report.title,
        text: draft,
      });
      return res.body ?? null;
    } catch (err) {
      Alert.alert("AI Tidy failed", err instanceof Error ? err.message : "Try again.");
      return null;
    }
  };

  const addTab = async (title: string) => {
    try {
      const res = await addReportPage.mutateAsync({ reportId: report.id, input: { title, body: "" } });
      setNewPageId(res.page.id);
      setActiveTab(res.page.id);
      setPane("notes");
    } catch (err) {
      Alert.alert("Couldn't add tab", err instanceof Error ? err.message : "Try again.");
    }
  };

  const setStatus = (status: ReportStatus) => {
    haptics.light();
    patch({ status });
    updateOrbitLiveActivity(
      {
        kind: "report",
        badge: `#${report.number}`,
        title: report.title,
        subtitle: report.target ? `Target: ${report.target}` : "Live report tracker",
        statusLabel: REPORT_STATUS_LABELS[status],
        accentHex: statusColor(status, theme),
      },
      report.id
    ).catch(() => {});
  };

  const toggleIn = (list: string[], value: string) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  const togglePublic = () => {
    if (!editable) return;
    if (!report.hiddenFromPublic) {
      patch({ hiddenFromPublic: true });
      return;
    }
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
        { text: "Publish", onPress: () => patch({ hiddenFromPublic: false }) },
      ]
    );
  };

  const copyMarkdown = async () => {
    await Clipboard.setStringAsync(reportToMarkdown(report)).catch(() => {});
    haptics.success();
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const sharePublicLink = async () => {
    const url = reportsApi.publicReportUrl(report.number);
    await Clipboard.setStringAsync(url).catch(() => {});
    haptics.light();
    Share.share({ message: `#${report.number} ${report.title}\n${url}`, url }).catch(() => {});
  };

  const makeTask = async () => {
    if (madeTask) return;
    try {
      await createTask.mutateAsync({
        title: `#${report.number} ${report.title}`,
        description: `Linked to Orbit report #${report.number}\n${reportsApi.publicReportUrl(report.number)}`,
        priority: report.priority === "urgent" ? 1 : report.priority === "high" ? 2 : 3,
        status: "open",
        scheduledDate: null,
      });
      setMadeTask(true);
    } catch (err) {
      Alert.alert("Couldn't create task", err instanceof Error ? err.message : "Try again.");
    }
  };

  const remove = () => {
    Alert.alert("Delete for everyone?", `#${report.number} "${report.title}" will be deleted for the whole team.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete for everyone",
        style: "destructive",
        onPress: async () => {
          await deleteReport.mutateAsync(report.id).catch(() => {});
          onClose();
        },
      },
    ]);
  };

  const pinLive = async () => {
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
      Alert.alert("Pinned to Dynamic Island", `#${report.number} is now live on your Lock Screen & Dynamic Island.`);
    } else {
      Alert.alert("Dynamic Island unavailable", "Live Activities require an iOS build with Live Activities enabled.");
    }
  };

  return (
    <View style={styles.panel}>
      <View style={styles.topBar}>
        <Text style={[styles.number, { color: theme.textTertiary }]}>#{report.number}</Text>
        {!editable ? (
          <View style={[styles.readOnly, { backgroundColor: theme.bgHover }]}>
            <Icon name="Globe" size={12} color={theme.statusSuccess} />
            <Text numberOfLines={1} style={[styles.readOnlyText, { color: theme.textSecondary }]}>
              Read-only
            </Text>
          </View>
        ) : null}
        <View style={styles.flex1} />
        <IconButton round size={40} icon="Sparkles" label="Ask Orbit about this report" onPress={onAskAi} />
        <IconButton
          round
          size={40}
          icon={copied ? "Check" : "Copy"}
          label="Copy as markdown"
          color={copied ? theme.statusSuccess : undefined}
          onPress={() => void copyMarkdown()}
        />
        {isPublic ? (
          <IconButton round size={40} icon="Link" label="Copy public link" onPress={() => void sharePublicLink()} />
        ) : null}
        <IconButton
          round
          size={40}
          icon={madeTask ? "CheckCircle2" : "Plus"}
          label="Make a task in my Inbox"
          color={madeTask ? theme.statusSuccess : undefined}
          onPress={() => void makeTask()}
        />
        {editable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isPublic ? "On the public board. Hide it" : "Not public. Show on the public board"}
            hitSlop={2}
            onPress={togglePublic}
            style={[styles.touch, { opacity: !hasPublicProject && report.hiddenFromPublic ? 0.4 : 1 }]}
          >
            <View
              style={[
                styles.publicDot,
                { backgroundColor: isPublic ? tint(theme.statusSuccess, 0.14) : tint(theme.p1Urgent, 0.1) },
              ]}
            >
              <VisibilityIcon isPublic={isPublic} size={18} />
            </View>
          </Pressable>
        ) : null}
        {editable ? (
          <IconButton round size={40} icon="Trash2" label="Delete" color={theme.p1Urgent} onPress={remove} />
        ) : null}
        <IconButton round size={40} icon="X" label="Close" onPress={onClose} />
      </View>

      <ScrollView
        style={styles.flex1}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.body}
      >
        <TextInput
          value={titleDraft}
          onChangeText={setTitleDraft}
          onBlur={saveTitle}
          editable={editable}
          multiline
          scrollEnabled={false}
          placeholder="Title"
          placeholderTextColor={theme.textTertiary}
          selectionColor={theme.focusRing}
          style={[styles.title, { color: theme.textPrimary }]}
        />

        <View style={styles.pills}>
          <PickerPill label={REPORT_STATUS_LABELS[report.status]} primary disabled={!editable}>
            {(done) =>
              STATUS_ORDER.map((s) => (
                <OptionRow
                  key={s}
                  label={REPORT_STATUS_LABELS[s]}
                  selected={report.status === s}
                  left={<View style={[styles.stageDot, { backgroundColor: statusColor(s, theme) }]} />}
                  onPress={() => {
                    done();
                    if (s !== report.status) setStatus(s);
                  }}
                />
              ))
            }
          </PickerPill>

          <PickerPill
            disabled={!editable}
            label={
              reportProjects.length > 0
                ? `${reportProjects[0]!.name}${reportProjects.length > 1 ? ` +${reportProjects.length - 1}` : ""}`
                : "Project"
            }
            left={
              reportProjects.length > 0 ? (
                <ProjectDot color={reportProjects[0]!.color} />
              ) : (
                <Icon name="Folder" size={14} color={theme.textSecondary} />
              )
            }
            right={
              reportProjects.length > 0 ? <VisibilityIcon isPublic={reportProjects[0]!.isPublic} size={14} /> : undefined
            }
          >
            {() =>
              projects.length === 0
                ? [<EmptyNote key="none">No projects yet.</EmptyNote>]
                : projects.map((p) => (
                    <OptionRow
                      key={p.id}
                      label={p.name}
                      selected={projectIds.includes(p.id)}
                      left={<ProjectDot color={p.color} />}
                      right={<VisibilityIcon isPublic={p.isPublic} size={12} />}
                      onPress={() => patch({ projects: toggleIn(projectIds, p.id) })}
                    />
                  ))
            }
          </PickerPill>

          {teams.length > 0 ? (
            <PickerPill
              disabled={!editable}
              label={teamIds.length === 1 && firstTeam ? firstTeam.name : teamIds.length > 1 ? `${teamIds.length}` : "Team"}
              left={
                <Icon
                  name="Users"
                  size={14}
                  color={firstTeam ? themedColor(firstTeam.color, theme) : theme.textSecondary}
                />
              }
            >
              {() =>
                teams.map((t) => (
                  <OptionRow
                    key={t.id}
                    label={t.name}
                    selected={teamIds.includes(t.id)}
                    left={<TeamDot color={t.color} />}
                    onPress={() => patch({ teams: toggleIn(teamIds, t.id) })}
                  />
                ))
              }
            </PickerPill>
          ) : null}

          <PickerPill
            disabled={!editable}
            label={report.priority ? capitalize(report.priority) : ""}
            a11y="Priority"
            left={
              <Icon
                name="Flag"
                size={14}
                color={report.priority ? priorityColor(report.priority, theme) : theme.textSecondary}
              />
            }
          >
            {(done) => [
              ...PRIORITY_ORDER.map((p: ReportPriority) => (
                <OptionRow
                  key={p}
                  label={capitalize(p)}
                  selected={report.priority === p}
                  left={<Icon name="Flag" size={14} color={priorityColor(p, theme)} />}
                  onPress={() => {
                    done();
                    patch({ priority: p });
                  }}
                />
              )),
              <OptionRow
                key="none"
                label="No priority"
                selected={!report.priority}
                left={<Icon name="Flag" size={14} color={theme.textTertiary} />}
                onPress={() => {
                  done();
                  patch({ priority: null });
                }}
              />,
            ]}
          </PickerPill>

          <PickerPill
            disabled={!editable}
            a11y="Owners"
            label={
              report.owners.length === 0
                ? ""
                : report.owners.length === 1
                  ? userName(report.owners[0]!, users)
                  : `${report.owners.length} owners`
            }
            left={
              report.owners.length > 0 ? (
                <OwnerStack owners={report.owners} users={users} />
              ) : (
                <Icon name="UserPlus" size={14} color={theme.textSecondary} />
              )
            }
          >
            {() =>
              users.map((u) => {
                const email = u.email.toLowerCase();
                const owners = report.owners.map((o) => o.toLowerCase());
                return (
                  <OptionRow
                    key={u.email}
                    label={u.name || u.email}
                    selected={owners.includes(email)}
                    onPress={() => patch({ owners: toggleIn(owners, email) })}
                  />
                );
              })
            }
          </PickerPill>

          <PickerPill
            disabled={!editable}
            a11y="Target"
            label={report.target ?? ""}
            left={<Icon name="CalendarDays" size={14} color={theme.textSecondary} />}
          >
            {(done) => [
              ...REPORT_TARGET_PRESETS.map((t) => (
                <OptionRow
                  key={t}
                  label={t}
                  selected={report.target === t}
                  onPress={() => {
                    done();
                    patch({ target: t });
                  }}
                />
              )),
              <OptionRow
                key="none"
                label="No target"
                selected={!report.target}
                onPress={() => {
                  done();
                  patch({ target: null });
                }}
              />,
            ]}
          </PickerPill>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: Boolean(report.needsInfo) }}
            disabled={!editable}
            onPress={() => {
              haptics.light();
              patch({ needsInfo: !report.needsInfo });
            }}
            style={[
              styles.pill,
              report.needsInfo
                ? { backgroundColor: tint(theme.p2High, 0.14), borderColor: "transparent" }
                : { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
            ]}
          >
            <Icon name="HelpCircle" size={14} color={report.needsInfo ? theme.p2High : theme.textSecondary} />
            <Text style={[styles.pillText, { color: report.needsInfo ? theme.p2High : theme.textSecondary }]}>
              Needs info
            </Text>
          </Pressable>

          {Platform.OS === "ios" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Track on Dynamic Island"
              onPress={() => void pinLive()}
              style={[styles.pill, { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline }]}
            >
              <Icon name="Live" size={14} color={theme.statusSuccess} />
              <Text style={[styles.pillText, { color: theme.textSecondary }]}>Track live</Text>
            </Pressable>
          ) : null}
        </View>

        <Text style={[TYPE.meta, { color: theme.textTertiary }]}>
          {[meta.one, reporterName ? `by ${reporterName}` : null, report.source ? `via ${report.source}` : null]
            .filter(Boolean)
            .join(" · ")}
        </Text>

        <Timeline report={report} />

        <View style={[styles.docs, { borderTopColor: theme.borderHairline }]}>
          <View style={styles.docsBar}>
            <PageTabs
              tabs={tabs}
              activeId={activeTab}
              onSelect={(tab) => {
                setActiveTab(tab);
                setNewPageId(null);
              }}
              editable={editable}
              onAdd={(title) => void addTab(title)}
              suggestions={TAB_SUGGESTIONS}
              pinLabel={
                activePage
                  ? report.pinnedPageId === activePage.id
                    ? "Unpin tab"
                    : "Pin as readme"
                  : report.pinnedPageId
                    ? "Pin Overview as readme"
                    : undefined
              }
              onTogglePin={() => {
                haptics.light();
                patch({
                  pinnedPageId: activePage ? (report.pinnedPageId === activePage.id ? null : activePage.id) : null,
                });
              }}
              onDelete={
                activePage
                  ? () =>
                      Alert.alert("Delete tab?", `"${activePage.title}" and its notes will be removed.`, [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Delete",
                          style: "destructive",
                          onPress: () => deleteReportPage.mutate({ reportId: report.id, pageId: activePage.id }),
                        },
                      ])
                  : undefined
              }
            />
            <View style={styles.flex1} />
            <Segmented
              value={pane}
              onChange={setPane}
              options={[
                { value: "notes", label: "Notes" },
                { value: "comments", label: "Comments", count: commentCount },
              ]}
            />
          </View>

          {pane === "notes" ? (
            <NotesEditor
              docKey={`${report.id}:${activeTab}`}
              value={currentMarkdown}
              editable={editable}
              placeholder={activePage ? `Write ${activePage.title.toLowerCase()}…` : "Describe it…"}
              startEditing={Boolean(activePage && newPageId === activePage.id)}
              onSave={saveBody}
              onUpload={uploadImage}
              onTidy={tidy}
            />
          ) : (
            <Comments
              reportId={report.id}
              pageId={activePage ? activePage.id : undefined}
              viewerEmail={viewerEmail}
              isSuperAdmin={Boolean(viewer?.isSuperAdmin)}
            />
          )}
        </View>
      </ScrollView>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Pill + picker                                                        */
/* ------------------------------------------------------------------ */

function PickerPill({
  label,
  a11y,
  left,
  right,
  primary,
  disabled,
  children,
}: {
  label: string;
  a11y?: string;
  left?: React.ReactNode;
  right?: React.ReactNode;
  /** Stage pill prints its value in primary text. */
  primary?: boolean;
  disabled?: boolean;
  children: (close: () => void) => React.ReactNode[];
}) {
  const { theme } = useOrbitTheme();
  const pop = usePopover();
  return (
    <>
      <Pressable
        ref={pop.anchor}
        accessibilityRole="button"
        accessibilityLabel={a11y ? `${a11y}${label ? `, ${label}` : ""}` : label}
        disabled={disabled}
        onPress={() => {
          haptics.light();
          pop.show();
        }}
        style={({ pressed }) => [
          styles.pill,
          {
            backgroundColor: pressed ? theme.bgActive : theme.bgSurface,
            borderColor: theme.borderHairline,
          },
        ]}
      >
        {left}
        {label ? (
          <Text
            numberOfLines={1}
            style={[styles.pillText, { color: primary ? theme.textPrimary : theme.textSecondary }]}
          >
            {label}
          </Text>
        ) : null}
        {right}
        {!disabled ? <Icon name="ChevronDown" size={14} color={theme.textTertiary} /> : null}
      </Pressable>
      <Popover open={pop.open} onClose={pop.hide} anchor={pop.anchor} width={250}>
        {children(pop.hide)}
      </Popover>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Timeline (web ReportTimeline)                                        */
/* ------------------------------------------------------------------ */

function Timeline({ report }: { report: Report }) {
  const { theme } = useOrbitTheme();
  const events = reportTimeline(report);
  const label = (i: number): string => {
    const e = events[i]!;
    if (i === 0) return report.type === "feature" ? "Requested" : "Reported";
    if (e.status === "done") return "Done";
    if (e.status === "new") return "Moved back to New";
    return events[i - 1]!.status === "done" ? "Reopened" : "Moved to In progress";
  };
  return (
    <View>
      {events.map((e, i) => (
        <View key={`${e.at}-${i}`} style={styles.timelineRow}>
          <View style={styles.timelineRail}>
            <View style={[styles.timelineDot, { backgroundColor: statusColor(e.status, theme) }]} />
            {i < events.length - 1 ? (
              <View style={[styles.timelineLine, { backgroundColor: theme.borderStrong }]} />
            ) : null}
          </View>
          <View style={styles.timelineText}>
            <Text style={[styles.timelineLabel, { color: theme.textPrimary }]}>{label(i)}</Text>
            <Text style={[TYPE.meta, { color: theme.textTertiary }]}>{formatIst(e.at)}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Comments (web ReportComments, compact)                               */
/* ------------------------------------------------------------------ */

function Comments({
  reportId,
  pageId,
  viewerEmail,
  isSuperAdmin,
}: {
  reportId: string;
  pageId?: string;
  viewerEmail: string;
  isSuperAdmin: boolean;
}) {
  const { theme } = useOrbitTheme();
  const { data, isLoading } = useReportComments(reportId, pageId);
  const { addReportComment, updateReportComment, deleteReportComment } = useOrbitMutations();
  const [text, setText] = useState("");
  const [uploading, setUploading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState("");
  const comments = data?.comments ?? [];

  const post = async () => {
    const body = text.trim();
    if (!body) return;
    try {
      await addReportComment.mutateAsync({ reportId, input: { body, pageId: pageId ?? null } });
      setText("");
      haptics.light();
    } catch (err) {
      Alert.alert("Couldn't post comment", err instanceof Error ? err.message : "Try again.");
    }
  };

  const attach = async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.82 });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    setUploading(true);
    try {
      const uploaded = await reportsApi.uploadFile(
        asset.uri,
        asset.fileName ?? `comment-${Date.now()}.jpg`,
        asset.mimeType ?? "image/jpeg"
      );
      const md = `![${uploaded.name}](${uploaded.url})`;
      setText((prev) => (prev.trim() ? `${prev.trim()}\n\n${md}` : md));
    } catch (err) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Try again.");
    } finally {
      setUploading(false);
    }
  };

  const saveEdit = async (c: ReportComment) => {
    const body = editingBody.trim();
    if (!body) return;
    try {
      await updateReportComment.mutateAsync({ reportId, commentId: c.id, body, pageId });
      setEditingId(null);
      setEditingBody("");
    } catch (err) {
      Alert.alert("Couldn't update comment", err instanceof Error ? err.message : "Try again.");
    }
  };

  const remove = (c: ReportComment) =>
    Alert.alert("Delete comment?", "This cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => deleteReportComment.mutate({ reportId, commentId: c.id, pageId }),
      },
    ]);

  const tool = (icon: IconName, label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={10} onPress={onPress}>
      <Icon name={icon} size={14} color={theme.textTertiary} />
    </Pressable>
  );

  return (
    <View style={styles.comments}>
      {isLoading && comments.length === 0 ? (
        <ActivityIndicator color={theme.textSecondary} />
      ) : comments.length === 0 ? (
        <EmptyNote style={styles.noComments}>No comments on this tab yet.</EmptyNote>
      ) : (
        comments.map((c) => {
          const mine = Boolean(c.authorEmail) && c.authorEmail === viewerEmail;
          const canManage = mine || isSuperAdmin;
          return (
            <View key={c.id} style={[styles.comment, { borderColor: theme.borderHairline }]}>
              <View style={styles.commentHead}>
                <Text numberOfLines={1} style={[styles.commentAuthor, { color: theme.textPrimary }]}>
                  {c.authorName ?? "Guest"}
                </Text>
                <Text style={[TYPE.meta, { color: theme.textTertiary }]}>{ago(c.createdAt)}</Text>
                <View style={styles.flex1} />
                {canManage && editingId !== c.id ? (
                  <View style={styles.commentTools}>
                    {mine
                      ? tool("Pencil", "Edit comment", () => {
                          setEditingId(c.id);
                          setEditingBody(c.body);
                        })
                      : null}
                    {tool("Trash2", "Delete comment", () => remove(c))}
                  </View>
                ) : null}
              </View>
              {editingId === c.id ? (
                <View style={styles.commentEdit}>
                  <TextInput
                    value={editingBody}
                    onChangeText={setEditingBody}
                    multiline
                    autoFocus
                    selectionColor={theme.focusRing}
                    style={[styles.commentInput, { color: theme.textPrimary }]}
                  />
                  <View style={styles.commentEditActions}>
                    <Button label="Cancel" variant="ghost" onPress={() => setEditingId(null)} />
                    <Button label="Save" variant="primary" onPress={() => void saveEdit(c)} />
                  </View>
                </View>
              ) : (
                <MarkdownView markdown={c.body} emptyPlaceholder="" />
              )}
            </View>
          );
        })
      )}

      <View style={[styles.composer, { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Attach image"
          disabled={uploading}
          hitSlop={8}
          onPress={() => void attach()}
          style={styles.composerBtn}
        >
          {uploading ? (
            <ActivityIndicator size="small" color={theme.textSecondary} />
          ) : (
            <Icon name="Paperclip" size={18} color={theme.textTertiary} />
          )}
        </Pressable>
        <TextInput
          value={text}
          onChangeText={setText}
          multiline
          placeholder="Add a comment"
          placeholderTextColor={theme.textTertiary}
          selectionColor={theme.focusRing}
          style={[styles.composerInput, { color: theme.textPrimary }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Post comment"
          disabled={!text.trim() || addReportComment.isPending}
          onPress={() => void post()}
          style={[
            styles.send,
            { backgroundColor: theme.accentPrimary, opacity: text.trim() ? 1 : 0.3 },
          ]}
        >
          <Icon name="ArrowUp" size={16} color={theme.accentContrast} strokeWidth={2} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1, minWidth: 0 },
  missing: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, minHeight: 220 },
  panel: { flex: 1 },
  topBar: { flexDirection: "row", alignItems: "center", paddingLeft: 20, paddingRight: 10, paddingBottom: 4 },
  number: { fontSize: 13, fontVariant: ["tabular-nums"] },
  readOnly: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 22,
    paddingHorizontal: 7,
    borderRadius: 11,
    marginLeft: 8,
  },
  readOnlyText: { fontSize: 11, fontWeight: "500" },
  touch: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  publicDot: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  body: { paddingHorizontal: 20, paddingBottom: 28, gap: 14 },
  title: { fontSize: 19, lineHeight: 26, fontWeight: "600", letterSpacing: -0.28, padding: 0 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  pill: {
    height: 36,
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 12,
    paddingRight: 10,
    borderRadius: 18,
    borderWidth: 1,
  },
  pillText: { fontSize: 13.5, fontWeight: "500", flexShrink: 1, maxWidth: 160 },
  stageDot: { width: 9, height: 9, borderRadius: 5 },
  timelineRow: { flexDirection: "row", gap: 10, minHeight: 38 },
  timelineRail: { width: 9, alignItems: "center", paddingTop: 4 },
  timelineDot: { width: 9, height: 9, borderRadius: 5 },
  timelineLine: { width: 1, flex: 1, marginVertical: 3 },
  timelineText: { flex: 1, paddingBottom: 8 },
  timelineLabel: { fontSize: 12.5, lineHeight: 16, fontWeight: "500" },
  docs: { borderTopWidth: 1, paddingTop: 10, gap: 10 },
  docsBar: { flexDirection: "row", alignItems: "center", gap: 8 },
  comments: { gap: 10 },
  noComments: { paddingVertical: 16 },
  comment: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, gap: 6 },
  commentHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  commentAuthor: { fontSize: 13, fontWeight: "600", flexShrink: 1 },
  commentTools: { flexDirection: "row", alignItems: "center", gap: 14 },
  commentEdit: { gap: 8 },
  commentInput: { fontSize: 15, lineHeight: 21, minHeight: 60, padding: 0 },
  commentEditActions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 4,
    minHeight: 48,
    padding: 6,
    borderRadius: 24,
    borderWidth: 1,
  },
  composerBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  composerInput: { flex: 1, fontSize: 14, lineHeight: 20, maxHeight: 120, paddingVertical: 8, paddingHorizontal: 4 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
});
