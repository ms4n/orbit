import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Link, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { reportProjectIds, type ReportProject } from "@orbit/shared";
import { OrbitHeader } from "../../src/components/OrbitHeader";
import { useOrbitMutations, useReports } from "../../src/hooks/useOrbitData";
import { useWorkspace } from "../../src/lib/workspaceContext";
import { useOrbitTheme } from "../../src/theme/ThemeProvider";
import { PROJECT_SWATCHES, RADII } from "../../src/theme/tokens";

export default function ProjectsScreen() {
  const { theme } = useOrbitTheme();
  const { activeTeamId, pinnedProjectIds, togglePinProject, setScreenContext } = useWorkspace();
  const { data, isLoading, isRefetching, refetch } = useReports();
  const { createReportProject } = useOrbitMutations();

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(PROJECT_SWATCHES[0]);

  useFocusEffect(
    useCallback(() => {
      setScreenContext({ activeTeam: activeTeamId ?? undefined });
    }, [activeTeamId, setScreenContext])
  );

  const projects = useMemo(() => {
    const list = (data?.projects ?? []).filter((p) => !activeTeamId || p.teamId === activeTeamId);
    return [...list].sort((a, b) => {
      const ap = pinnedProjectIds.includes(a.id) ? 0 : 1;
      const bp = pinnedProjectIds.includes(b.id) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      return a.name.localeCompare(b.name);
    });
  }, [data?.projects, activeTeamId, pinnedProjectIds]);

  const countsByProject = useMemo(() => {
    const map = new Map<string, { open: number; total: number }>();
    for (const r of data?.reports ?? []) {
      for (const pid of reportProjectIds(r)) {
        const cur = map.get(pid) ?? { open: 0, total: 0 };
        cur.total++;
        if (r.status !== "done") cur.open++;
        map.set(pid, cur);
      }
    }
    return map;
  }, [data?.reports]);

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

  const renderCard = ({ item }: { item: ReportProject }) => {
    const counts = countsByProject.get(item.id) ?? { open: 0, total: 0 };
    const pinned = pinnedProjectIds.includes(item.id);

    return (
      <Link href={`/project/${item.id}`} asChild>
        <Link.AppleZoom>
          <Pressable
            style={({ pressed }) => [
              styles.card,
              {
                backgroundColor: theme.bgSurface,
                borderColor: theme.borderHairline,
                opacity: pressed ? 0.86 : 1,
              },
            ]}
          >
            {/* Matches Orbit's latest 2-column project card style: one flat color dot + unboxed inline visibility & pin icons */}
            <View style={styles.cardTop}>
              <View style={[styles.colorDot, { backgroundColor: item.color }]} />
              <View style={styles.inlineIcons}>
                <Ionicons
                  name="globe-outline"
                  size={15}
                  color={item.isPublic ? theme.statusSuccess : theme.p1Urgent}
                />
                <Pressable
                  hitSlop={8}
                  onPress={(e) => {
                    e.stopPropagation();
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                    togglePinProject(item.id);
                  }}
                >
                  <Ionicons
                    name={pinned ? "pin" : "pin-outline"}
                    size={15}
                    color={pinned ? theme.textPrimary : theme.textTertiary}
                  />
                </Pressable>
              </View>
            </View>

            <Text numberOfLines={2} style={[styles.cardName, { color: theme.textPrimary }]}>
              {item.name}
            </Text>

            <Text style={[styles.cardCount, { color: theme.textSecondary }]}>
              {counts.open} open · {counts.total} total
            </Text>
          </Pressable>
        </Link.AppleZoom>
      </Link>
    );
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.bgCanvas }]}>
      <OrbitHeader
        title="Projects"
        subtitle={`${projects.length} workspaces`}
        onAddPress={() => setCreateOpen(true)}
        addLabel="New project"
      />

      {isLoading && !data ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.textSecondary} />
        </View>
      ) : (
        <FlatList
          data={projects}
          numColumns={2}
          keyExtractor={(item) => item.id}
          renderItem={renderCard}
          columnWrapperStyle={styles.gridRow}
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
              <Ionicons name="grid-outline" size={34} color={theme.textTertiary} />
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                No projects yet. Tap + to create one.
              </Text>
            </View>
          }
        />
      )}

      <Modal visible={createOpen} transparent animationType="slide" onRequestClose={() => setCreateOpen(false)}>
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <Pressable
            style={[styles.scrim, { backgroundColor: theme.bgScrim }]}
            onPress={() => setCreateOpen(false)}
          />
          <View
            style={[
              styles.sheet,
              { backgroundColor: theme.bgSurface, borderColor: theme.borderStrong },
            ]}
          >
            <Text style={[styles.sheetTitle, { color: theme.textPrimary }]}>New Project</Text>
            <TextInput
              autoFocus
              value={name}
              onChangeText={setName}
              placeholder="Project name (e.g. Mobile App)"
              placeholderTextColor={theme.textTertiary}
              style={[
                styles.input,
                {
                  color: theme.textPrimary,
                  backgroundColor: theme.bgCanvas,
                  borderColor: theme.borderHairline,
                },
              ]}
            />
            <View style={styles.swatches}>
              {PROJECT_SWATCHES.map((swatch) => (
                <Pressable
                  key={swatch}
                  onPress={() => setColor(swatch)}
                  style={[
                    styles.swatch,
                    { backgroundColor: swatch },
                    color === swatch && { borderWidth: 2.5, borderColor: theme.textPrimary },
                  ]}
                />
              ))}
            </View>
            <View style={styles.sheetFooter}>
              <Pressable
                onPress={() => setCreateOpen(false)}
                style={[styles.btnSecondary, { borderColor: theme.borderHairline }]}
              >
                <Text style={{ color: theme.textSecondary, fontWeight: "500" }}>Cancel</Text>
              </Pressable>
              <Pressable
                disabled={!name.trim() || createReportProject.isPending}
                onPress={handleCreate}
                style={[
                  styles.btnPrimary,
                  {
                    backgroundColor: theme.accentPrimary,
                    opacity: !name.trim() || createReportProject.isPending ? 0.45 : 1,
                  },
                ]}
              >
                <Text style={{ color: theme.accentContrast, fontWeight: "600" }}>Create</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  listContent: { padding: 14, gap: 10, paddingBottom: 112 },
  gridRow: { gap: 10 },
  card: {
    flex: 1,
    borderRadius: RADII.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    minHeight: 112,
    justifyContent: "space-between",
    gap: 10,
  },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  colorDot: { width: 11, height: 11, borderRadius: 5.5 },
  inlineIcons: { flexDirection: "row", alignItems: "center", gap: 10 },
  cardName: { fontSize: 15, fontWeight: "600", letterSpacing: -0.2 },
  cardCount: { fontSize: 12 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 40, gap: 10 },
  emptyText: { fontSize: 13, textAlign: "center" },
  modalOverlay: { flex: 1, justifyContent: "flex-end" },
  scrim: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  sheet: {
    borderTopLeftRadius: RADII.sheet,
    borderTopRightRadius: RADII.sheet,
    borderTopWidth: 1,
    padding: 18,
    paddingBottom: 32,
    gap: 14,
  },
  sheetTitle: { fontSize: 16, fontWeight: "600" },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.row,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
  },
  swatches: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  swatch: { width: 28, height: 28, borderRadius: 14 },
  sheetFooter: { flexDirection: "row", justifyContent: "flex-end", gap: 10 },
  btnSecondary: {
    paddingHorizontal: 16,
    height: 40,
    borderRadius: RADII.control,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  btnPrimary: {
    paddingHorizontal: 20,
    height: 40,
    borderRadius: RADII.control,
    alignItems: "center",
    justifyContent: "center",
  },
});
