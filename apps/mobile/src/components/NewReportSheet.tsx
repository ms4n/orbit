import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { AudioModule, RecordingPresets, useAudioRecorder } from "expo-audio";
import * as ImagePicker from "expo-image-picker";
import { REPORT_TYPE_LABELS, boardTypes, type ReportType } from "@orbit/shared";
import { useOrbitMutations, useReports } from "../hooks/useOrbitData";
import { haptics } from "../lib/haptics";
import { reportsApi } from "../lib/reportsApi";
import { useWorkspace } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { TYPE } from "../theme/tokens";
import { Icon } from "./icons/Icon";
import {
  BottomSheet,
  OptionRow,
  Popover,
  ProjectDot,
  Segmented,
  TeamDot,
  usePopover,
} from "./ui";

const PLACEHOLDERS: Record<ReportType, string> = {
  bug: "What went wrong?",
  feature: "What should it do?",
  task: "What needs doing?",
};
const SHORT_LABELS: Record<ReportType, string> = { bug: "Bug", feature: "Feature", task: "Work" };
const MAX_DICTATION_SECONDS = 120;
const COMPOSE_MAX_CHARS = 8000;

const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
const firstLine = (text: string, max: number, fallback: string) =>
  (text.split("\n").find((l) => l.trim()) ?? fallback).replace(/^[#>*\-\s]+/, "").slice(0, max) || fallback;

/**
 * New item sheet: web `NewReportDialog`. Type or dictate; on save the AI
 * tidies the text into a report. A public report stops for review first.
 */
export function NewReportSheet() {
  const { theme } = useOrbitTheme();
  const { newReportOpen, newReportProjectId, newReportDraft, clearNewReportDraft, closeNewReport, activeTeamId } =
    useWorkspace();
  const { data: reportsData } = useReports();
  const { createReport } = useOrbitMutations();

  const [type, setType] = useState<ReportType>("bug");
  const [typeOptions, setTypeOptions] = useState<ReportType[]>(["bug", "feature", "task"]);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [teamPicker, setTeamPicker] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [isPublic, setIsPublic] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tidying, setTidying] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Public reports: the tidied text waits in the fields until the person publishes it. */
  const [review, setReview] = useState<{ raw: { title: string; body: string } | null; failed: boolean } | null>(null);

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const submitToken = useRef(0);
  const titleRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const teamPop = usePopover();
  const projectPop = usePopover();

  const teams = reportsData?.teams ?? [];
  const allProjects = reportsData?.projects ?? [];
  const viewerTeamIds = reportsData?.viewer?.teamIds ?? [];

  // Opens for where you are: a general team makes work items, an engineering team bugs or
  // features, All teams any type with a team picker. A project follows its own team.
  useEffect(() => {
    submitToken.current += 1;
    if (!newReportOpen) return;
    const project = newReportProjectId ? allProjects.find((p) => p.id === newReportProjectId) : undefined;
    const team = newReportProjectId
      ? project?.teamId
        ? teams.find((t) => t.id === project.teamId)
        : undefined
      : teams.find((t) => t.id === activeTeamId);
    const ownFirst = teams.find((t) => viewerTeamIds.includes(t.id))?.id ?? null;
    let ctx = team
      ? { types: boardTypes(team.boardMode), teamId: team.id as string | null, picker: false }
      : { types: boardTypes("all"), teamId: newReportProjectId ? null : ownFirst, picker: !newReportProjectId && teams.length > 0 };
    const wanted = newReportDraft?.type;
    if (wanted && !ctx.types.includes(wanted)) {
      ctx = { types: boardTypes("all"), teamId: ctx.teamId, picker: teams.length > 0 };
    }
    setTypeOptions(ctx.types);
    setType(wanted ?? ctx.types[0] ?? "bug");
    setTeamId(ctx.teamId);
    setTeamPicker(ctx.picker);
    setProjectId(newReportProjectId ?? null);
    setTitle(newReportDraft?.title ?? "");
    setBody(newReportDraft?.body ?? "");
    setReview(null);
    setError(null);
    setVoiceError(null);
    setSaving(false);
    setTidying(false);
    setIsPublic(false);
    if (newReportDraft) clearNewReportDraft();
    // Runs once per open; the data it reads is whatever is loaded then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newReportOpen]);

  useEffect(() => {
    if (!recording) {
      setElapsed(0);
      return;
    }
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);

  const projects = teamPicker
    ? allProjects.filter((p) => !p.teamId || p.teamId === teamId)
    : teamId
      ? allProjects.filter((p) => p.teamId === teamId || p.id === projectId)
      : allProjects;
  const project = projects.find((p) => p.id === projectId) ?? null;
  const team = teams.find((t) => t.id === teamId) ?? null;
  const label = REPORT_TYPE_LABELS[type].one;
  const publishing = Boolean(project?.isPublic && isPublic);
  const canSave = Boolean(title.trim() || body.trim()) && !saving && !recording && !transcribing && !uploading;

  const stopRecorder = async () => {
    setRecording(false);
    await recorder.stop().catch(() => {});
    await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    return recorder.uri ?? null;
  };

  const safeClose = async () => {
    submitToken.current += 1;
    if (recording) await stopRecorder();
    closeNewReport();
  };

  const toggleVoice = async () => {
    if (transcribing) return;
    setVoiceError(null);
    if (recording) {
      haptics.light();
      setTranscribing(true);
      try {
        const uri = await stopRecorder();
        const text = uri ? (await reportsApi.transcribe(uri)).trim() : "";
        if (!text) setVoiceError("Didn't catch that. Try again.");
        else setBody((cur) => (cur.trim() ? `${cur.trimEnd()}\n\n${text}` : text));
      } catch (err) {
        setVoiceError(err instanceof Error ? err.message : "Couldn't transcribe that. Try again.");
      } finally {
        setTranscribing(false);
      }
      return;
    }
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setVoiceError("Microphone is off for Orbit. Tap here to open Settings.");
      return;
    }
    try {
      await AudioModule.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
      haptics.medium();
    } catch (err) {
      await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
      setVoiceError(err instanceof Error ? err.message : "Couldn't start the microphone.");
    }
  };

  // Stops at the limit itself, keeping the audio.
  useEffect(() => {
    if (recording && elapsed >= MAX_DICTATION_SECONDS) void toggleVoice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, elapsed]);

  const attachImage = async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.82 });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    setUploading(true);
    setError(null);
    try {
      const uploaded = await reportsApi.uploadFile(
        asset.uri,
        asset.fileName ?? `screenshot-${Date.now()}.jpg`,
        asset.mimeType ?? "image/jpeg"
      );
      const md = `![${uploaded.name}](${uploaded.url})`;
      setBody((cur) => (cur.trim() ? `${cur.trimEnd()}\n\n${md}` : md));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed. Try again.");
    } finally {
      setUploading(false);
    }
  };

  const create = async (token: number, draft: { title: string; body: string }) => {
    try {
      await createReport.mutateAsync({
        type,
        title: draft.title,
        body: draft.body,
        project: projectId,
        teams: teamId ? [teamId] : [],
        hiddenFromPublic: !publishing,
      });
      haptics.success();
      // A stale submit never closes or resets a newer sheet.
      if (token === submitToken.current) closeNewReport();
    } catch (err) {
      if (token !== submitToken.current) return;
      setError(err instanceof Error ? err.message : "Couldn't save it. Try again.");
      setSaving(false);
    }
  };

  const submit = async () => {
    if (!canSave) return;
    const token = ++submitToken.current;
    const raw = { title: title.trim(), body: body.trim() };
    // Untitled: the description's first line stands in until (or unless) the AI names it.
    const asWritten = { title: raw.title || firstLine(raw.body, 120, "Untitled report"), body: raw.body };
    setSaving(true);
    setError(null);

    // Already tidied and checked by the person: save the fields as they are.
    if (review) return create(token, asWritten);

    let draft = asWritten;
    let tidied: "changed" | "same" | "failed" | null = null;
    // Nothing to tidy without a description; never block saving on the AI.
    if (raw.body && raw.body.length <= COMPOSE_MAX_CHARS) {
      setTidying(true);
      try {
        const res = await reportsApi.compose({
          kind: "report",
          type,
          ...(raw.title ? { title: raw.title } : {}),
          text: raw.body,
        });
        draft = { title: (res.title || asWritten.title).slice(0, 300), body: res.body || asWritten.body };
        tidied = res.changed ? "changed" : "same";
      } catch {
        tidied = "failed";
      }
      // Closed meanwhile: create nothing, touch nothing.
      if (token !== submitToken.current) return;
      setTidying(false);
    }

    // Only people publish, after seeing the text: a public report stops here for review.
    if (publishing && tidied) {
      setTitle(draft.title);
      setBody(draft.body);
      setReview({ raw: tidied === "changed" ? asWritten : null, failed: tidied === "failed" });
      setSaving(false);
      return;
    }
    return create(token, draft);
  };

  const restoreWritten = () => {
    if (!review?.raw) return;
    setTitle(review.raw.title);
    setBody(review.raw.body);
    setReview({ raw: null, failed: false });
  };

  const footer = (
    <View style={[styles.footer, { borderTopColor: theme.borderHairline }]}>
      <View style={styles.footerLeft}>
        <Pressable
          ref={projectPop.anchor}
          accessibilityRole="button"
          accessibilityLabel={`Project, ${project?.name ?? "No project"}`}
          disabled={saving}
          onPress={() => {
            haptics.light();
            projectPop.show();
          }}
          style={({ pressed }) => [styles.pill, { backgroundColor: pressed ? theme.bgActive : theme.bgHover }]}
        >
          {project ? <ProjectDot color={project.color} /> : null}
          <Text numberOfLines={1} style={[styles.pillText, { color: theme.textSecondary }]}>
            {project?.name ?? "No project"}
          </Text>
          <Icon name="ChevronDown" size={14} color={theme.textTertiary} />
        </Pressable>
        {project?.isPublic ? (
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: isPublic }}
            accessibilityLabel="Show on In the Works"
            disabled={saving}
            onPress={() => {
              haptics.light();
              setIsPublic((on) => !on);
            }}
            style={[styles.round, { backgroundColor: isPublic ? theme.bgActive : "transparent" }]}
          >
            <Icon
              name={isPublic ? "Globe" : "GlobeOff"}
              size={16}
              color={isPublic ? theme.statusSuccess : theme.textTertiary}
            />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.footerRight}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Attach a screenshot"
          disabled={uploading || saving}
          onPress={() => void attachImage()}
          style={styles.round}
        >
          {uploading ? (
            <ActivityIndicator size="small" color={theme.textSecondary} />
          ) : (
            <Icon name="ImagePlus" size={16} color={theme.textSecondary} />
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: recording }}
          accessibilityLabel={recording ? "Stop dictating" : "Dictate the description"}
          disabled={transcribing || saving}
          onPress={() => void toggleVoice()}
          style={[styles.round, recording && { backgroundColor: theme.bgHover }]}
        >
          {transcribing ? (
            <ActivityIndicator size="small" color={theme.textSecondary} />
          ) : recording ? (
            <Icon name="Square" size={16} color={theme.p1Urgent} />
          ) : (
            <Icon name="Mic" size={16} color={theme.textSecondary} />
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!canSave}
          onPress={() => void submit()}
          style={({ pressed }) => [
            styles.save,
            { backgroundColor: theme.accentPrimary, opacity: !canSave ? 0.4 : pressed ? 0.85 : 1 },
          ]}
        >
          <Text style={[styles.saveText, { color: theme.accentContrast }]}>
            {tidying ? "Tidying up..." : review && publishing ? "Publish" : `Add ${label}`}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <BottomSheet
      open={newReportOpen}
      onClose={() => void safeClose()}
      label={`New ${label.toLowerCase()}`}
      footer={footer}
    >
      <View style={styles.body}>
        {typeOptions.length > 1 || teamPicker ? (
          <View style={styles.topRow}>
            {typeOptions.length > 1 ? (
              <Segmented
                value={type}
                onChange={(t) => {
                  if (!saving && !review) setType(t);
                }}
                options={typeOptions.map((t) => ({ value: t, label: SHORT_LABELS[t] }))}
              />
            ) : null}
            {teamPicker && teams.length > 0 ? (
              <Pressable
                ref={teamPop.anchor}
                accessibilityRole="button"
                accessibilityLabel={`Team, ${team?.name ?? "No team"}`}
                disabled={saving}
                onPress={teamPop.show}
                style={({ pressed }) => [styles.teamChip, { backgroundColor: pressed ? theme.bgActive : theme.bgHover }]}
              >
                {team ? <TeamDot color={team.color} /> : null}
                <Text numberOfLines={1} style={[styles.teamChipText, { color: theme.textPrimary }]}>
                  {team?.name ?? "No team"}
                </Text>
                <Icon name="ChevronDown" size={14} color={theme.textTertiary} />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <TextInput
          ref={titleRef}
          autoFocus
          value={title}
          editable={!saving}
          onChangeText={setTitle}
          onSubmitEditing={() => void submit()}
          returnKeyType="done"
          placeholder={PLACEHOLDERS[type]}
          placeholderTextColor={theme.textTertiary}
          selectionColor={theme.focusRing}
          style={[styles.title, { color: theme.textPrimary }]}
        />
        <TextInput
          value={body}
          editable={!saving}
          onChangeText={setBody}
          multiline
          textAlignVertical="top"
          placeholder="Details in markdown (optional). You can add screenshots after saving."
          placeholderTextColor={theme.textTertiary}
          selectionColor={theme.focusRing}
          style={[styles.details, { color: theme.textSecondary }]}
        />

        {review ? (
          <Text style={[TYPE.meta, { color: theme.textTertiary }]}>
            {review.failed
              ? "AI tidy-up isn't available right now. Check the text, then publish."
              : review.raw
                ? "Tidied by AI. Check it, then publish."
                : "Check the text, then publish."}
            {review.raw ? (
              <Text style={{ color: theme.textSecondary }} onPress={restoreWritten}>
                {" · Undo"}
              </Text>
            ) : null}
          </Text>
        ) : null}
        {recording || transcribing ? (
          <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>
            {recording ? `Listening ${clock(elapsed)}. Tap stop when you're done.` : "Transcribing..."}
          </Text>
        ) : null}
        {voiceError ? (
          <Text
            accessibilityRole="alert"
            onPress={() => {
              if (voiceError.startsWith("Microphone is off")) Linking.openSettings().catch(() => {});
            }}
            style={[TYPE.meta, { color: theme.p1Urgent }]}
          >
            {voiceError}
          </Text>
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" style={[TYPE.meta, { color: theme.p1Urgent }]}>
            {error}
          </Text>
        ) : null}
      </View>

      <Popover open={teamPop.open} onClose={teamPop.hide} anchor={teamPop.anchor} width={220}>
        {[{ id: null as string | null, name: "No team", color: null as string | null }, ...teams].map((t) => (
          <OptionRow
            key={t.id ?? "none"}
            label={t.name}
            selected={teamId === t.id}
            left={t.color ? <TeamDot color={t.color} /> : <View style={styles.dotSpacer} />}
            onPress={() => {
              haptics.light();
              teamPop.hide();
              setTeamId(t.id);
              // A project from another team doesn't follow a team change.
              const current = allProjects.find((p) => p.id === projectId);
              if (current?.teamId && current.teamId !== t.id) setProjectId(null);
            }}
          />
        ))}
      </Popover>

      <Popover open={projectPop.open} onClose={projectPop.hide} anchor={projectPop.anchor} width={260}>
        {[{ id: null as string | null, name: "No project", color: null as string | null }, ...projects].map((p) => (
          <OptionRow
            key={p.id ?? "none"}
            label={p.name}
            selected={projectId === p.id}
            left={p.color ? <ProjectDot color={p.color} /> : <View style={styles.dotSpacer} />}
            onPress={() => {
              haptics.light();
              projectPop.hide();
              setProjectId(p.id);
              setIsPublic(false);
            }}
          />
        ))}
      </Popover>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  tabular: { fontVariant: ["tabular-nums"] },
  body: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12, gap: 12 },
  topRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingBottom: 4 },
  teamChip: {
    height: 28,
    maxWidth: 200,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 14,
  },
  teamChipText: { fontSize: 12.5, fontWeight: "500", flexShrink: 1 },
  title: { fontSize: 16, lineHeight: 22, paddingVertical: 4 },
  details: { fontSize: 14, lineHeight: 21, minHeight: 84, maxHeight: 220, padding: 0 },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  footerLeft: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 },
  footerRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  pill: {
    height: 36,
    maxWidth: 240,
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 18,
  },
  pillText: { fontSize: 13.5, fontWeight: "500", flexShrink: 1 },
  round: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  save: { height: 36, paddingHorizontal: 16, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  saveText: { fontSize: 13.5, fontWeight: "600" },
  dotSpacer: { width: 8, height: 8 },
});
