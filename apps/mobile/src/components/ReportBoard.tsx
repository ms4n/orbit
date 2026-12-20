/**
 * Report board pieces shared by the Board tab and the project workspace.
 * Ports of web ReportBoardView (columns + ReportCard), ReportSignals,
 * BoardFilter (sheet + ActiveFilterRow) and TeamSwitcher.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  REPORT_STATUS_LABELS,
  isReportStale,
  reportProjectIds,
  type Report,
  type ReportProject,
  type ReportStatus,
  type ReportTeam,
  type ReportType,
  type ReportUser,
} from "@orbit/shared";
import { haptics } from "../lib/haptics";
import {
  STATUS_ORDER,
  TYPE_META,
  attachmentCount,
  capitalize,
  checklistCount,
  daysSince,
  userName,
} from "../lib/reportMeta";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { TYPE, tint } from "../theme/tokens";
import { Icon } from "./icons/Icon";
import {
  Badge,
  BottomSheet,
  Button,
  Chip,
  Divider,
  GroupHeading,
  IconButton,
  MenuRow,
  OrbitSwitch,
  ProjectDot,
  TeamDot,
  VisibilityIcon,
  ago,
  initialsOf,
} from "./ui";

/* ------------------------------------------------------------------ */
/* Filter state                                                         */
/* ------------------------------------------------------------------ */

export interface BoardFilterState {
  type: ReportType | "all";
  /** Project ids; "none" stands for items without a project. */
  projects: string[];
  /** "me" or a teammate's email. */
  owner: string | null;
  needsInfo: boolean;
  grouped: boolean;
}

const EMPTY_FILTER: BoardFilterState = {
  type: "all",
  projects: [],
  owner: null,
  needsInfo: false,
  grouped: false,
};

