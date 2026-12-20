/**
 * Ports of web TaskRow, SubtaskItem and InlineAddTask, wrapped in the native
 * swipe actions (complete, tomorrow, trash) the Expo app adds on top.
 */
import React, { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import {
  addDays,
  formatFriendlyDate,
  isOverdue,
  isWithinNext48Hours,
  type Task,
} from "@orbit/shared";
import { haptics } from "../lib/haptics";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { TYPE, tint } from "../theme/tokens";
import { Icon } from "./icons/Icon";
import { SwipeableRow } from "./SwipeableRow";
import { Badge, Checkbox } from "./ui";

export interface TaskRowActions {
  toggleComplete: (task: Task) => void;
  reschedule: (task: Task, date: string | null) => void;
  trash: (task: Task) => void;
  restore: (task: Task) => void;
}

interface TaskRowProps {
  task: Task;
  subtasks: Task[];
  today: string;
  actions: TaskRowActions;
  /** The section already states this scheduled date, so the row hides it. */
  impliedDate?: string;
  /** Completed list styling: line-through, tertiary, no meta. */
  done?: boolean;
}

export function TaskRow({ task, subtasks, today, actions, impliedDate, done }: TaskRowProps) {
  const { theme } = useOrbitTheme();
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const completed = task.status === "completed";
  const trashed = Boolean(task.deletedAt);
  const tomorrow = addDays(today, 1);
  const openSubs = subtasks.filter((s) => !s.deletedAt);
  const urgentDeadline =
    !completed && task.deadline && (isOverdue(task.deadline, today) || isWithinNext48Hours(task.deadline, today));
  const overdue = !completed && isOverdue(task.scheduledDate, today);
  const showDate = !done && task.scheduledDate && task.scheduledDate !== impliedDate;

  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={task.title}
      onPress={() => router.push(`/task/${task.id}`)}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? theme.bgActive : theme.bgSurface, opacity: completed && !done ? 0.5 : 1 },
      ]}
    >
      <View style={styles.checkSlot}>
        <Checkbox
          checked={completed}
          priority={task.priority}
          label={completed ? "Reopen task" : "Complete task"}
          onPress={() => {
            haptics.light();
            if (trashed) actions.restore(task);
            else actions.toggleComplete(task);
          }}
        />
      </View>
      <View style={styles.body}>
        <Text
          numberOfLines={2}
          style={[
            TYPE.taskTitle,
            { color: done ? theme.textTertiary : theme.textPrimary },
            (completed || done) && styles.strike,
          ]}
        >
          {task.title}
        </Text>
        {!done && (task.status === "waiting" || task.externalUrl || openSubs.length > 0) ? (
          <View style={styles.chips}>
            {task.status === "waiting" ? <Badge label="Waiting" tone="waiting" /> : null}
            {task.externalUrl ? (
              <View style={[styles.linkChip, { backgroundColor: theme.bgHover }]}>
                <Icon name="ExternalLink" size={11} color={theme.textSecondary} />
                <Text style={[styles.linkChipText, { color: theme.textSecondary }]}>
                  {/linear\.app/.test(task.externalUrl) ? "Linear" : "Link"}
                </Text>
              </View>
            ) : null}
            {openSubs.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${openSubs.length} subtasks`}
                hitSlop={8}
                onPress={() => setExpanded((v) => !v)}
                style={styles.subToggle}
              >
                <Icon name="GitBranch" size={12} color={theme.textTertiary} />
                <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>
                  {openSubs.filter((s) => s.status === "completed").length}/{openSubs.length}
                </Text>
                <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={12} color={theme.textTertiary} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
      {!done ? (
        <View style={styles.meta}>
          {urgentDeadline ? (
            <Badge
              tone="urgent"
              radius={5}
              label={formatFriendlyDate(task.deadline, today)}
              left={<Icon name="Flag" size={11} color={theme.p1Urgent} />}
            />
          ) : null}
          {showDate ? (
            <View style={styles.date}>
              <Icon name="Calendar" size={12} color={overdue ? theme.p1Urgent : theme.textTertiary} />
              <Text style={[TYPE.meta, { color: overdue ? theme.p1Urgent : theme.textTertiary }]}>
                {formatFriendlyDate(task.scheduledDate, today)}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );

  return (
    <View>
      <SwipeableRow
        borderRadius={9}
        leftAction={
          trashed
            ? {
                label: "Restore",
                icon: "refresh",
                color: theme.statusSuccess,
                onTrigger: () => actions.restore(task),
              }
            : {
                label: completed ? "Reopen" : "Complete",
                icon: completed ? "arrow-undo" : "checkmark-circle",
                color: completed ? theme.palette.orange : theme.statusSuccess,
                onTrigger: () => actions.toggleComplete(task),
              }
        }
        rightAction={
          trashed
            ? undefined
            : completed || task.scheduledDate === tomorrow
              ? {
                  label: "Trash",
                  icon: "trash-outline",
                  color: theme.p1Urgent,
                  onTrigger: () => actions.trash(task),
                }
              : {
                  label: "Tomorrow",
                  icon: "calendar-outline",
                  color: theme.focusRing,
                  onTrigger: () => actions.reschedule(task, tomorrow),
                }
        }
      >
        {row}
      </SwipeableRow>
      {expanded && openSubs.length > 0 ? (
        <View style={[styles.subs, { borderLeftColor: theme.borderHairline }]}>
          {openSubs.map((s) => (
            <SubtaskItem key={s.id} task={s} onToggle={() => actions.toggleComplete(s)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Compact subtask line: 16px checkbox + 13px secondary title. */
export function SubtaskItem({ task, onToggle }: { task: Task; onToggle: () => void }) {
  const { theme } = useOrbitTheme();
  const router = useRouter();
  const completed = task.status === "completed";
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/task/${task.id}`)}
      style={({ pressed }) => [styles.subRow, pressed && { backgroundColor: theme.bgActive }]}
    >
      <Checkbox
        size={16}
        checked={completed}
        priority={task.priority}
        onPress={() => {
          haptics.light();
          onToggle();
        }}
      />
      <Text
        numberOfLines={1}
        style={[
          styles.subText,
          { color: completed ? theme.textTertiary : theme.textSecondary },
          completed && styles.strike,
        ]}
      >
        {task.title}
      </Text>
    </Pressable>
  );
}

