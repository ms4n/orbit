/**
 * The bordered notes card (toolbar + body) and the page tabs dropdown pill
 * shared by the report sheet and the task sheet. Ports of web NotesEditor's
 * card + NotesToolbar and PageTabs' dropdown, on top of the native markdown
 * renderer and a plain-text markdown source field.
 */
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { haptics } from "../lib/haptics";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { Icon, type IconName } from "./icons/Icon";
import { MarkdownView } from "./MarkdownView";
import { Button, Divider, OptionRow, Popover, usePopover } from "./ui";

interface NotesEditorProps {
  /** Changes when the tab changes, so drafts never leak between tabs. */
  docKey: string;
  value: string;
  editable: boolean;
  placeholder?: string;
  onSave: (next: string) => Promise<void> | void;
  /** Picks and uploads a file, resolving to the markdown to insert (or null). */
  onUpload?: () => Promise<string | null>;
  /** AI tidy of the current draft, resolving to the rewritten markdown. */
  onTidy?: (draft: string) => Promise<string | null>;
  startEditing?: boolean;
}

const TABLE_SNIPPET = "| Column | Column |\n| --- | --- |\n|  |  |";

export function NotesEditor({
  docKey,
  value,
  editable,
  placeholder = "Write notes…",
  onSave,
  onUpload,
  onTidy,
  startEditing,
}: NotesEditorProps) {
  const { theme } = useOrbitTheme();
  const [editing, setEditing] = useState(Boolean(startEditing));
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState<"save" | "upload" | "tidy" | null>(null);

  useEffect(() => {
    setEditing(Boolean(startEditing));
    setDraft(value);
    // Reset only when the document itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  const begin = (insert?: string) => {
    if (!editable) return;
    const base = editing ? draft : value;
    setDraft(insert ? (base.trim() ? `${base.replace(/\s+$/, "")}\n\n${insert}` : insert) : base);
    setEditing(true);
  };

  const save = async () => {
    if (draft === value) {
      setEditing(false);
      return;
    }
    setBusy("save");
    try {
      await onSave(draft);
      setEditing(false);
      haptics.light();
    } finally {
      setBusy(null);
    }
  };

  const upload = async () => {
    if (!onUpload || busy) return;
    setBusy("upload");
    try {
      const md = await onUpload();
      if (!md) return;
      if (editing) {
        setDraft((prev) => (prev.trim() ? `${prev.replace(/\s+$/, "")}\n\n${md}` : md));
      } else {
        await onSave(value.trim() ? `${value.replace(/\s+$/, "")}\n\n${md}` : md);
      }
    } finally {
      setBusy(null);
    }
  };

  const tidy = async () => {
    if (!onTidy || busy || !draft.trim()) return;
    setBusy("tidy");
    try {
      const next = await onTidy(draft);
      if (next) {
        setDraft(next);
        haptics.success();
      }
    } finally {
      setBusy(null);
    }
  };

  const tools: { icon: IconName; label: string; run: () => void }[] = [
    { icon: "Heading", label: "Heading", run: () => begin("## ") },
    { icon: "ListChecks", label: "Checklist", run: () => begin("- [ ] ") },
    { icon: "Table", label: "Table", run: () => begin(TABLE_SNIPPET) },
    { icon: "Highlighter", label: "Highlight", run: () => begin("==highlight==") },
  ];

  return (
    <View style={[styles.card, { borderColor: theme.borderHairline, backgroundColor: theme.bgSurface }]}>
      {editable ? (
        <View style={[styles.toolbar, { borderBottomColor: theme.borderHairline }]}>
          {tools.map((t) => (
            <ToolButton key={t.label} icon={t.icon} label={t.label} onPress={t.run} />
          ))}
          {onUpload ? (
            <ToolButton icon="Paperclip" label="Attach image" busy={busy === "upload"} onPress={() => void upload()} />
          ) : null}
          <View style={styles.flex1} />
          {editing && onTidy ? (
            <ToolButton icon="Sparkles" label="Tidy with AI" busy={busy === "tidy"} onPress={() => void tidy()} />
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Markdown source"
            accessibilityState={{ selected: editing }}
            hitSlop={6}
            onPress={() => (editing ? void save() : begin())}
            style={[styles.md, editing && { backgroundColor: theme.bgActive }]}
          >
            <Text style={[styles.mdText, { color: editing ? theme.textPrimary : theme.textTertiary }]}>MD</Text>
          </Pressable>
        </View>
      ) : null}

      {editing ? (
        <View style={styles.body}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            multiline
            autoFocus
            placeholder={placeholder}
            placeholderTextColor={theme.textTertiary}
            selectionColor={theme.focusRing}
            textAlignVertical="top"
            style={[styles.source, { color: theme.textPrimary }]}
          />
          <View style={styles.actions}>
            <Button
              label="Cancel"
              variant="ghost"
              onPress={() => {
                setDraft(value);
                setEditing(false);
              }}
            />
            <Button label="Done" variant="primary" loading={busy === "save"} onPress={() => void save()} />
          </View>
        </View>
      ) : (
        <Pressable
          accessibilityRole={editable ? "button" : undefined}
          accessibilityLabel={editable ? "Edit notes" : undefined}
          disabled={!editable}
          onPress={() => begin()}
          style={styles.body}
        >
          <MarkdownView markdown={value} emptyPlaceholder={editable ? placeholder : "Nothing here yet."} />
        </Pressable>
      )}
    </View>
  );
}

function ToolButton({
  icon,
  label,
  onPress,
  busy,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  busy?: boolean;
}) {
  const { theme } = useOrbitTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [styles.tool, pressed && { backgroundColor: theme.bgActive }]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={theme.textSecondary} />
      ) : (
        <Icon name={icon} size={16} color={theme.textSecondary} />
      )}
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Page tabs dropdown                                                   */
/* ------------------------------------------------------------------ */

export interface PageTab {
  id: string;
  title: string;
  pinned?: boolean;
}

interface PageTabsProps {
  tabs: PageTab[];
  activeId: string;
  onSelect: (id: string) => void;
  editable: boolean;
  onAdd?: (title: string) => void;
  suggestions?: string[];
  /** Shown for the active tab when it is a real page (not the main body). */
  onDelete?: () => void;
  onTogglePin?: () => void;
  pinLabel?: string;
}

/** `Overview 2 (chevron)`: one pill that opens the list of tabs. */
export function PageTabs({
  tabs,
  activeId,
  onSelect,
  editable,
  onAdd,
  suggestions = [],
  onDelete,
  onTogglePin,
  pinLabel,
}: PageTabsProps) {
  const { theme } = useOrbitTheme();
  const pop = usePopover();
  const [title, setTitle] = useState("");
  const active = tabs.find((t) => t.id === activeId) ?? tabs[0];
  const unused = suggestions.filter((s) => !tabs.some((t) => t.title.toLowerCase() === s.toLowerCase()));

  const add = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed || !onAdd) return;
    setTitle("");
    pop.hide();
    onAdd(trimmed);
  };

  return (
    <>
      <Pressable
        ref={pop.anchor}
        accessibilityRole="button"
        accessibilityLabel={`Tab, ${active?.title ?? ""}`}
        onPress={() => {
          haptics.light();
          pop.show();
        }}
        style={({ pressed }) => [
          styles.tabPill,
          {
            backgroundColor: pressed ? theme.bgActive : theme.bgSurface,
            borderColor: theme.borderHairline,
          },
        ]}
      >
        {active?.pinned && tabs.length > 1 ? <Icon name="Pin" size={12} color={theme.textTertiary} /> : null}
        <Text numberOfLines={1} style={[styles.tabPillText, { color: theme.textPrimary }]}>
          {active?.title ?? "Notes"}
        </Text>
        {tabs.length > 1 ? (
          <Text style={[styles.tabPillCount, { color: theme.textTertiary }]}>{tabs.length}</Text>
        ) : null}
        <Icon name="ChevronDown" size={14} color={theme.textTertiary} />
      </Pressable>

      <Popover open={pop.open} onClose={pop.hide} anchor={pop.anchor} width={260}>
        {tabs.map((t) => (
          <OptionRow
            key={t.id}
            label={t.title}
            selected={t.id === activeId}
            right={t.pinned && tabs.length > 1 ? <Icon name="Pin" size={12} color={theme.textTertiary} /> : undefined}
            onPress={() => {
              pop.hide();
              onSelect(t.id);
            }}
          />
        ))}
        {editable && onAdd ? (
          <>
            <Divider inset={6} />
            <View style={styles.newTab}>
              <Icon name="Plus" size={14} color={theme.textTertiary} />
              <TextInput
                value={title}
                onChangeText={setTitle}
                onSubmitEditing={() => add(title)}
                placeholder="New tab"
                placeholderTextColor={theme.textTertiary}
                returnKeyType="done"
                style={[styles.newTabInput, { color: theme.textPrimary }]}
              />
            </View>
            {unused.length > 0 ? (
              <View style={styles.suggestions}>
                {unused.map((s) => (
                  <Pressable
                    key={s}
                    accessibilityRole="button"
                    onPress={() => add(s)}
                    style={[styles.suggestion, { backgroundColor: theme.bgHover }]}
                  >
                    <Text style={[styles.suggestionText, { color: theme.textSecondary }]}>{s}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
        {editable && (onTogglePin || onDelete) ? (
          <>
            <Divider inset={6} />
            {onTogglePin && pinLabel ? (
              <OptionRow
                label={pinLabel}
                left={<Icon name="Pin" size={14} color={theme.textSecondary} />}
                onPress={() => {
                  pop.hide();
                  onTogglePin();
                }}
              />
            ) : null}
            {onDelete ? (
              <OptionRow
                danger
                label="Delete tab"
                left={<Icon name="Trash2" size={14} color={theme.p1Urgent} />}
                onPress={() => {
                  pop.hide();
                  onDelete();
                }}
              />
            ) : null}
          </>
        ) : null}
      </Popover>
    </>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  card: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    height: 40,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
  },
  tool: { width: 32, height: 32, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  md: { height: 28, paddingHorizontal: 8, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  mdText: { fontSize: 11.5, fontWeight: "600", letterSpacing: 0.3 },
  body: { paddingHorizontal: 14, paddingVertical: 12, minHeight: 96 },
  source: { fontSize: 15, lineHeight: 22, minHeight: 140, padding: 0 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 10 },
  tabPill: {
    height: 36,
    maxWidth: 190,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 12,
    paddingRight: 10,
    borderRadius: 18,
    borderWidth: 1,
  },
  tabPillText: { fontSize: 13.5, fontWeight: "500", flexShrink: 1 },
  tabPillCount: { fontSize: 12.5, fontVariant: ["tabular-nums"] },
  newTab: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 42, paddingHorizontal: 12 },
  newTabInput: { flex: 1, fontSize: 14.5, paddingVertical: 8 },
  suggestions: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingHorizontal: 12, paddingBottom: 8 },
  suggestion: { height: 26, paddingHorizontal: 9, borderRadius: 13, justifyContent: "center" },
  suggestionText: { fontSize: 12, fontWeight: "500" },
});
