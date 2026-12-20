import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { getLocalToday, parseLocalDate, parseQuickCapture } from "@orbit/shared";
import { useBootstrap, useOrbitMutations } from "../hooks/useOrbitData";
import { haptics } from "../lib/haptics";
import { useWorkspace } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { TYPE } from "../theme/tokens";
import { Icon } from "./icons/Icon";
import { Badge, BottomSheet, OptionRow, Popover, ProjectDot, usePopover } from "./ui";

/** Quick Capture: web `QuickCaptureModal` in its phone sheet. */
export function QuickCaptureSheet() {
  const { theme } = useOrbitTheme();
  const { quickCaptureOpen, quickCaptureDraft, clearQuickCaptureDraft, setQuickCaptureOpen, taskView } = useWorkspace();
  const { data: bootstrap } = useBootstrap();
  const { createTask } = useOrbitMutations();

  const [raw, setRaw] = useState("");
  const [notes, setNotes] = useState("");
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [pickedProjectId, setPickedProjectId] = useState<string | null>(null);
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const picker = usePopover();
  const todayIso = getLocalToday();

  useEffect(() => {
    if (!quickCaptureOpen) return;
    setRaw(quickCaptureDraft?.text ?? "");
    setNotes(quickCaptureDraft?.notes ?? "");
    setPickedDate(quickCaptureDraft?.scheduledDate ?? null);
    setDismissedIds(new Set());
    setError(null);
    setPickedProjectId(taskView.startsWith("project:") ? taskView.slice("project:".length) : null);
    if (quickCaptureDraft) clearQuickCaptureDraft();
    // Runs once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickCaptureOpen]);

  const projects = useMemo(() => (bootstrap?.projects ?? []).filter((p) => !p.archivedAt), [bootstrap?.projects]);
  const labels = bootstrap?.labels ?? [];

  const parsed = useMemo(
    () => parseQuickCapture(raw, { todayIso, dismissedTokenIds: dismissedIds }),
    [raw, todayIso, dismissedIds]
  );

  const matchedProject = useMemo(() => {
    if (!parsed.projectQuery) return null;
    // Autocomplete inserts "My Project" as "#My-Project", so compare with hyphens.
    const norm = (v: string) => v.toLowerCase().replace(/[\s_]+/g, "-");
    const q = norm(parsed.projectQuery);
    return projects.find((p) => norm(p.name) === q) ?? projects.find((p) => norm(p.name).startsWith(q)) ?? null;
  }, [parsed.projectQuery, projects]);

  // A typed #project wins over the picker; otherwise the picker (defaults to the current project).
  const effectiveProject =
    matchedProject ?? (pickedProjectId ? (projects.find((p) => p.id === pickedProjectId) ?? null) : null);
  // Captured from Today or My Work, a task lands on today; a calendar day wins over that.
  const defaultDate = pickedDate ?? (taskView === "today" || taskView === "my-work" ? todayIso : null);

  const pickProject = (id: string | null) => {
    haptics.light();
    setPickedProjectId(id);
    picker.hide();
    // Drop a typed #project token so the pick isn't overridden by it.
    const tok = parsed.tokens.find((t) => t.kind === "project");
    if (tok && matchedProject) {
      setRaw(`${raw.slice(0, tok.start)}${raw.slice(tok.end)}`.replace(/\s{2,}/g, " ").trimStart());
    }
    inputRef.current?.focus();
  };

  // Quiet autocomplete for a trailing #project or @label token.
  const autocomplete = useMemo(() => {
    const projMatch = raw.match(/(?:^|\s)#([a-zA-Z0-9_-]*)$/);
    if (projMatch) {
      const q = (projMatch[1] ?? "").toLowerCase();
      const items = projects
        .filter((p) => p.name.toLowerCase().includes(q))
        .slice(0, 4)
        .map((p) => ({ label: p.name, insert: `#${p.name.replace(/\s+/g, "-")}`, color: p.color }));
      return items.length > 0 ? { prefix: `#${projMatch[1] ?? ""}`, items } : null;
    }
    const lblMatch = raw.match(/(?:^|\s)@([a-zA-Z0-9_-]*)$/);
    if (lblMatch) {
      const q = (lblMatch[1] ?? "").toLowerCase();
      const items = labels
        .filter((l) => l.name.toLowerCase().includes(q))
        .slice(0, 4)
        .map((l) => ({ label: l.name, insert: `@${l.name}`, color: l.color }));
      return items.length > 0 ? { prefix: `@${lblMatch[1] ?? ""}`, items } : null;
    }
    return null;
  }, [raw, projects, labels]);

  const applyAutocomplete = (insert: string) => {
    if (!autocomplete) return;
    const idx = raw.lastIndexOf(autocomplete.prefix);
    if (idx === -1) return;
    haptics.select();
    setRaw(`${raw.slice(0, idx)}${insert} `);
    inputRef.current?.focus();
  };

  const close = () => setQuickCaptureOpen(false);

  const submit = async () => {
    const title = parsed.title.trim();
    if (!title) return;
    setError(null);
    try {
      await createTask.mutateAsync({
        title,
        description: notes.trim() || null,
        status: parsed.status,
        priority: parsed.priority ?? 3,
        projectId: effectiveProject?.id ?? null,
        scheduledDate: parsed.scheduledDate ?? defaultDate,
        deadline: parsed.deadline ?? null,
        estimatedMinutes: parsed.estimatedMinutes ?? null,
        labelNames: parsed.labelNames.length > 0 ? parsed.labelNames : undefined,
      });
      haptics.success();
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the task. Try again.");
    }
  };

  const footer = (
    <View style={[styles.footer, { borderTopColor: theme.borderHairline }]}>
      <View style={styles.footerLeft}>
        <Pressable
          ref={picker.anchor}
          accessibilityRole="button"
          accessibilityLabel={`Project, ${effectiveProject?.name ?? "Inbox"}`}
          onPress={() => {
            haptics.light();
            picker.show();
          }}
          style={({ pressed }) => [styles.pill, { backgroundColor: pressed ? theme.bgActive : theme.bgHover }]}
        >
          {effectiveProject ? (
            <ProjectDot color={effectiveProject.color} />
          ) : (
            <Icon name="Inbox" size={14} color={theme.palette.blue} />
          )}
          <Text numberOfLines={1} style={[styles.pillText, { color: theme.textPrimary }]}>
            {effectiveProject?.name ?? "Inbox"}
          </Text>
          <Icon name="ChevronDown" size={14} color={theme.textTertiary} />
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="button"
        disabled={!parsed.title.trim() || createTask.isPending}
        onPress={() => void submit()}
        style={({ pressed }) => [
          styles.save,
          {
            backgroundColor: theme.accentPrimary,
            opacity: !parsed.title.trim() || createTask.isPending ? 0.4 : pressed ? 0.85 : 1,
          },
        ]}
      >
        <Text style={[styles.saveText, { color: theme.accentContrast }]}>Add Task</Text>
      </Pressable>
    </View>
  );

  return (
    <BottomSheet open={quickCaptureOpen} onClose={close} label="Quick Capture" footer={footer}>
      <View style={styles.body}>
        <TextInput
          ref={inputRef}
          autoFocus
          value={raw}
          onChangeText={setRaw}
          onSubmitEditing={() => void submit()}
          blurOnSubmit={false}
          returnKeyType="done"
          placeholder="New task…  #project  @label  p1  tom"
          placeholderTextColor={theme.textTertiary}
          selectionColor={theme.focusRing}
          style={[styles.input, { color: theme.textPrimary }]}
        />

        {notes ? (
          <TextInput
            value={notes}
            onChangeText={setNotes}
            multiline
            textAlignVertical="top"
            placeholder="Notes"
            placeholderTextColor={theme.textTertiary}
            selectionColor={theme.focusRing}
            style={[styles.notes, { color: theme.textSecondary }]}
          />
        ) : null}

        {/* Date picked from the calendar (typed dates like "fri" take over). */}
        {pickedDate && !parsed.scheduledDate && pickedDate !== todayIso ? (
          <View style={styles.dateRow}>
            <Icon name="CalendarDays" size={14} color={theme.textTertiary} strokeWidth={1.5} />
            <Text style={[TYPE.meta, { color: theme.textSecondary }]}>
              {parseLocalDate(pickedDate).toLocaleDateString(undefined, {
                weekday: "short",
                month: "short",
                day: "numeric",
              })}
            </Text>
          </View>
        ) : null}

        {autocomplete ? (
          <View style={styles.chips}>
            {autocomplete.items.map((item) => (
              <Pressable
                key={item.insert}
                accessibilityRole="button"
                onPress={() => applyAutocomplete(item.insert)}
                style={({ pressed }) => [styles.suggest, { backgroundColor: pressed ? theme.bgActive : theme.bgHover }]}
              >
                <ProjectDot color={item.color} />
                <Text style={[styles.suggestText, { color: theme.textPrimary }]}>{item.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {/* Parsed inline chips: tap any chip to keep it as plain text. */}
        {parsed.tokens.length > 0 ? (
          <View style={styles.chips}>
            {parsed.tokens.map((tok) => (
              <Pressable
                key={tok.id}
                accessibilityRole="button"
                accessibilityLabel={`${tok.label}. Keep as plain text`}
                hitSlop={4}
                onPress={() => {
                  haptics.select();
                  setDismissedIds((prev) => new Set([...prev, tok.id]));
                }}
              >
                <Badge
                  tone={tok.kind === "waiting" ? "waiting" : tok.kind === "deadline" ? "urgent" : "accent"}
                  label={tok.kind === "project" && matchedProject ? `#${matchedProject.name}` : tok.label}
                />
              </Pressable>
            ))}
          </View>
        ) : null}

        {error ? (
          <Text accessibilityRole="alert" style={[TYPE.meta, { color: theme.p1Urgent }]}>
            {error}
          </Text>
        ) : null}
      </View>

      <Popover open={picker.open} onClose={picker.hide} anchor={picker.anchor} width={230}>
        {[{ id: null as string | null, name: "Inbox", color: null as string | null }, ...projects].map((p) => (
          <OptionRow
            key={p.id ?? "inbox"}
            label={p.name}
            selected={(effectiveProject?.id ?? null) === p.id}
            left={p.color ? <ProjectDot color={p.color} /> : <Icon name="Inbox" size={14} color={theme.palette.blue} />}
            onPress={() => pickProject(p.id)}
          />
        ))}
      </Popover>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12, gap: 10 },
  input: { fontSize: 15, lineHeight: 22, paddingVertical: 4 },
  notes: { fontSize: 14, lineHeight: 20, maxHeight: 120, padding: 0 },
  dateRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  chips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  suggest: {
    height: 28,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 9,
    borderRadius: 6,
  },
  suggestText: { fontSize: 12.5 },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  footerLeft: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12 },
  pill: {
    height: 36,
    maxWidth: 180,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 18,
  },
  pillText: { fontSize: 13.5, fontWeight: "500", flexShrink: 1 },
  save: { height: 36, paddingHorizontal: 16, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  saveText: { fontSize: 13.5, fontWeight: "600" },
});
