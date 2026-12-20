import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { reportProjectIds, type Report, type ReportProject, type ReportType } from "@orbit/shared";
import { Icon } from "../../src/components/icons/Icon";
import {
  BottomSheet,
  Button,
  Chip,
  EmptyNote,
  IconButton,
  MobileHeader,
  ProjectDot,
  TeamDot,
  VisibilityIcon,
  ago,
} from "../../src/components/ui";
import { useOrbitMutations, useReports } from "../../src/hooks/useOrbitData";
import { haptics } from "../../src/lib/haptics";
import { TYPE_META } from "../../src/lib/reportMeta";
import { useWorkspace } from "../../src/lib/workspaceContext";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { PROJECT_SWATCHES, themedColor, tint } from "../../src/theme/tokens";

/** Port of web `reportProjectRanking`: what each project card summarises. */
interface ProjectActivity {
  open: number;
  byType: Record<ReportType, number>;
  total: number;
  lastActivityAt: string | null;
}

function summarize(reports: Report[]): Map<string, ProjectActivity> {
  const map = new Map<string, ProjectActivity>();
  for (const r of reports) {
    for (const pid of reportProjectIds(r)) {
      const cur =
        map.get(pid) ?? { open: 0, byType: { bug: 0, feature: 0, task: 0 }, total: 0, lastActivityAt: null };
      cur.total++;
      if (r.status !== "done") {
        cur.open++;
        cur.byType[r.type]++;
      }
      if (!cur.lastActivityAt || r.updatedAt > cur.lastActivityAt) cur.lastActivityAt = r.updatedAt;
      map.set(pid, cur);
    }
  }
  return map;
}

const NO_ACTIVITY: ProjectActivity = {
  open: 0,
  byType: { bug: 0, feature: 0, task: 0 },
  total: 0,
  lastActivityAt: null,
};

type TeamFilter = "all" | "shared" | string;

