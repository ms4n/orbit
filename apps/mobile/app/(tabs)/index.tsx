import React, { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import {
  boardTypes,
  canEditReport,
  effectiveTeamIds,
  isInTeam,
  isReadOnlyTeamBoard,
  type Report,
  type ReportStatus,
  type ReportType,
} from "@orbit/shared";
import {
  ActiveFilterRow,
  BoardFilterSheet,
  FilterButton,
  KanbanBoard,
  TeamSwitcher,
  ViewOnlyBadge,
  applyBoardFilter,
  useBoardFilter,
} from "../../src/components/ReportBoard";
import { Button, IconButton, MobileHeader, PrimaryIconButton } from "../../src/components/ui";
import { useOrbitMutations, useReports } from "../../src/hooks/useOrbitData";
import { useAuth } from "../../src/lib/auth";
import { haptics } from "../../src/lib/haptics";
import { useWorkspace } from "../../src/lib/workspaceContext";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { TYPE } from "../../src/theme/tokens";

const ALL_TYPES: ReportType[] = ["bug", "feature", "task"];

/** Board tab: web `ReportBoardView` on phones. */
export default function BoardScreen() {
  const { theme } = useOrbitTheme();
  const { user, serverUrl } = useAuth();
  const { activeTeamId, setActiveTeamId, openNewReport, setScreenContext, setSearchOpen } = useWorkspace();
  const { data, isLoading, isRefetching, refetch, error } = useReports();
  const { updateReport } = useOrbitMutations();
  const [filterOpen, setFilterOpen] = useState(false);

  const teams = data?.teams ?? [];
  const projects = data?.projects ?? [];
  const users = data?.users ?? [];
  const viewer = data?.viewer;
  const myEmail = (viewer?.email ?? user?.email ?? "").toLowerCase();

  const activeTeam = useMemo(
    () => teams.find((t) => t.id === activeTeamId) ?? null,
    [teams, activeTeamId]
  );
  const readOnly = isReadOnlyTeamBoard(viewer, activeTeam);
  const types = useMemo<ReportType[]>(
    () => (activeTeam ? boardTypes(activeTeam.boardMode) : ALL_TYPES),
    [activeTeam]
  );
  const { filter, setFilter, activeCount, reset } = useBoardFilter(
    activeTeam ? `team:${activeTeam.slug}` : "all"
  );

  useFocusEffect(
    useCallback(() => {
      setScreenContext({ activeTeam: activeTeam?.slug ?? activeTeam?.id });
    }, [activeTeam?.id, activeTeam?.slug, setScreenContext])
  );

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  // Same scoping as web: a team board shows that team's items of its board
  // types; "All teams" shows non-admins their own teams' items plus anything
  // they own or filed.
  const scoped = useMemo(() => {
    const visibleToMe = (r: Report) => {
      if (!viewer || viewer.isSuperAdmin || teams.length === 0) return true;
      if (effectiveTeamIds(r, projectMap).some((tid) => viewer.teamIds.includes(tid))) return true;
      if (myEmail && r.owners.some((o) => o.toLowerCase() === myEmail)) return true;
      return Boolean(myEmail) && r.createdBy.toLowerCase() === myEmail;
    };
    return (data?.reports ?? []).filter((r) =>
      activeTeam ? isInTeam(r, activeTeam.id, projectMap) && types.includes(r.type) : visibleToMe(r)
    );
  }, [data?.reports, activeTeam, projectMap, types, viewer, teams.length, myEmail]);

  const openCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of data?.reports ?? []) {
      if (r.status === "done") continue;
      for (const tid of effectiveTeamIds(r, projectMap)) map.set(tid, (map.get(tid) ?? 0) + 1);
    }
    return map;
  }, [data?.reports, projectMap]);

  const shown = useMemo(() => applyBoardFilter(scoped, filter, myEmail), [scoped, filter, myEmail]);
  const teamProjectList = useMemo(
    () => (activeTeam ? projects.filter((p) => !p.teamId || p.teamId === activeTeam.id) : projects),
    [projects, activeTeam]
  );

  const moveReport = (report: Report, status: ReportStatus) => {
    haptics.success();
    updateReport.mutate({ id: report.id, patch: { status } });
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.bgSurface }]}>
      <MobileHeader
        titleNode={
          <TeamSwitcher
            teams={teams}
            activeTeam={activeTeam}
            myTeamIds={viewer?.teamIds ?? []}
            isSuperAdmin={Boolean(viewer?.isSuperAdmin)}
            openCounts={openCounts}
            allOpen={(data?.reports ?? []).filter((r) => r.status !== "done").length}
            serverUrl={serverUrl}
            onSelect={setActiveTeamId}
          />
        }
        right={
          <>
            <FilterButton count={activeCount} onPress={() => setFilterOpen(true)} />
            <IconButton icon="Search" label="Search" onPress={() => setSearchOpen(true)} />
            {readOnly ? (
              <ViewOnlyBadge />
            ) : (
              <PrimaryIconButton label="New item" onPress={() => openNewReport()} />
            )}
          </>
        }
      />

      {isLoading && !data ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.textSecondary} />
        </View>
      ) : error && !data ? (
        <View style={styles.center}>
          <Text style={[TYPE.meta, { color: theme.textTertiary }]}>Couldn't load the board.</Text>
          <Button label="Try again" onPress={() => void refetch()} />
        </View>
      ) : (
        <KanbanBoard
          reports={shown}
          projects={projects}
          teams={teams}
          users={users}
          showType={types.length > 1}
          showTeam={!activeTeam && teams.length > 0}
          singleType={types.length === 1 ? types[0]! : null}
          filtered={activeCount > 0}
          grouped={filter.grouped}
          refreshing={isRefetching}
          onRefresh={() => void refetch()}
          canMove={(r) => !readOnly && canEditReport(viewer, r, projectMap, teams.length)}
          onMove={moveReport}
          top={
            <ActiveFilterRow
              filter={filter}
              setFilter={setFilter}
              reset={reset}
              projects={projects}
              users={users}
            />
          }
        />
      )}

      <BoardFilterSheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        filter={filter}
        setFilter={setFilter}
        reset={reset}
        reports={scoped}
        projects={teamProjectList}
        users={users}
        types={types}
        myEmail={myEmail}
        myName={user?.name}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
});