/** Board filters persist per scope (`team:<slug>`, `project:<id>`, `all`), like web. */
export function useBoardFilter(scope: string) {
  const [filter, setFilterState] = useState<BoardFilterState>(EMPTY_FILTER);
  const key = `orbit.mobile.board_filter.${scope}`;

  useEffect(() => {
    let live = true;
    setFilterState(EMPTY_FILTER);
    AsyncStorage.getItem(key)
      .then((raw) => {
        if (live && raw) setFilterState({ ...EMPTY_FILTER, ...(JSON.parse(raw) as BoardFilterState) });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [key]);

  const setFilter = (next: BoardFilterState) => {
    setFilterState(next);
    AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => {});
  };

  const activeCount =
    (filter.type !== "all" ? 1 : 0) +
    filter.projects.length +
    (filter.owner ? 1 : 0) +
    (filter.needsInfo ? 1 : 0);

  return { filter, setFilter, activeCount, reset: () => setFilter({ ...EMPTY_FILTER, grouped: filter.grouped }) };
}

export function applyBoardFilter(reports: Report[], f: BoardFilterState, myEmail: string): Report[] {
  const me = myEmail.toLowerCase();
  return reports.filter((r) => {
    if (f.type !== "all" && r.type !== f.type) return false;
    if (f.needsInfo && !r.needsInfo) return false;
    if (f.owner) {
      const target = f.owner === "me" ? me : f.owner.toLowerCase();
      if (!target || !r.owners.some((o) => o.toLowerCase() === target)) return false;
    }
    if (f.projects.length > 0) {
      const ids = reportProjectIds(r);
      const hit = f.projects.some((p) => (p === "none" ? ids.length === 0 : ids.includes(p)));
      if (!hit) return false;
    }
    return true;
  });
}

/* ------------------------------------------------------------------ */
/* Card                                                                 */
/* ------------------------------------------------------------------ */

export function OwnerStack({ owners, users, size = 18 }: { owners: string[]; users: ReportUser[]; size?: number }) {
  const { theme } = useOrbitTheme();
  if (owners.length === 0) return null;
  const shown = owners.slice(0, 3);
  return (
    <View style={styles.ownerStack}>
      {shown.map((email, i) => (
        <View
          key={email}
          style={[
            styles.ownerBubble,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              marginLeft: i === 0 ? 0 : -6,
              backgroundColor: theme.mode === "dark" ? "#3A3A3A" : "#E9E9EC",
              borderColor: theme.bgSurface,
            },
          ]}
        >
          <Text style={{ fontSize: size * 0.5, fontWeight: "600", color: theme.accentPrimary }}>
            {initialsOf(userName(email, users), email).slice(0, 1)}
          </Text>
        </View>
      ))}
      {owners.length > 3 ? (
        <Text style={[TYPE.meta, { color: theme.textTertiary, marginLeft: 3 }]}>+{owners.length - 3}</Text>
      ) : null}
    </View>
  );
}

/** Needs info pill, target chip and the quiet stale cue (web `ReportSignals`). */
export function ReportSignals({ report }: { report: Report }) {
  const { theme } = useOrbitTheme();
  const stale = isReportStale(report);
  if (!report.needsInfo && !report.target && !stale) return null;
  return (
    <View style={styles.signals}>
      {report.needsInfo ? (
        <View style={[styles.signalPill, { backgroundColor: tint(theme.p2High, 0.14) }]}>
          <Icon name="HelpCircle" size={11} color={theme.p2High} />
          <Text style={[styles.signalText, { color: theme.p2High }]}>Needs info</Text>
        </View>
      ) : null}
      {report.target ? (
        <View style={[styles.signalPill, { backgroundColor: theme.bgHover }]}>
          <Icon name="CalendarDays" size={11} color={theme.textSecondary} />
          <Text style={[styles.signalText, { color: theme.textSecondary }]}>{report.target}</Text>
        </View>
      ) : null}
      {stale ? (
        <View style={styles.staleCue}>
          <Icon name="Hourglass" size={11} color={theme.textTertiary} />
          <Text style={[styles.signalText, { color: theme.textTertiary }]}>{daysSince(report.updatedAt)}d</Text>
        </View>
      ) : null}
    </View>
  );
}

interface BoardContext {
  projects: ReportProject[];
  teams: ReportTeam[];
  users: ReportUser[];
  /** Show the type icon (board mixes several item types). */
  showType: boolean;
  /** Show the owning team (All teams view). */
  showTeam: boolean;
}

function ReportCard({
  report,
  ctx,
  onLongPress,
}: {
  report: Report;
  ctx: BoardContext;
  onLongPress?: () => void;
}) {
  const { theme } = useOrbitTheme();
  const router = useRouter();
  const meta = TYPE_META[report.type];
  const pids = reportProjectIds(report);
  const project = pids.length > 0 ? ctx.projects.find((p) => p.id === pids[0]) : undefined;
  const teamId = report.teamIds?.[0] ?? project?.teamId ?? null;
  const team = ctx.showTeam && teamId ? ctx.teams.find((t) => t.id === teamId) : undefined;
  const checklist = checklistCount(report.body);
  const attachments = attachmentCount(report.body);
  const loud = report.priority === "urgent" || report.priority === "high";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`#${report.number} ${report.title}`}
      onPress={() => router.push(`/report/${report.id}`)}
      onLongPress={onLongPress}
      delayLongPress={320}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: theme.bgSurface,
          borderColor: theme.borderHairline,
          opacity: pressed ? 0.86 : 1,
        },
      ]}
    >
      <View style={styles.cardTop}>
        <Text numberOfLines={3} style={[TYPE.taskTitle, styles.flex1, { color: theme.textPrimary }]}>
          {report.title}
        </Text>
        {loud && report.priority ? (
          <Badge label={capitalize(report.priority)} tone={report.priority === "urgent" ? "urgent" : "high"} />
        ) : null}
      </View>

      <ReportSignals report={report} />

      <View style={styles.cardMeta}>
        {ctx.showType ? <Icon name={meta.icon} size={14} color={theme.palette[meta.color]} /> : null}
        <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>#{report.number}</Text>
        {team ? (
          <View style={styles.inline}>
            <TeamDot color={team.color} size={6} />
            <Text numberOfLines={1} style={[TYPE.meta, styles.metaName, { color: theme.textTertiary }]}>
              {team.name}
            </Text>
          </View>
        ) : null}
        {project ? (
          <View style={styles.inline}>
            <ProjectDot color={project.color} size={6} />
            <Text numberOfLines={1} style={[TYPE.meta, styles.metaName, { color: theme.textTertiary }]}>
              {project.name}
              {pids.length > 1 ? ` +${pids.length - 1}` : ""}
            </Text>
          </View>
        ) : null}
        {report.hiddenFromPublic && project?.isPublic ? (
          <Icon name="GlobeOff" size={12} color={theme.p1Urgent} />
        ) : null}
        {checklist.total > 0 ? (
          <View style={styles.inlineTight}>
            <Icon name="ListChecks" size={12} color={theme.textTertiary} />
            <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>
              {checklist.done}/{checklist.total}
            </Text>
          </View>
        ) : null}
        {attachments > 0 ? (
          <View style={styles.inlineTight}>
            <Icon name="Paperclip" size={12} color={theme.textTertiary} />
            <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>{attachments}</Text>
          </View>
        ) : null}
        <View style={styles.flex1} />
        <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>{ago(report.createdAt)}</Text>
        <OwnerStack owners={report.owners} users={ctx.users} />
      </View>
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Kanban                                                               */
/* ------------------------------------------------------------------ */