/** Projects tab: web `ReportProjectsDirectoryView` on phones. */
export default function ProjectsScreen() {
  const { theme } = useOrbitTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { activeTeamId, pinnedProjectIds, togglePinProject, setScreenContext, setSearchOpen } = useWorkspace();
  const { data, isLoading, isRefetching, refetch } = useReports();
  const { createReportProject } = useOrbitMutations();

  const [query, setQuery] = useState("");
  const [teamFilter, setTeamFilter] = useState<TeamFilter>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(PROJECT_SWATCHES[0]);

  useFocusEffect(
    useCallback(() => {
      setScreenContext({ activeTeam: activeTeamId ?? undefined });
    }, [activeTeamId, setScreenContext])
  );

  const teams = data?.teams ?? [];
  const projects = data?.projects ?? [];
  const activity = useMemo(() => summarize(data?.reports ?? []), [data?.reports]);

  const owningTeams = useMemo(
    () => teams.filter((t) => projects.some((p) => p.teamId === t.id)),
    [teams, projects]
  );
  const hasShared = projects.some((p) => !p.teamId);
  const showTeamChips = owningTeams.length > 1 || (owningTeams.length > 0 && hasShared);

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => {
    const list = projects.filter((p) => {
      if (q && !p.name.toLowerCase().includes(q)) return false;
      if (teamFilter === "shared") return !p.teamId;
      if (teamFilter !== "all") return p.teamId === teamFilter;
      return true;
    });
    const rank = (p: ReportProject) => {
      const a = activity.get(p.id) ?? NO_ACTIVITY;
      return [pinnedProjectIds.includes(p.id) ? 0 : 1, a.open > 0 ? 0 : 1, a.lastActivityAt ?? ""] as const;
    };
    return [...list].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra[0] !== rb[0]) return ra[0] - rb[0];
      if (ra[1] !== rb[1]) return ra[1] - rb[1];
      if (ra[2] !== rb[2]) return rb[2].localeCompare(ra[2]);
      return a.name.localeCompare(b.name);
    });
  }, [projects, q, teamFilter, activity, pinnedProjectIds]);

  const handleCreate = async () => {
    if (!name.trim()) return;
    try {
      await createReportProject.mutateAsync({
        name: name.trim(),
        color,
        teamId: activeTeamId ?? undefined,
      });
      setName("");
      setCreateOpen(false);
    } catch (err) {
      Alert.alert("Couldn't create project", err instanceof Error ? err.message : "Try again.");
    }
  };

  const emptyCopy = q
    ? `No projects match "${query.trim()}".`
    : teamFilter !== "all"
      ? "No projects in this team yet."
      : "No projects yet. Add one from a report's project pill, or in Settings, Reports.";

  return (
    <View style={[styles.screen, { backgroundColor: theme.bgSurface }]}>
      <MobileHeader
        title="Projects"
        count={projects.length}
        right={<IconButton icon="Search" label="Search" onPress={() => setSearchOpen(true)} />}
        below={
          <>
            <View
              style={[styles.search, { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline }]}
            >
              <Icon name="Search" size={16} color={theme.textTertiary} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search projects"
                placeholderTextColor={theme.textTertiary}
                autoCorrect={false}
                returnKeyType="search"
                style={[styles.searchInput, { color: theme.textPrimary }]}
              />
              {query ? (
                <Pressable accessibilityLabel="Clear search" hitSlop={10} onPress={() => setQuery("")}>
                  <Icon name="X" size={14} color={theme.textTertiary} />
                </Pressable>
              ) : null}
            </View>
            {showTeamChips ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.teamChips}
              >
                <Chip label="All" on={teamFilter === "all"} onPress={() => setTeamFilter("all")} />
                {owningTeams.map((t) => (
                  <Chip
                    key={t.id}
                    label={t.name}
                    on={teamFilter === t.id}
                    onPress={() => setTeamFilter(teamFilter === t.id ? "all" : t.id)}
                    left={<TeamDot color={t.color} size={6} />}
                  />
                ))}
                {hasShared ? (
                  <Chip
                    label={teams.length > 0 ? "Shared" : "Unassigned"}
                    on={teamFilter === "shared"}
                    onPress={() => setTeamFilter(teamFilter === "shared" ? "all" : "shared")}
                  />
                ) : null}
              </ScrollView>
            ) : null}
          </>
        }
      />

      {isLoading && !data ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.textSecondary} />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 110 }]}
          refreshControl={
            <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={theme.textSecondary} />
          }
        >
          {visible.length === 0 ? (
            <EmptyNote style={styles.emptyNote}>{emptyCopy}</EmptyNote>
          ) : (
            <View style={styles.grid}>
              {visible.map((p) => (
                <ProjectCard
                  key={p.id}
                  project={p}
                  teamName={p.teamId ? teams.find((t) => t.id === p.teamId)?.name : undefined}
                  activity={activity.get(p.id) ?? NO_ACTIVITY}
                  pinned={pinnedProjectIds.includes(p.id)}
                  onPin={() => {
                    haptics.light();
                    togglePinProject(p.id);
                  }}
                  onOpen={() => router.push(`/project/${p.id}`)}
                />
              ))}
            </View>
          )}
          <Button
            label="New project"
            icon="Plus"
            variant="ghost"
            onPress={() => setCreateOpen(true)}
            style={styles.newProject}
          />
        </ScrollView>
      )}

      <BottomSheet open={createOpen} onClose={() => setCreateOpen(false)} label="New project" showLabel>
        <View style={styles.create}>
          <TextInput
            autoFocus
            value={name}
            onChangeText={setName}
            onSubmitEditing={() => void handleCreate()}
            placeholder="Project name"
            placeholderTextColor={theme.textTertiary}
            returnKeyType="done"
            style={[
              styles.createInput,
              { color: theme.textPrimary, backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
            ]}
          />
          <View style={styles.swatches}>
            {PROJECT_SWATCHES.map((c) => (
              <Pressable
                key={c}
                accessibilityRole="button"
                accessibilityLabel={`Colour ${c}`}
                accessibilityState={{ selected: color === c }}
                hitSlop={6}
                onPress={() => setColor(c)}
                style={[
                  styles.swatch,
                  { backgroundColor: themedColor(c, theme), borderColor: color === c ? theme.textPrimary : "transparent" },
                ]}
              />
            ))}
          </View>
          <Button
            label="Create project"
            variant="primary"
            full
            height={44}
            disabled={!name.trim()}
            loading={createReportProject.isPending}
            onPress={() => void handleCreate()}
          />
        </View>
      </BottomSheet>
    </View>
  );
}

