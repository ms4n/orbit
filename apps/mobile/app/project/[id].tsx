import React, { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import {
  boardTypes,
  canEditReport,
  isReadOnlyTeamBoard,
  reportProjectIds,
  type Report,
  type ReportStatus,
  type ReportType,
} from "@orbit/shared";
import { Icon } from "../../src/components/icons/Icon";
import {
  ActiveFilterRow,
  BoardFilterSheet,
  FilterButton,
  KanbanBoard,
  ViewOnlyBadge,
  applyBoardFilter,
  useBoardFilter,
} from "../../src/components/ReportBoard";
import {
  Button,
  IconButton,
  MobileHeader,
  PrimaryIconButton,
  ProjectDot,
  VisibilityIcon,
} from "../../src/components/ui";
import { useOrbitMutations, useReports } from "../../src/hooks/useOrbitData";
import { useAuth } from "../../src/lib/auth";
import { haptics } from "../../src/lib/haptics";
import { useWorkspace } from "../../src/lib/workspaceContext";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { TYPE, tint } from "../../src/theme/tokens";

const ALL_TYPES: ReportType[] = ["bug", "feature", "task"];

/** Project workspace: the board locked to one project (web `ReportProjectWorkspaceView`). */
export default function ProjectWorkspaceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { theme } = useOrbitTheme();
  const { user } = useAuth();
  const { openNewReport, setScreenContext, setSearchOpen, pinnedProjectIds, togglePinProject } = useWorkspace();
  const { data, isLoading, isRefetching, refetch } = useReports();
  const { updateReport, updateReportProject } = useOrbitMutations();
  const [filterOpen, setFilterOpen] = useState(false);
  const { filter, setFilter, activeCount, reset } = useBoardFilter(`project:${id}`);

  const teams = data?.teams ?? [];
  const projects = data?.projects ?? [];
  const users = data?.users ?? [];
  const viewer = data?.viewer;
  const myEmail = (viewer?.email ?? user?.email ?? "").toLowerCase();
  const project = projects.find((p) => p.id === id) ?? null;
  const owningTeam = project?.teamId ? (teams.find((t) => t.id === project.teamId) ?? null) : null;
  const readOnly = isReadOnlyTeamBoard(viewer, owningTeam);
  const types = owningTeam ? boardTypes(owningTeam.boardMode) : ALL_TYPES;
  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  useFocusEffect(
    useCallback(() => {
      if (project) setScreenContext({ reportProjectId: project.id });
    }, [project, setScreenContext])
  );

  const scoped = useMemo(
    () => (data?.reports ?? []).filter((r) => Boolean(id) && reportProjectIds(r).includes(id)),
    [data?.reports, id]
  );
  const shown = useMemo(() => applyBoardFilter(scoped, filter, myEmail), [scoped, filter, myEmail]);
  const presentTypes = types.filter((t) => scoped.some((r) => r.type === t));

  if (!project) {
    return (
      <View style={[styles.screen, { backgroundColor: theme.bgSurface }]}>
        <MobileHeader title="Project" onBack={() => router.back()} />
        <View style={styles.center}>
          {isLoading ? (
            <ActivityIndicator color={theme.textSecondary} />
          ) : (
            <>
              <Text style={[TYPE.meta, { color: theme.textTertiary }]}>This project no longer exists.</Text>
              <Button label="All projects" onPress={() => router.replace("/(tabs)/projects")} />
            </>
          )}
        </View>
      </View>
    );
  }

  const pinned = pinnedProjectIds.includes(project.id);

  const togglePublic = () => {
    if (readOnly) return;
    if (project.isPublic) {
      updateReportProject.mutate({ id: project.id, patch: { isPublic: false } });
      return;
    }
    Alert.alert(
      "Make project public?",
      `Reports in "${project.name}" (unless individually hidden) will become visible on the public notice board.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Make Public",
          onPress: () => updateReportProject.mutate({ id: project.id, patch: { isPublic: true } }),
        },
      ]
    );
  };

  const moveReport = (report: Report, status: ReportStatus) => {
    haptics.success();
    updateReport.mutate({ id: report.id, patch: { status } });
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.bgSurface }]}>
      <MobileHeader
        onBack={() => router.back()}
        titleNode={
          <View style={styles.title}>
            <ProjectDot color={project.color} />
            <Text numberOfLines={1} style={[TYPE.headerTitle, styles.shrink, { color: theme.textPrimary }]}>
              {project.name}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={project.isPublic ? "Public project. Make private" : "Private project. Make public"}
              disabled={readOnly}
              hitSlop={12}
              onPress={togglePublic}
            >
              <VisibilityIcon isPublic={project.isPublic} size={14} />
            </Pressable>
          </View>
        }
        right={
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={pinned ? "Unpin project" : "Pin project"}
              accessibilityState={{ selected: pinned }}
              onPress={() => {
                haptics.light();
                togglePinProject(project.id);
              }}
              style={[styles.pin, pinned && { backgroundColor: tint(theme.textPrimary, 0.14) }]}
            >
              <Icon
                name="Pin"
                size={18}
                color={pinned ? theme.accentPrimary : theme.textSecondary}
                strokeWidth={pinned ? 2.1 : 1.75}
              />
            </Pressable>
            <FilterButton count={activeCount} onPress={() => setFilterOpen(true)} />
            <IconButton icon="Search" label="Search" onPress={() => setSearchOpen(true)} />
            {readOnly ? (
              <ViewOnlyBadge />
            ) : (
              <PrimaryIconButton label="New item" onPress={() => openNewReport(project.id)} />
            )}
          </>
        }
      />

      <KanbanBoard
        reports={shown}
        projects={projects}
        teams={teams}
        users={users}
        showType={presentTypes.length > 1 || types.length > 1}
        showTeam={false}
        singleType={types.length === 1 ? types[0]! : null}
        filtered={activeCount > 0}
        grouped={false}
        refreshing={isRefetching}
        onRefresh={() => void refetch()}
        canMove={(r) => !readOnly && canEditReport(viewer, r, projectMap, teams.length)}
        onMove={moveReport}
        top={
          <ActiveFilterRow filter={filter} setFilter={setFilter} reset={reset} projects={projects} users={users} />
        }
      />

      <BoardFilterSheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        filter={filter}
        setFilter={setFilter}
        reset={reset}
        reports={scoped}
        projects={projects}
        users={users}
        types={types}
        myEmail={myEmail}
        myName={user?.name}
        hideProjects
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  shrink: { flexShrink: 1 },
  title: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  pin: { width: 36, height: 36, borderRadius: 8, alignItems: "center", justifyContent: "center" },
});