interface KanbanBoardProps extends BoardContext {
  reports: Report[];
  /** Filters are on: changes the empty copy of the New column. */
  filtered: boolean;
  grouped: boolean;
  /** Single-type boards say "New bug reports land here." */
  singleType: ReportType | null;
  refreshing: boolean;
  onRefresh: () => void;
  canMove: (report: Report) => boolean;
  onMove: (report: Report, status: ReportStatus) => void;
  /** Sits above the columns and scrolls with them (active filter row). */
  top?: React.ReactNode;
}

const DONE_PAGE = 60;

/**
 * `.o2-kanban` on phones: New / In progress / Done columns in a horizontal
 * snap scroller, each 84% of the viewport so the next column peeks in.
 */
export function KanbanBoard({
  reports,
  filtered,
  grouped,
  singleType,
  refreshing,
  onRefresh,
  canMove,
  onMove,
  top,
  ...ctx
}: KanbanBoardProps) {
  const { theme } = useOrbitTheme();
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const colW = Math.min(380, Math.round(winW * 0.84));
  const lastCol = useRef(0);
  const [doneLimit, setDoneLimit] = useState(DONE_PAGE);

  const columns = useMemo(() => {
    const by: Record<ReportStatus, Report[]> = { new: [], in_progress: [], done: [] };
    for (const r of reports) {
      const bucket = by[r.status] ?? by.new;
      bucket.push(r);
    }
    by.new.sort((a, b) => ((a.sortOrder ?? "") < (b.sortOrder ?? "") ? -1 : (a.sortOrder ?? "") > (b.sortOrder ?? "") ? 1 : 0));
    by.in_progress.sort((a, b) => ((a.sortOrder ?? "") < (b.sortOrder ?? "") ? -1 : (a.sortOrder ?? "") > (b.sortOrder ?? "") ? 1 : 0));
    by.done.sort((a, b) => Date.parse(b.statusChangedAt ?? b.updatedAt ?? "") - Date.parse(a.statusChangedAt ?? a.updatedAt ?? ""));
    return by;
  }, [reports]);

  const onSnap = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const idx = Math.round(e.nativeEvent.contentOffset.x / (colW + 12));
    if (idx !== lastCol.current) {
      lastCol.current = idx;
      haptics.select();
    }
  };

  const promptMove = (report: Report) => {
    if (!canMove(report)) return;
    haptics.medium();
    Alert.alert(`#${report.number} ${report.title}`, "Move to", [
      ...STATUS_ORDER.filter((s) => s !== report.status).map((s) => ({
        text: REPORT_STATUS_LABELS[s],
        onPress: () => onMove(report, s),
      })),
      { text: "Cancel", style: "cancel" as const },
    ]);
  };

  const emptyNew = filtered
    ? "Nothing new here."
    : singleType
      ? `New ${TYPE_META[singleType].noun} land here.`
      : "New items land here.";

  return (
    <ScrollView
      style={styles.flex1}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: insets.bottom + 110 }}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.textSecondary} />
      }
    >
      {top}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={colW + 12}
        snapToAlignment="start"
        onMomentumScrollEnd={onSnap}
        contentContainerStyle={styles.kanban}
      >
        {STATUS_ORDER.map((status) => {
          const all = columns[status];
          const list = status === "done" ? all.slice(0, doneLimit) : all;
          let lastProject: string | null | undefined;
          const sorted = grouped
            ? [...list].sort((a, b) => projectLabel(a, ctx.projects).localeCompare(projectLabel(b, ctx.projects)))
            : list;
          return (
            <View
              key={status}
              accessibilityLabel={`${REPORT_STATUS_LABELS[status]}, ${all.length}`}
              style={[styles.column, { width: colW, backgroundColor: theme.bgCanvas }]}
            >
              <View style={styles.columnHead}>
                <Text style={[TYPE.sectionHeader, { color: theme.textSecondary }]}>
                  {REPORT_STATUS_LABELS[status]}
                </Text>
                <Text style={[TYPE.meta, styles.tabular, { color: theme.textTertiary }]}>{all.length}</Text>
              </View>
              {sorted.length === 0 ? (
                <Text style={[TYPE.meta, styles.columnEmpty, { color: theme.textTertiary }]}>
                  {status === "new" ? emptyNew : "Hold a card to move it here."}
                </Text>
              ) : (
                <View style={styles.cards}>
                  {sorted.map((r) => {
                    const pid = reportProjectIds(r)[0] ?? null;
                    const heading = grouped && pid !== lastProject;
                    lastProject = pid;
                    const proj = pid ? ctx.projects.find((p) => p.id === pid) : undefined;
                    return (
                      <React.Fragment key={r.id}>
                        {heading ? (
                          <View style={styles.groupHead}>
                            {proj ? <ProjectDot color={proj.color} size={6} /> : null}
                            <Text style={[TYPE.meta, { color: theme.textTertiary, fontWeight: "500" }]}>
                              {proj?.name ?? "No project"}
                            </Text>
                          </View>
                        ) : null}
                        <ReportCard report={r} ctx={ctx} onLongPress={() => promptMove(r)} />
                      </React.Fragment>
                    );
                  })}
                  {status === "done" && all.length > doneLimit ? (
                    <Button
                      label={`Show ${Math.min(DONE_PAGE, all.length - doneLimit)} more`}
                      variant="ghost"
                      onPress={() => setDoneLimit((n) => n + DONE_PAGE)}
                    />
                  ) : null}
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
    </ScrollView>
  );
}

function projectLabel(r: Report, projects: ReportProject[]): string {
  const pid = reportProjectIds(r)[0];
  if (!pid) return "￿";
  return projects.find((p) => p.id === pid)?.name ?? "￿";
}

/* ------------------------------------------------------------------ */
/* Filter sheet + active filter row                                     */
/* ------------------------------------------------------------------ */

interface BoardFilterProps {
  filter: BoardFilterState;
  setFilter: (next: BoardFilterState) => void;
  reset: () => void;
  /** Scoped, unfiltered reports: used for option counts. */
  reports: Report[];
  projects: ReportProject[];
  users: ReportUser[];
  types: ReportType[];
  myEmail: string;
  myName?: string;
  /** Project workspaces are locked to one project. */
  hideProjects?: boolean;
}

export function BoardFilterSheet({
  open,
  onClose,
  filter,
  setFilter,
  reset,
  reports,
  projects,
  users,
  types,
  myEmail,
  myName,
  hideProjects,
}: BoardFilterProps & { open: boolean; onClose: () => void }) {
  const { theme } = useOrbitTheme();
  const open_ = (r: Report) => r.status !== "done";

  const projectCounts = useMemo(() => {
    const map = new Map<string, number>();
    let none = 0;
    for (const r of reports) {
      if (!open_(r)) continue;
      const ids = reportProjectIds(r);
      if (ids.length === 0) none++;
      for (const id of ids) map.set(id, (map.get(id) ?? 0) + 1);
    }
    return { map, none };
  }, [reports]);

  const owners = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of reports) {
      if (!open_(r)) continue;
      for (const o of r.owners) map.set(o.toLowerCase(), (map.get(o.toLowerCase()) ?? 0) + 1);
    }
    return map;
  }, [reports]);

  const me = myEmail.toLowerCase();
  const usedProjects = projects.filter((p) => projectCounts.map.has(p.id) || filter.projects.includes(p.id));
  const needsInfoCount = reports.filter((r) => r.needsInfo && open_(r)).length;
  const toggleProject = (id: string) =>
    setFilter({
      ...filter,
      projects: filter.projects.includes(id) ? filter.projects.filter((p) => p !== id) : [...filter.projects, id],
    });

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      label="Filter"
      footer={
        <View style={styles.filterFooter}>
          <Button label="Reset" variant="ghost" onPress={reset} />
          <Button label="Done" variant="primary" onPress={onClose} style={styles.filterDone} />
        </View>
      }
    >
      <View style={styles.sheetBody}>
        {types.length > 1 ? (
          <>
            <GroupHeading>Type</GroupHeading>
            <View style={styles.chipWrap}>
              <Chip label="All" on={filter.type === "all"} onPress={() => setFilter({ ...filter, type: "all" })} />
              {types.map((t) => (
                <Chip
                  key={t}
                  label={TYPE_META[t].shortMany}
                  on={filter.type === t}
                  onPress={() => setFilter({ ...filter, type: filter.type === t ? "all" : t })}
                  left={<Icon name={TYPE_META[t].icon} size={13} color={theme.palette[TYPE_META[t].color]} />}
                />
              ))}
            </View>
          </>
        ) : null}

        {!hideProjects && (usedProjects.length > 0 || projectCounts.none > 0) ? (
          <>
            <GroupHeading>Project</GroupHeading>
            {usedProjects.map((p) => (
              <MenuRow
                key={p.id}
                label={p.name}
                left={<ProjectDot color={p.color} />}
                count={projectCounts.map.get(p.id) ?? 0}
                checked={filter.projects.includes(p.id)}
                onPress={() => toggleProject(p.id)}
              />
            ))}
            {projectCounts.none > 0 ? (
              <MenuRow
                label="No project"
                left={<TeamDot color={null} />}
                count={projectCounts.none}
                checked={filter.projects.includes("none")}
                onPress={() => toggleProject("none")}
              />
            ) : null}
          </>
        ) : null}

        <GroupHeading>Owner</GroupHeading>
        <MenuRow
          label="Assigned to me"
          left={<InitialsCircle text={initialsOf(myName, myEmail).slice(0, 1)} />}
          count={owners.get(me) ?? 0}
          checked={filter.owner === "me"}
          onPress={() => setFilter({ ...filter, owner: filter.owner === "me" ? null : "me" })}
        />
        {[...owners.keys()]
          .filter((email) => email !== me)
          .sort()
          .map((email) => (
            <MenuRow
              key={email}
              label={userName(email, users)}
              left={<InitialsCircle text={initialsOf(userName(email, users), email).slice(0, 1)} />}
              count={owners.get(email)}
              checked={filter.owner === email}
              onPress={() => setFilter({ ...filter, owner: filter.owner === email ? null : email })}
            />
          ))}

        <Divider inset={12} />
        <MenuRow
          label="Needs info"
          left={<Icon name="HelpCircle" size={16} color={theme.textSecondary} />}
          count={needsInfoCount}
          right={
            <OrbitSwitch
              label="Needs info"
              value={filter.needsInfo}
              onChange={(v) => setFilter({ ...filter, needsInfo: v })}
            />
          }
          onPress={() => setFilter({ ...filter, needsInfo: !filter.needsInfo })}
        />
        {!hideProjects ? (
          <MenuRow
            label="Group by project"
            left={<Icon name="Folder" size={16} color={theme.textSecondary} />}
            right={
              <OrbitSwitch
                label="Group by project"
                value={filter.grouped}
                onChange={(v) => setFilter({ ...filter, grouped: v })}
              />
            }
            onPress={() => setFilter({ ...filter, grouped: !filter.grouped })}
          />
        ) : null}
      </View>
    </BottomSheet>
  );
}