/** `+ Add task` at the foot of a list; turns into an inline title field. */
export function InlineAddTask({ onCreate }: { onCreate: (title: string) => void }) {
  const { theme } = useOrbitTheme();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);

  const submit = () => {
    const trimmed = title.trim();
    if (!trimmed) {
      setEditing(false);
      return;
    }
    onCreate(trimmed);
    setTitle("");
    // Stay in the field so several tasks can be added in a row, like web.
    requestAnimationFrame(() => input.current?.focus());
  };

  if (!editing) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add task"
        onPress={() => setEditing(true)}
        style={({ pressed }) => [styles.addRow, pressed && { backgroundColor: theme.bgActive }]}
      >
        <View style={styles.addIcon}>
          <Icon name="Plus" size={16} color={theme.textTertiary} />
        </View>
        <Text style={[styles.addText, { color: theme.textTertiary }]}>Add task</Text>
      </Pressable>
    );
  }

  return (
    <View style={styles.addRow}>
      <View style={styles.addIcon}>
        <Checkbox checked={false} dashed />
      </View>
      <TextInput
        ref={input}
        autoFocus
        value={title}
        onChangeText={setTitle}
        onSubmitEditing={submit}
        onBlur={() => {
          if (!title.trim()) setEditing(false);
        }}
        blurOnSubmit={false}
        returnKeyType="done"
        placeholder="Task title… (Return to add)"
        placeholderTextColor={theme.textTertiary}
        selectionColor={theme.focusRing}
        style={[styles.addInput, { color: theme.textPrimary }]}
      />
    </View>
  );
}

/** Soft tint used by category chips and count pills (16% of the colour). */
export function softTint(color: string): string {
  return tint(color, 0.16);
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 9,
  },
  checkSlot: { height: 36, justifyContent: "center" },
  body: { flex: 1, minWidth: 0, minHeight: 36, justifyContent: "center", gap: 4 },
  strike: { textDecorationLine: "line-through" },
  chips: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  linkChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  linkChipText: { fontSize: 11, lineHeight: 14, fontWeight: "500" },
  subToggle: { flexDirection: "row", alignItems: "center", gap: 3 },
  meta: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 36 },
  date: { flexDirection: "row", alignItems: "center", gap: 4 },
  tabular: { fontVariant: ["tabular-nums"] },
  subs: { marginLeft: 18, paddingLeft: 14, borderLeftWidth: 1, marginBottom: 4 },
  subRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 32,
    paddingHorizontal: 6,
    borderRadius: 7,
  },
  subText: { flex: 1, fontSize: 13, lineHeight: 18 },
  addRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: 9,
  },
  addIcon: { width: 22, alignItems: "center" },
  addText: { fontSize: 15, lineHeight: 20 },
  addInput: { flex: 1, fontSize: 15, lineHeight: 20, paddingVertical: 10 },
});
