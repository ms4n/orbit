import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { REPORT_STATUS_LABELS, type SimilarReportMatch } from "@orbit/shared";
import { useBootstrap, useReports } from "../hooks/useOrbitData";
import { reportsApi } from "../lib/reportsApi";
import { useWorkspace } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII, statusColor } from "../theme/tokens";

export function SearchSheet() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { theme } = useOrbitTheme();
  const { searchOpen, setSearchOpen } = useWorkspace();
  const { data: bootstrap } = useBootstrap();
  const { data: reportsData } = useReports();

  const [query, setQuery] = useState("");
  const [semantic, setSemantic] = useState<SimilarReportMatch[]>([]);
  const [loadingSemantic, setLoadingSemantic] = useState(false);

  const trimmed = query.trim().toLowerCase();

  useEffect(() => {
    if (!searchOpen || trimmed.length < 3) {
      setSemantic([]);
      setLoadingSemantic(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoadingSemantic(true);
      reportsApi
        .similar(query.trim(), 6, controller.signal)
        .then((res) => setSemantic(res.matches ?? []))
        .catch(() => {})
        .finally(() => setLoadingSemantic(false));
    }, 320);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, searchOpen, trimmed.length]);

  const localReports = useMemo(() => {
    const list = reportsData?.reports ?? [];
    if (!trimmed) return list.slice(0, 6);
    return list
      .filter(
        (r) =>
          r.title.toLowerCase().includes(trimmed) ||
          r.body.toLowerCase().includes(trimmed) ||
          `#${r.number}`.includes(trimmed)
      )
      .slice(0, 10);
  }, [reportsData?.reports, trimmed]);

  const localTasks = useMemo(() => {
    const list = (bootstrap?.tasks ?? []).filter((t) => !t.deletedAt);
    if (!trimmed) return list.filter((t) => t.status === "open").slice(0, 5);
    return list
      .filter(
        (t) =>
          t.title.toLowerCase().includes(trimmed) ||
          (t.description ?? "").toLowerCase().includes(trimmed)
      )
      .slice(0, 10);
  }, [bootstrap?.tasks, trimmed]);

  const localProjects = useMemo(() => {
    const list = reportsData?.projects ?? [];
    if (!trimmed) return [];
    return list.filter((p) => p.name.toLowerCase().includes(trimmed)).slice(0, 6);
  }, [reportsData?.projects, trimmed]);

  const close = () => {
    setSearchOpen(false);
    setQuery("");
  };

  return (
    <Modal visible={searchOpen} animationType="fade" transparent onRequestClose={close}>
      <View
        style={[
          styles.container,
          { backgroundColor: theme.bgCanvas, paddingTop: insets.top + 8 },
        ]}
      >
        <View
          style={[
            styles.searchBar,
            { backgroundColor: theme.bgSurface, borderColor: theme.borderStrong },
          ]}
        >
          <Ionicons name="search" size={18} color={theme.textSecondary} />
          <TextInput
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder="Search reports, #numbers, tasks, projects..."
            placeholderTextColor={theme.textTertiary}
            style={[styles.input, { color: theme.textPrimary }]}
            returnKeyType="search"
          />
          {query ? (
            <Pressable onPress={() => setQuery("")} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={theme.textTertiary} />
            </Pressable>
          ) : null}
          <Pressable onPress={close} style={styles.cancelBtn}>
            <Text style={[styles.cancelText, { color: theme.focusRing }]}>Done</Text>
          </Pressable>
        </View>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.results, { paddingBottom: insets.bottom + 24 }]}
        >
          {localProjects.length > 0 ? (
            <View style={styles.group}>
              <Text style={[styles.groupTitle, { color: theme.textSecondary }]}>Projects</Text>
              {localProjects.map((p) => (
                <Pressable
                  key={p.id}
                  onPress={() => {
                    close();
                    router.push(`/project/${p.id}`);
                  }}
                  style={[
                    styles.row,
                    { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
                  ]}
                >
                  <View style={[styles.dot, { backgroundColor: p.color }]} />
                  <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.textPrimary }]}>
                    {p.name}
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={theme.textTertiary} />
                </Pressable>
              ))}
            </View>
          ) : null}

          <View style={styles.group}>
            <Text style={[styles.groupTitle, { color: theme.textSecondary }]}>
              {trimmed ? "Matching Reports" : "Recent Reports"}
            </Text>
            {localReports.map((r) => (
              <Pressable
                key={r.id}
                onPress={() => {
                  close();
                  router.push(`/report/${r.id}`);
                }}
                style={[
                  styles.row,
                  { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
                ]}
              >
                <Text style={[styles.num, { color: theme.textTertiary }]}>#{r.number}</Text>
                <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.textPrimary }]}>
                  {r.title}
                </Text>
                <View style={[styles.badge, { backgroundColor: theme.bgHover }]}>
                  <Text style={[styles.badgeText, { color: statusColor(r.status, theme) }]}>
                    {REPORT_STATUS_LABELS[r.status]}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>

          {trimmed.length >= 3 ? (
            <View style={styles.group}>
              <View style={styles.groupHeader}>
                <Text style={[styles.groupTitle, { color: theme.textSecondary }]}>
                  Semantic Matches
                </Text>
                {loadingSemantic ? <ActivityIndicator size="small" color={theme.focusRing} /> : null}
              </View>
              {semantic.map((m) => (
                <Pressable
                  key={m.report.id}
                  onPress={() => {
                    close();
                    router.push(`/report/${m.report.id}`);
                  }}
                  style={[
                    styles.row,
                    { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
                  ]}
                >
                  <Text style={[styles.num, { color: theme.focusRing }]}>
                    {Math.round(m.score * 100)}%
                  </Text>
                  <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.textPrimary }]}>
                    #{m.report.number} {m.report.title}
                  </Text>
                </Pressable>
              ))}
              {!loadingSemantic && semantic.length === 0 ? (
                <Text style={[styles.emptyHint, { color: theme.textTertiary }]}>
                  No semantic matches found.
                </Text>
              ) : null}
            </View>
          ) : null}

          <View style={styles.group}>
            <Text style={[styles.groupTitle, { color: theme.textSecondary }]}>Personal Tasks</Text>
            {localTasks.map((t) => (
              <Pressable
                key={t.id}
                onPress={() => {
                  close();
                  router.push(`/task/${t.id}`);
                }}
                style={[
                  styles.row,
                  { backgroundColor: theme.bgSurface, borderColor: theme.borderHairline },
                ]}
              >
                <Ionicons
                  name={t.status === "completed" ? "checkmark-circle" : "ellipse-outline"}
                  size={17}
                  color={t.status === "completed" ? theme.statusSuccess : theme.textSecondary}
                />
                <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.textPrimary }]}>
                  {t.title}
                </Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 14 },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 46,
    borderRadius: RADII.card,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
  input: { flex: 1, fontSize: 15 },
  cancelBtn: { paddingLeft: 6 },
  cancelText: { fontSize: 15, fontWeight: "600" },
  results: { paddingTop: 14, gap: 18 },
  group: { gap: 6 },
  groupHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  groupTitle: { fontSize: 12, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: RADII.row,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: { flex: 1, fontSize: 14, fontWeight: "500" },
  num: { fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  dot: { width: 9, height: 9, borderRadius: 4.5 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: RADII.pill },
  badgeText: { fontSize: 11, fontWeight: "600" },
  emptyHint: { fontSize: 13, paddingVertical: 6 },
});