function InitialsCircle({ text }: { text: string }) {
  const { theme } = useOrbitTheme();
  return (
    <View style={[styles.initials, { backgroundColor: theme.accentSoft }]}>
      <Text style={{ fontSize: 10, fontWeight: "600", color: theme.accentPrimary }}>{text}</Text>
    </View>
  );
}

/** Chips for each active filter, with a trailing "Clear" (web `ActiveFilterRow`). */
export function ActiveFilterRow({
  filter,
  setFilter,
  reset,
  projects,
  users,
}: Pick<BoardFilterProps, "filter" | "setFilter" | "reset" | "projects" | "users">) {
  const { theme } = useOrbitTheme();
  const chips: { key: string; label: string; clear: () => void }[] = [];
  if (filter.type !== "all") {
    chips.push({
      key: "type",
      label: TYPE_META[filter.type].shortMany,
      clear: () => setFilter({ ...filter, type: "all" }),
    });
  }
  for (const id of filter.projects) {
    chips.push({
      key: `p:${id}`,
      label: id === "none" ? "No project" : (projects.find((p) => p.id === id)?.name ?? "Project"),
      clear: () => setFilter({ ...filter, projects: filter.projects.filter((p) => p !== id) }),
    });
  }
  if (filter.owner) {
    chips.push({
      key: "owner",
      label: filter.owner === "me" ? "Assigned to me" : userName(filter.owner, users),
      clear: () => setFilter({ ...filter, owner: null }),
    });
  }
  if (filter.needsInfo) {
    chips.push({ key: "ni", label: "Needs info", clear: () => setFilter({ ...filter, needsInfo: false }) });
  }
  if (chips.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.activeRow}
    >
      {chips.map((c) => (
        <Chip
          key={c.key}
          label={c.label}
          on
          onPress={c.clear}
          right={<Icon name="X" size={12} color={theme.textSecondary} />}
        />
      ))}
      <Pressable onPress={reset} hitSlop={8} style={styles.clearBtn}>
        <Text style={[TYPE.meta, { color: theme.textSecondary, fontWeight: "500" }]}>Clear</Text>
      </Pressable>
    </ScrollView>
  );
}