function ProjectCard({
  project,
  teamName,
  activity,
  pinned,
  onPin,
  onOpen,
}: {
  project: ReportProject;
  teamName?: string;
  activity: ProjectActivity;
  pinned: boolean;
  onPin: () => void;
  onOpen: () => void;
}) {
  const { theme } = useOrbitTheme();
  const quiet = activity.open === 0;
  const pills = (["bug", "feature", "task"] as ReportType[]).filter((t) => activity.byType[t] > 0);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${project.name}, ${activity.open} open`}
      onPress={onOpen}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: quiet && !pinned ? tint(theme.bgSurface, 0.55) : theme.bgSurface,
          borderColor: pinned ? tint(theme.accentPrimary, 0.3) : theme.borderHairline,
          opacity: pressed ? 0.86 : 1,
        },
      ]}
    >
      <View style={styles.cardTop}>
        <Text numberOfLines={1} style={[styles.cardTeam, { color: theme.textTertiary }]}>
          {teamName ?? ""}
        </Text>
        <View style={styles.cardSlot}>
          <VisibilityIcon isPublic={project.isPublic} size={16} />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={pinned ? "Unpin project" : "Pin project"}
          accessibilityState={{ selected: pinned }}
          hitSlop={8}
          onPress={onPin}
          style={[styles.cardSlot, styles.pin, pinned && { backgroundColor: tint(theme.textPrimary, 0.14) }]}
        >
          <Icon
            name="Pin"
            size={16}
            color={pinned ? theme.accentPrimary : theme.textTertiary}
            strokeWidth={pinned ? 2.1 : 1.75}
          />
        </Pressable>
      </View>

      <View style={styles.cardName}>
        <View style={styles.cardDot}>
          <ProjectDot color={project.color} />
        </View>
        <Text
          numberOfLines={2}
          style={[
            styles.cardNameText,
            { color: theme.textPrimary, fontWeight: quiet ? "500" : "600", opacity: quiet ? 0.84 : 1 },
          ]}
        >
          {project.name}
        </Text>
      </View>

      <View style={styles.cardFoot}>
        {pills.length > 0 ? (
          <View style={styles.pills}>
            {pills.map((t) => {
              const c = theme.palette[TYPE_META[t].color];
              return (
                <View key={t} style={[styles.pill, { backgroundColor: tint(c, 0.14) }]}>
                  <Icon name={TYPE_META[t].icon} size={12} color={c} />
                  <Text style={[styles.pillText, { color: theme.textPrimary }]}>{activity.byType[t]}</Text>
                </View>
              );
            })}
          </View>
        ) : (
          <View style={styles.quiet}>
            {activity.total > 0 ? <Icon name="CheckCircle2" size={13} color={theme.textTertiary} /> : null}
            <Text style={[styles.quietText, { color: theme.textTertiary }]}>
              {activity.total > 0 ? "All clear" : "No items yet"}
            </Text>
          </View>
        )}
        <View style={styles.flex1} />
        {activity.lastActivityAt ? (
          <Text style={[styles.cardAgo, { color: theme.textTertiary }]}>{ago(activity.lastActivityAt)}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex1: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  search: {
    marginTop: 8,
    height: 44,
    borderRadius: 11,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 0 },
  teamChips: { gap: 6, paddingTop: 8, alignItems: "center" },
  body: { paddingHorizontal: 12, paddingTop: 8 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  emptyNote: { paddingVertical: 48, paddingHorizontal: 24 },
  newProject: { alignSelf: "center", marginTop: 16 },
  card: {
    flexBasis: "47%",
    flexGrow: 1,
    maxWidth: "49%",
    minHeight: 128,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 10,
  },
  cardTop: { height: 28, flexDirection: "row", alignItems: "center" },
  cardTeam: { flex: 1, fontSize: 11.5, lineHeight: 16, fontWeight: "500" },
  cardSlot: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
  pin: { borderRadius: 8 },
  cardName: { flexDirection: "row", alignItems: "flex-start", gap: 8, marginTop: 6 },
  cardDot: { marginTop: 6 },
  cardNameText: { flex: 1, fontSize: 14.5, lineHeight: 19, letterSpacing: -0.22 },
  cardFoot: { flexDirection: "row", alignItems: "center", marginTop: "auto", paddingTop: 12 },
  pills: { flexDirection: "row", alignItems: "center", gap: 4 },
  pill: {
    height: 22,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingLeft: 6,
    paddingRight: 7,
    borderRadius: 11,
  },
  pillText: { fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  quiet: { height: 22, flexDirection: "row", alignItems: "center", gap: 5 },
  quietText: { fontSize: 12 },
  cardAgo: { fontSize: 11.5, fontVariant: ["tabular-nums"] },
  create: { paddingHorizontal: 16, paddingBottom: 8, gap: 14 },
  createInput: { height: 44, borderRadius: 11, borderWidth: 1, paddingHorizontal: 12, fontSize: 15 },
  swatches: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  swatch: { width: 26, height: 26, borderRadius: 13, borderWidth: 2 },
});
