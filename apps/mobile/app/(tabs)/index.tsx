import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { FlashList } from "@shopify/flash-list";
import { Link } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  REPORT_STATUSES,
  REPORT_STATUS_LABELS,
  REPORT_TYPE_LABELS,
  isReportStale,
  reportProjectIds,
  reportTeamIds,
  type Report,
  type ReportStatus,
  type ReportType,
} from "@orbit/shared";
import { OrbitHeader } from "../../src/components/OrbitHeader";
import { SwipeableRow } from "../../src/components/SwipeableRow";
import { useOrbitMutations, useReports } from "../../src/hooks/useOrbitData";
import { haptics } from "../../src/lib/haptics";
import { useWorkspace } from "../../src/lib/workspaceContext";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { RADII, priorityColor, statusColor } from "../../src/theme/tokens";

type StatusFilter = "all" | ReportStatus;
type TypeFilter = "all" | ReportType;

export default function BoardScreen() {
  const { theme } = useOrbitTheme();
  const { activeTeamId, openNewReport, setScreenContext } = useWorkspace();
  const { data, isLoading, isRefetching, refetch, error } = useReports();
  const { updateReport } = useOrbitMutations();

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [onlyNeedsInfo, setOnlyNeedsInfo] = useState(false);

  const activeTeam = useMemo(
    () => (data?.teams ?? []).find((t) => t.id === activeTeamId) ?? null,
    [data?.teams, activeTeamId]
  );

  useEffect(() => {
    setScreenContext({ activeTeam: activeTeam?.slug ?? activeTeam?.id });
  }, [activeTeam?.id, activeTeam?.slug, setScreenContext]);

  const projectMap = useMemo(() => {
    const map = new Map<string, { name: string; color: string; teamId?: string | null }>();
    for (const p of data?.projects ?? []) map.set(p.id, p);
    return map;
  }, [data?.projects]);

  const filteredReports = useMemo(() => {
    const list = data?.reports ?? [];
    return list.filter((r) => {
      if (activeTeam) {
        const tIds = reportTeamIds(r);
        const pIds = reportProjectIds(r);
        const matchesTeam =
          tIds.includes(activeTeam.id) ||
          pIds.some((pid) => projectMap.get(pid)?.teamId === activeTeam.id);
        if (!matchesTeam) return false;
      }
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (typeFilter !== "all" && r.type !== typeFilter) return false;
      if (onlyNeedsInfo && !r.needsInfo) return false;
      return true;
    });
  }, [data?.reports, activeTeam, projectMap, statusFilter, typeFilter, onlyNeedsInfo]);

  const counts = useMemo(() => {
    const base = (data?.reports ?? []).filter((r) => {
      if (!activeTeam) return true;
      const tIds = reportTeamIds(r);
      const pIds = reportProjectIds(r);
      return (
        tIds.includes(activeTeam.id) ||
        pIds.some((pid) => projectMap.get(pid)?.teamId === activeTeam.id)
      );
    });
    return {
      all: base.length,
      new: base.filter((r) => r.status === "new").length,
      in_progress: base.filter((r) => r.status === "in_progress").length,
      done: base.filter((r) => r.status === "done").length,
    };
  }, [data?.reports, activeTeam, projectMap]);

  const nextStatusOf = (status: ReportStatus): ReportStatus =>
    status === "new" ? "in_progress" : status === "in_progress" ? "done" : "new";

  const renderItem = ({ item }: { item: Report }) => {
    const pIds = reportProjectIds(item);
    const stale = isReportStale(item);
    const totalComments = Object.values(item.commentCounts ?? {}).reduce((a, b) => a + b, 0);
    const nextStatus = nextStatusOf(item.status);

    return (
      <View style={styles.cardSlot}>
        <SwipeableRow
          borderRadius={RADII.card}
          leftAction={{
            label: REPORT_STATUS_LABELS[nextStatus],
            icon: nextStatus === "done" ? "checkmark-circle" : "arrow-forward-circle",
            color: statusColor(nextStatus, theme),
            onTrigger: () => {
              haptics.success();
              updateReport.mutate({ id: item.id, patch: { status: nextStatus } });
            },
          }}
          rightAction={{
            label: item.needsInfo ? "Clear info" : "Needs info",
            icon: "help-circle-outline",
            color: theme.statusWaiting,
            onTrigger: () => {
              haptics.light();
              updateReport.mutate({ id: item.id, patch: { needsInfo: !item.needsInfo } });
            },
          }}
        >
          <Link href={`/report/${item.id}`} asChild>
            <Link.AppleZoom>
              <Pressable
                style={({ pressed }) => [
                  styles.card,
                  {
                    backgroundColor: theme.bgSurface,
                    borderColor: theme.borderHairline,
                    opacity: pressed ? 0.88 : 1,
                  },
                ]}
              >
            <View style={styles.cardTop}>
              <View style={styles.metaLeft}>
                <Text style={[styles.number, { color: theme.textTertiary }]}>#{item.number}</Text>
                <View style={[styles.typeBadge, { backgroundColor: theme.bgHover }]}>
                  <Text style={[styles.typeText, { color: theme.textSecondary }]}>
                    {REPORT_TYPE_LABELS[item.type].one}
                  </Text>
                </View>
                {item.priority ? (
                  <View style={styles.priorityWrap}>
                    <View
                      style={[styles.dot, { backgroundColor: priorityColor(item.priority, theme) }]}
                    />
                    <Text style={[styles.priorityText, { color: theme.textSecondary }]}>
                      {item.priority}
                    </Text>
                  </View>
                ) : null}
              </View>

              <View style={[styles.statusBadge, { backgroundColor: theme.bgHover }]}>
                <View style={[styles.dot, { backgroundColor: statusColor(item.status, theme) }]} />
                <Text style={[styles.statusText, { color: statusColor(item.status, theme) }]}>
                  {REPORT_STATUS_LABELS[item.status]}
                </Text>
              </View>
            </View>

            <Text numberOfLines={2} style={[styles.cardTitle, { color: theme.textPrimary }]}>
              {item.title}
            </Text>

            <View style={styles.cardFooter}>
              <View style={styles.tagsRow}>
                {pIds.slice(0, 2).map((pid) => {
                  const proj = projectMap.get(pid);
                  if (!proj) return null;
                  return (
                    <View key={pid} style={styles.projTag}>
                      <View style={[styles.dot, { backgroundColor: proj.color }]} />
                      <Text numberOfLines={1} style={[styles.projName, { color: theme.textSecondary }]}>
                        {proj.name}
                      </Text>
                    </View>
                  );
                })}
                {item.target ? (
                  <View style={[styles.pillTag, { backgroundColor: theme.focusRingSoft }]}>
                    <Text style={[styles.pillTagText, { color: theme.focusRing }]}>{item.target}</Text>
                  </View>
                ) : null}
                {item.needsInfo ? (
                  <View style={[styles.pillTag, { backgroundColor: "rgba(191,90,242,0.18)" }]}>
                    <Text style={[styles.pillTagText, { color: theme.statusWaiting }]}>Needs info</Text>
                  </View>
                ) : null}
                {stale ? (
                  <View style={[styles.pillTag, { backgroundColor: "rgba(255,159,10,0.16)" }]}>
                    <Text style={[styles.pillTagText, { color: theme.p2High }]}>Stale</Text>
                  </View>
                ) : null}
              </View>

              <View style={styles.counters}>
                {item.pages.length > 0 ? (
                  <View style={styles.counter}>
                    <Ionicons name="document-text-outline" size={12} color={theme.textTertiary} />
                    <Text style={[styles.counterText, { color: theme.textTertiary }]}>
                      {item.pages.length}
                    </Text>
                  </View>
                ) : null}
                {totalComments > 0 ? (
                  <View style={styles.counter}>
                    <Ionicons name="chatbubble-outline" size={12} color={theme.textTertiary} />
                    <Text style={[styles.counterText, { color: theme.textTertiary }]}>
                      {totalComments}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          </Pressable>
            </Link.AppleZoom>
          </Link>
        </SwipeableRow>
      </View>
    );
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.bgCanvas }]}>
      <OrbitHeader
        title={activeTeam ? activeTeam.name : "Board"}
        subtitle={`${filteredReports.length} items`}
        accentDotColor={activeTeam?.color ?? null}
        onAddPress={() => openNewReport(null)}
        addLabel="New report"
      />

      <View style={[styles.filtersWrap, { borderBottomColor: theme.borderHairline }]}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filtersRow}
        >
          {(["all", ...REPORT_STATUSES] as StatusFilter[]).map((st) => {
            const active = statusFilter === st;
            const label = st === "all" ? "All" : REPORT_STATUS_LABELS[st];
            const count = counts[st];
            return (
              <Pressable
                key={st}
                onPress={() => setStatusFilter(st)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? theme.accentPrimary : theme.bgSurface,
                    borderColor: active ? theme.accentPrimary : theme.borderHairline,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.filterText,
                    { color: active ? theme.accentContrast : theme.textSecondary },
                  ]}
                >
                  {label} ({count})
                </Text>
              </Pressable>
            );
          })}

          <Pressable
            onPress={() => setOnlyNeedsInfo((v) => !v)}
            style={[
              styles.filterChip,
              {
                backgroundColor: onlyNeedsInfo ? "rgba(191,90,242,0.22)" : theme.bgSurface,
                borderColor: onlyNeedsInfo ? theme.statusWaiting : theme.borderHairline,
              },
            ]}
          >
            <Text
              style={[
                styles.filterText,
                { color: onlyNeedsInfo ? theme.statusWaiting : theme.textSecondary },
              ]}
            >
              Needs info
            </Text>
          </Pressable>

          {(["bug", "feature", "task"] as ReportType[]).map((t) => {
            const active = typeFilter === t;
            return (
              <Pressable
                key={t}
                onPress={() => setTypeFilter(active ? "all" : t)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? theme.bgActive : theme.bgSurface,
                    borderColor: active ? theme.borderStrong : theme.borderHairline,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.filterText,
                    { color: active ? theme.textPrimary : theme.textSecondary },
                  ]}
                >
                  {REPORT_TYPE_LABELS[t].many}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {isLoading && !data ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.textSecondary} />
        </View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={[styles.emptyTitle, { color: theme.p1Urgent }]}>Couldn't load board</Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            {error instanceof Error ? error.message : "Check your connection."}
          </Text>
        </View>
      ) : (
        <FlashList
          data={filteredReports}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefetching}
              onRefresh={() => {
                void refetch();
              }}
              tintColor={theme.textSecondary}
            />
          }
          ListEmptyComponent={
            <View style={styles.center}>
              <Ionicons name="checkmark-done-circle-outline" size={38} color={theme.textTertiary} />
              <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>All clear</Text>
              <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                No items match these filters. Tap + or hold the Voice Orb to add one.
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  filtersWrap: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8 },
  filtersRow: { paddingHorizontal: 14, gap: 7 },
  filterChip: {
    height: 30,
    paddingHorizontal: 12,
    borderRadius: RADII.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  filterText: { fontSize: 12, fontWeight: "600" },
  listContent: { padding: 14, paddingBottom: 112 },
  cardSlot: { marginBottom: 10 },
  card: {
    borderRadius: RADII.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 9,
  },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  metaLeft: { flexDirection: "row", alignItems: "center", gap: 7 },
  number: { fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  typeBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  typeText: { fontSize: 11, fontWeight: "600" },
  priorityWrap: { flexDirection: "row", alignItems: "center", gap: 4 },
  priorityText: { fontSize: 11, textTransform: "capitalize" },
  statusBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.pill,
  },
  statusText: { fontSize: 11, fontWeight: "600" },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  cardTitle: { fontSize: 15, fontWeight: "600", lineHeight: 20, letterSpacing: -0.2 },
  cardFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  tagsRow: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 7 },
  projTag: { flexDirection: "row", alignItems: "center", gap: 5, maxWidth: 130 },
  projName: { fontSize: 12, fontWeight: "500" },
  pillTag: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  pillTagText: { fontSize: 11, fontWeight: "600" },
  counters: { flexDirection: "row", alignItems: "center", gap: 8 },
  counter: { flexDirection: "row", alignItems: "center", gap: 3 },
  counterText: { fontSize: 11, fontWeight: "600" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 8 },
  emptyTitle: { fontSize: 16, fontWeight: "600" },
  emptySub: { fontSize: 13, textAlign: "center", lineHeight: 18 },
});