/** Header filter funnel with its count badge. */
export function FilterButton({ count, onPress }: { count: number; onPress: () => void }) {
  return (
    <IconButton
      icon="Filter"
      label={count > 0 ? `Filter, ${count} active` : "Filter"}
      active={count > 0}
      badge={count > 0 ? count : undefined}
      onPress={() => {
        haptics.light();
        onPress();
      }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Team switcher                                                        */
/* ------------------------------------------------------------------ */

const MODE_HINT: Record<ReportTeam["boardMode"], string> = {
  engineering: "Bugs and features",
  general: "Work items",
  all: "Bugs, features and work",
};

interface TeamSwitcherProps {
  teams: ReportTeam[];
  activeTeam: ReportTeam | null;
  myTeamIds: string[];
  isSuperAdmin: boolean;
  openCounts: Map<string, number>;
  allOpen: number;
  serverUrl: string;
  onSelect: (teamId: string | null) => void;
}

/** Header title for the board: `(dot) Team name (chevron)`, opens "Switch team". */
export function TeamSwitcher({
  teams,
  activeTeam,
  myTeamIds,
  isSuperAdmin,
  openCounts,
  allOpen,
  serverUrl,
  onSelect,
}: TeamSwitcherProps) {
  const { theme } = useOrbitTheme();
  const [open, setOpen] = useState(false);
  const mine = teams.filter((t) => isSuperAdmin || myTeamIds.includes(t.id));
  const others = teams.filter((t) => !mine.includes(t) && t.isPublic);
  const name = activeTeam?.name ?? (teams.length === 0 ? "All Work" : "All teams");
  const publicUrl = activeTeam?.isPublic ? `${serverUrl}/board?team=${activeTeam.slug}` : null;

  const pick = (id: string | null) => {
    haptics.light();
    setOpen(false);
    onSelect(id);
  };

  const trigger = (
    <View style={styles.switcherInner}>
      {activeTeam ? (
        <TeamDot color={activeTeam.color} />
      ) : (
        <Icon name="Layers" size={16} color={theme.palette.indigo} />
      )}
      <Text numberOfLines={1} style={[TYPE.headerTitle, styles.shrink, { color: theme.textPrimary }]}>
        {name}
      </Text>
      {teams.length > 0 ? <Icon name="ChevronDown" size={14} color={theme.textTertiary} /> : null}
    </View>
  );

  if (teams.length === 0) return <View style={styles.switcher}>{trigger}</View>;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Switch team, ${name}`}
        onPress={() => {
          haptics.light();
          setOpen(true);
        }}
        style={({ pressed }) => [styles.switcher, pressed && { backgroundColor: theme.bgActive }]}
      >
        {trigger}
      </Pressable>
      <BottomSheet open={open} onClose={() => setOpen(false)} label="Switch team">
        <View style={styles.sheetBody}>
          {mine.length > 0 ? <GroupHeading>{isSuperAdmin ? "Teams" : "My teams"}</GroupHeading> : null}
          {mine.map((t) => (
            <MenuRow
              key={t.id}
              label={t.name}
              hint={MODE_HINT[t.boardMode]}
              left={<TeamDot color={t.color} />}
              count={openCounts.get(t.id) ?? 0}
              checked={activeTeam?.id === t.id}
              current={activeTeam?.id === t.id}
              onPress={() => pick(t.id)}
            />
          ))}
          {others.length > 0 ? <GroupHeading>Public teams</GroupHeading> : null}
          {others.map((t) => (
            <MenuRow
              key={t.id}
              label={t.name}
              hint={MODE_HINT[t.boardMode]}
              left={<TeamDot color={t.color} />}
              right={<VisibilityIcon isPublic />}
              count={openCounts.get(t.id) ?? 0}
              checked={activeTeam?.id === t.id}
              current={activeTeam?.id === t.id}
              onPress={() => pick(t.id)}
            />
          ))}
          <Divider inset={12} />
          <MenuRow
            label="All teams"
            left={<Icon name="Layers" size={16} color={theme.palette.indigo} />}
            count={allOpen}
            checked={!activeTeam}
            current={!activeTeam}
            onPress={() => pick(null)}
          />
          {publicUrl ? (
            <>
              <Divider inset={12} />
              <MenuRow
                quiet
                label="Copy public board link"
                left={<Icon name="Link" size={16} color={theme.textSecondary} />}
                onPress={() => {
                  Clipboard.setStringAsync(publicUrl).catch(() => {});
                  haptics.success();
                  setOpen(false);
                }}
              />
              <MenuRow
                quiet
                label="Open public board"
                left={<Icon name="ExternalLink" size={16} color={theme.textSecondary} />}
                onPress={() => {
                  setOpen(false);
                  Linking.openURL(publicUrl).catch(() => {});
                }}
              />
            </>
          ) : null}
        </View>
      </BottomSheet>
    </>
  );
}

/** "View only" pill shown in place of + on a public team the viewer is not in. */
export function ViewOnlyBadge() {
  const { theme } = useOrbitTheme();
  return (
    <View style={[styles.viewOnly, { backgroundColor: theme.bgHover }]}>
      <Icon name="Globe" size={12} color={theme.statusSuccess} />
      <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: "500", color: theme.textSecondary }}>
        View only
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  tabular: { fontVariant: ["tabular-nums"] },
  inline: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 },
  inlineTight: { flexDirection: "row", alignItems: "center", gap: 3 },
  metaName: { flexShrink: 1, maxWidth: 110 },
  ownerStack: { flexDirection: "row", alignItems: "center" },
  ownerBubble: { alignItems: "center", justifyContent: "center", borderWidth: 2 },
  signals: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  signalPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 18,
    paddingHorizontal: 6,
    borderRadius: 9,
  },
  staleCue: { flexDirection: "row", alignItems: "center", gap: 3, height: 18 },
  signalText: { fontSize: 11, lineHeight: 14, fontWeight: "500" },
  card: { borderRadius: 9, borderWidth: 1, padding: 14, gap: 8 },
  cardTop: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  cardMeta: { flexDirection: "row", alignItems: "center", gap: 8 },
  kanban: { paddingHorizontal: 12, gap: 12, alignItems: "flex-start" },
  column: { borderRadius: 15, padding: 6, minHeight: 160 },
  columnHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 8,
    paddingTop: 2,
    paddingBottom: 8,
  },
  columnEmpty: { textAlign: "center", paddingVertical: 24 },
  cards: { gap: 8 },
  groupHead: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingTop: 6 },
  sheetBody: { paddingHorizontal: 8 },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingHorizontal: 12, paddingBottom: 4 },
  filterFooter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
  },
  filterDone: { flex: 1 },
  initials: { width: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  activeRow: { alignItems: "center", gap: 6, paddingHorizontal: 16, height: 36, marginBottom: 4 },
  clearBtn: { paddingHorizontal: 6, height: 28, justifyContent: "center" },
  switcher: { height: 36, borderRadius: 8, paddingLeft: 8, paddingRight: 6, justifyContent: "center", flexShrink: 1 },
  switcherInner: { flexDirection: "row", alignItems: "center", gap: 8 },
  viewOnly: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    height: 22,
    borderRadius: 11,
    marginLeft: 2,
  },
});
