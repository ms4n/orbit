import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import {
  REPORT_STATUS_LABELS,
  reportProjectIds,
  type Report,
  type ReportStatus,
  type ReportType,
  type SimilarReportMatch,
  type Task,
} from "@orbit/shared";
import { useBootstrap, useReports } from "../hooks/useOrbitData";
import { api } from "../lib/api";
import { haptics } from "../lib/haptics";
import { TYPE_META } from "../lib/reportMeta";
import { reportsApi } from "../lib/reportsApi";
import { useWorkspace, type PersonalTaskView } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { TYPE, themedColor, type OrbitTheme } from "../theme/tokens";
import { Icon, type IconName } from "./icons/Icon";
import { Badge, BottomSheet, ProjectDot, TeamDot, VisibilityIcon, type BadgeTone } from "./ui";

type PaletteKey = keyof OrbitTheme["palette"];

/** Semantic search: only after a pause in typing; quiet for a minute after a failure. */
const SEMANTIC_DEBOUNCE_MS = 400;
const SEMANTIC_MIN = 4;
const SEMANTIC_LIMIT = 6;
const SEMANTIC_BACKOFF_MS = 60_000;
const SEMANTIC_STRONG_ENOUGH = 3;
const STRONG_MATCH = 0.75;

const LIMITS = { projects: 6, reports: 8, tasks: 8, nav: 8, actions: 7, teams: 6 } as const;
const STATUS_TONE: Record<ReportStatus, BadgeTone> = { new: "accent", in_progress: "waiting", done: "success" };

interface NavEntry {
  key: string;
  label: string;
  keywords: string;
  icon: IconName;
  tint?: PaletteKey;
  go: { view?: PersonalTaskView; tab?: "board" | "projects" };
}

const NAV: NavEntry[] = [
  { key: "inbox", label: "Inbox", keywords: "unsorted capture", icon: "Inbox", tint: "blue", go: { view: "inbox" } },
  { key: "today", label: "Today", keywords: "due now agenda", icon: "SunMedium", tint: "orange", go: { view: "today" } },
  { key: "upcoming", label: "Upcoming", keywords: "scheduled later calendar future", icon: "Calendar", tint: "red", go: { view: "upcoming" } },
  { key: "waiting", label: "Waiting", keywords: "blocked waiting on others", icon: "Clock", tint: "purple", go: { view: "waiting" } },
  { key: "all", label: "All Tasks", keywords: "all everything tasks", icon: "Layers", tint: "indigo", go: { view: "all" } },
  { key: "board", label: "Team Board", keywords: "kanban board team workspace bugs features work items", icon: "Columns3", tint: "blue", go: { tab: "board" } },
  { key: "my-work", label: "My Work", keywords: "assigned to me mine work items", icon: "CheckCircle2", tint: "orange", go: { view: "my-work" } },
  { key: "projects", label: "All Projects", keywords: "report projects directory", icon: "Folder", go: { tab: "projects" } },
  { key: "trash", label: "Trash", keywords: "deleted bin restore", icon: "Trash2", go: { view: "trash" } },
];

interface Field {
  text: string | null | undefined;
  weight?: number;
}

/** Every word of the query must appear somewhere; the best field decides the score. */
function scoreDoc(fields: Field[], tokens: string[]): number {
  if (tokens.length === 0) return 0;
  let total = 0;
  for (const token of tokens) {
    let best = 0;
    for (const f of fields) {
      const hay = (f.text ?? "").toLowerCase();
      if (!hay) continue;
      const at = hay.indexOf(token);
      if (at < 0) continue;
      const weight = f.weight ?? 1;
      const starts = at === 0 || /[\s#/._-]/.test(hay[at - 1]!);
      best = Math.max(best, weight * (starts ? 1 : 0.7));
    }
    if (best === 0) return 0;
    total += best;
  }
  return total / tokens.length;
}

function rank<T>(items: T[], fieldsOf: (item: T) => Field[], tokens: string[], limit: number) {
  return items
    .map((item) => ({ item, score: scoreDoc(fieldsOf(item), tokens) }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

interface Group {
  key: string;
  heading: string;
  best: number;
  rows: React.ReactNode[];
}

/** Command palette: web `CommandPalette` in its phone sheet (85% tall, search on top). */
export function SearchSheet() {
  const router = useRouter();
  const { theme } = useOrbitTheme();
  const {
    searchOpen,
    setSearchOpen,
    activeTeamId,
    setActiveTeamId,
    setTaskView,
    setQuickCaptureOpen,
    openNewReport,
  } = useWorkspace();
  const { data: bootstrap } = useBootstrap();
  const { data: reportsData } = useReports();

  const [query, setQuery] = useState("");
  const [remoteResults, setRemoteResults] = useState<Task[]>([]);
  const [semantic, setSemantic] = useState<{ query: string; status: "loading" | "done"; matches: SimilarReportMatch[] } | null>(
    null
  );
  const cacheRef = useRef(new Map<string, SimilarReportMatch[]>());
  const backoffUntil = useRef(0);

  const trimmed = query.trim();
  const numberMatch = /^#?(\d+)$/.exec(trimmed);
  const number = numberMatch ? Number(numberMatch[1]) : null;
  const tokens = useMemo(
    () => (number !== null ? [] : trimmed.toLowerCase().split(/\s+/).filter(Boolean)),
    [trimmed, number]
  );
  const searching = tokens.length > 0 || number !== null;

  useEffect(() => {
    if (!searchOpen) {
      setQuery("");
      setRemoteResults([]);
      setSemantic(null);
    }
  }, [searchOpen]);

  const tasks = useMemo(() => bootstrap?.tasks ?? [], [bootstrap?.tasks]);
  const taskProjects = useMemo(() => (bootstrap?.projects ?? []).filter((p) => !p.archivedAt), [bootstrap?.projects]);
  const savedViews = bootstrap?.savedViews ?? [];
  const reports = useMemo(() => reportsData?.reports ?? [], [reportsData?.reports]);
  const reportProjects = useMemo(() => reportsData?.projects ?? [], [reportsData?.projects]);
  const teams = reportsData?.teams ?? [];
  const viewerTeamIds = reportsData?.viewer?.teamIds ?? [];

  // Completed and archived tasks come from the server.
  useEffect(() => {
    if (!searchOpen || trimmed.length < 2) {
      setRemoteResults([]);
      return;
    }
    const timer = setTimeout(() => {
      api
        .searchTasks(trimmed)
        .then((res) => {
          const localIds = new Set(tasks.map((t) => t.id));
          setRemoteResults(res.tasks.filter((t) => !localIds.has(t.id)));
        })
        .catch(() => {});
    }, 220);
    return () => clearTimeout(timer);
  }, [searchOpen, trimmed, tasks]);

  const projectById = useMemo(() => new Map(reportProjects.map((p) => [p.id, p])), [reportProjects]);
  const openByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of reports) {
      if (r.status === "done") continue;
      for (const pid of reportProjectIds(r)) map.set(pid, (map.get(pid) ?? 0) + 1);
    }
    return map;
  }, [reports]);

  const reportHits = useMemo(() => {
    if (!searching) return [];
    if (number !== null) return reports.filter((r) => r.number === number).map((item) => ({ item, score: 2 }));
    return rank(
      reports,
      (r) => [
        { text: r.title, weight: 1 },
        { text: `#${r.number}`, weight: 1 },
        { text: reportProjectIds(r).map((id) => projectById.get(id)?.name ?? "").join(" "), weight: 0.6 },
        { text: (r.pages ?? []).map((p) => p.title).join(" "), weight: 0.5 },
        { text: TYPE_META[r.type].one, weight: 0.3 },
        { text: r.body, weight: 0.35 },
      ],
      tokens,
      LIMITS.reports * 2
    );
  }, [searching, number, reports, tokens, projectById]);

  const strongReports = reportHits.filter((h) => h.score >= STRONG_MATCH).length;
  const semanticWanted =
    searchOpen && trimmed.length >= SEMANTIC_MIN && number === null && strongReports < SEMANTIC_STRONG_ENOUGH;

  useEffect(() => {
    if (!semanticWanted) return;
    const key = trimmed.toLowerCase();
    const cached = cacheRef.current.get(key);
    if (cached) {
      setSemantic({ query: trimmed, status: "done", matches: cached });
      return;
    }
    if (Date.now() < backoffUntil.current) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      setSemantic({ query: trimmed, status: "loading", matches: [] });
      reportsApi
        .similar(trimmed, SEMANTIC_LIMIT, ctrl.signal)
        .then(({ matches }) => {
          cacheRef.current.set(key, matches ?? []);
          if (!ctrl.signal.aborted) setSemantic({ query: trimmed, status: "done", matches: matches ?? [] });
        })
        .catch(() => {
          if (ctrl.signal.aborted) return;
          backoffUntil.current = Date.now() + SEMANTIC_BACKOFF_MS;
          setSemantic({ query: trimmed, status: "done", matches: [] });
        });
    }, SEMANTIC_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [semanticWanted, trimmed]);

  const close = () => setSearchOpen(false);
  const run = (fn: () => void) => {
    haptics.light();
    close();
    fn();
  };
  const goView = (view: PersonalTaskView) => {
    setTaskView(view);
    router.navigate("/(tabs)/my-work");
  };

  const palette = (key: PaletteKey) => theme.palette[key];
  const iconSlot = (node: React.ReactNode) => <View style={styles.iconSlot}>{node}</View>;
  const metaText = (label: string) => <Text style={[TYPE.meta, { color: theme.textTertiary }]}>{label}</Text>;

  const reportRow = (r: Report, badge?: "semantic" | "similar") => {
    const meta = TYPE_META[r.type];
    return (
      <Row key={`${badge ?? "report"}:${r.id}`} onPress={() => run(() => router.push(`/report/${r.id}`))}>
        {iconSlot(<Icon name={meta.icon} size={16} color={palette(meta.color)} />)}
        <Text style={[styles.number, { color: theme.textTertiary }]}>#{r.number}</Text>
        <Text numberOfLines={1} style={[styles.label, { color: theme.textPrimary }]}>
          {r.title}
        </Text>
        {badge ? (
          <Badge
            label={badge === "semantic" ? "Semantic" : "Similar"}
            left={<Icon name="Sparkles" size={12} color={theme.textSecondary} />}
          />
        ) : null}
        <Badge tone={STATUS_TONE[r.status]} label={REPORT_STATUS_LABELS[r.status]} />
      </Row>
    );
  };

  const groups: Group[] = [];
  const bestOf = (hits: { score: number }[]) => hits.reduce((m, h) => Math.max(m, h.score), 0);

  // ---- Actions ---------------------------------------------------------------
  const actions: { key: string; label: string; keywords: string; icon: React.ReactNode; onSelect: () => void }[] = [
    {
      key: "new-task",
      label: "New Task",
      keywords: "add create capture todo",
      icon: <Icon name="Plus" size={16} color={theme.accentPrimary} />,
      onSelect: () => run(() => setQuickCaptureOpen(true)),
    },
    ...(["bug", "feature", "task"] as ReportType[]).map((type) => ({
      key: `new-${type}`,
      label: TYPE_META[type].newLabel,
      keywords:
        type === "bug" ? "file report bug broken issue" : type === "feature" ? "request feature idea" : "add create work item task todo team",
      icon: <Icon name={TYPE_META[type].icon} size={16} color={palette(TYPE_META[type].color)} />,
      onSelect: () => run(() => openNewReport(null, { type })),
    })),
    {
      key: "settings",
      label: "Settings, MCP Tokens & Export",
      keywords: "preferences settings mcp tokens export account",
      icon: <Icon name="Settings" size={16} color={theme.textTertiary} />,
      onSelect: () => run(() => router.push("/settings")),
    },
  ];
  const actionHits = searching
    ? rank(actions, (a) => [{ text: a.label }, { text: a.keywords, weight: 0.6 }], tokens, LIMITS.actions)
    : actions.map((item) => ({ item, score: 0 }));
  if (actionHits.length > 0) {
    groups.push({
      key: "actions",
      heading: "Actions",
      best: bestOf(actionHits),
      rows: actionHits.map(({ item: a }) => (
        <Row key={a.key} onPress={a.onSelect}>
          {iconSlot(a.icon)}
          <Text numberOfLines={1} style={[styles.label, { color: theme.textPrimary }]}>
            {a.label}
          </Text>
        </Row>
      )),
    });
  }

  // ---- Projects ----------------------------------------------------------------
  const projectHits = searching
    ? rank(reportProjects, (p) => [{ text: p.name }], tokens, LIMITS.projects)
    : reportProjects
        .slice()
        .sort((a, b) => (openByProject.get(b.id) ?? 0) - (openByProject.get(a.id) ?? 0))
        .slice(0, 5)
        .map((item) => ({ item, score: 0 }));
  if (projectHits.length > 0) {
    groups.push({
      key: "projects",
      heading: "Projects",
      best: bestOf(projectHits),
      rows: projectHits.map(({ item: p }) => {
        const open = openByProject.get(p.id) ?? 0;
        return (
          <Row key={p.id} onPress={() => run(() => router.push(`/project/${p.id}`))}>
            {iconSlot(<ProjectDot color={p.color} size={10} />)}
            <Text numberOfLines={1} style={[styles.label, { color: theme.textPrimary }]}>
              {p.name}
            </Text>
            <VisibilityIcon isPublic={p.isPublic} size={13} />
            {open > 0 ? metaText(`${open} open`) : null}
          </Row>
        );
      }),
    });
  }

  // ---- Reports by type ---------------------------------------------------------
  const typeGroups: { key: string; type: ReportType; heading: string }[] = [
    { key: "bugs", type: "bug", heading: "Bug Reports" },
    { key: "features", type: "feature", heading: "Feature Requests" },
    { key: "work", type: "task", heading: "Work Items" },
  ];
  const shownReportIds = new Set<string>();
  for (const g of typeGroups) {
    const hits = reportHits.filter((h) => h.item.type === g.type).slice(0, LIMITS.reports);
    if (hits.length === 0) continue;
    for (const h of hits) shownReportIds.add(h.item.id);
    groups.push({ key: g.key, heading: g.heading, best: bestOf(hits), rows: hits.map(({ item }) => reportRow(item)) });
  }

  // ---- Teams -------------------------------------------------------------------
  const teamItems: ((typeof teams)[number] | null)[] = teams.length > 0 ? [...teams, null] : [];
  const teamHits = searching
    ? rank(
        teamItems,
        (t) => [{ text: t ? t.name : "All teams" }, { text: "switch team workspace board", weight: 0.4 }],
        tokens,
        LIMITS.teams
      )
    : teamItems.slice(0, LIMITS.teams).map((item) => ({ item, score: 0 }));
  if (teamHits.length > 0) {
    groups.push({
      key: "teams",
      heading: "Teams",
      best: bestOf(teamHits),
      rows: teamHits.map(({ item: t }) => {
        const id = t ? t.id : null;
        return (
          <Row
            key={`team:${id ?? "all"}`}
            onPress={() =>
              run(() => {
                setActiveTeamId(id);
                router.navigate("/(tabs)");
              })
            }
          >
            {iconSlot(t ? <TeamDot color={t.color} /> : <Icon name="Layers" size={16} color={theme.textTertiary} />)}
            <Text numberOfLines={1} style={[styles.label, { color: theme.textPrimary }]}>
              Switch to {t ? t.name : "All teams"}
            </Text>
            {t && !viewerTeamIds.includes(t.id) && t.isPublic ? <Badge label="Public" /> : null}
            {activeTeamId === id ? metaText("Current") : null}
          </Row>
        );
      }),
    });
  }

  // ---- Tasks -------------------------------------------------------------------
  const openTasks = tasks.filter((t) => !t.deletedAt && !t.completedAt);
  const taskProjectById = new Map(taskProjects.map((p) => [p.id, p]));
  const taskHits = searching
    ? rank(
        openTasks,
        (t) => [
          { text: t.title, weight: 1 },
          { text: t.projectId ? taskProjectById.get(t.projectId)?.name : null, weight: 0.5 },
          { text: t.description, weight: 0.35 },
        ],
        tokens,
        LIMITS.tasks
      )
    : openTasks.slice(0, LIMITS.tasks).map((item) => ({ item, score: 0 }));
  const remoteRows = searching ? remoteResults : [];
  if (taskHits.length > 0 || remoteRows.length > 0) {
    groups.push({
      key: "tasks",
      heading: "Tasks",
      best: bestOf(taskHits),
      rows: [
        ...taskHits.map(({ item: t }) => (
          <Row key={t.id} onPress={() => run(() => router.push(`/task/${t.id}`))}>
            {iconSlot(<Icon name="Circle" size={16} color={theme.textTertiary} />)}
            <Text numberOfLines={1} style={[styles.label, { color: theme.textPrimary }]}>
              {t.title}
            </Text>
            {t.status === "waiting" ? <Badge tone="waiting" label="Waiting" /> : null}
          </Row>
        )),
        ...remoteRows.map((t) => (
          <Row key={`done:${t.id}`} onPress={() => run(() => router.push(`/task/${t.id}`))}>
            {iconSlot(<Icon name="CheckCircle2" size={16} color={theme.textTertiary} />)}
            <Text numberOfLines={1} style={[styles.label, { color: theme.textSecondary }]}>
              {t.title}
            </Text>
            <Badge tone="success" label="Completed" />
          </Row>
        )),
      ],
    });
  }

  // ---- Views & navigation ------------------------------------------------------
  type NavItem =
    | { kind: "nav"; nav: NavEntry }
    | { kind: "view"; id: string; name: string; color: string }
    | { kind: "task-project"; id: string; name: string; color: string };
  const navItems: NavItem[] = [
    ...NAV.map((nav) => ({ kind: "nav" as const, nav })),
    ...savedViews.map((v) => ({ kind: "view" as const, id: v.id, name: v.name, color: v.color })),
    ...taskProjects.map((p) => ({ kind: "task-project" as const, id: p.id, name: p.name, color: p.color })),
  ];
  const navHits = searching
    ? rank(
        navItems,
        (i) =>
          i.kind === "nav"
            ? [{ text: i.nav.label }, { text: i.nav.keywords, weight: 0.6 }]
            : [{ text: i.name }, { text: i.kind === "view" ? "smart view" : "task project list", weight: 0.4 }],
        tokens,
        LIMITS.nav
      )
    : navItems.map((item) => ({ item, score: 0 }));
  if (navHits.length > 0) {
    groups.push({
      key: "nav",
      heading: "Views & Navigation",
      best: bestOf(navHits),
      rows: navHits.map(({ item }) => {
        if (item.kind === "nav") {
          const { nav } = item;
          return (
            <Row
              key={nav.key}
              onPress={() =>
                run(() => {
                  if (nav.go.view) goView(nav.go.view);
                  else router.navigate(nav.go.tab === "projects" ? "/(tabs)/projects" : "/(tabs)");
                })
              }
            >
              {iconSlot(<Icon name={nav.icon} size={16} color={nav.tint ? palette(nav.tint) : theme.textTertiary} />)}
              <Text numberOfLines={1} style={[styles.label, { color: theme.textPrimary }]}>
                {nav.label}
              </Text>
            </Row>
          );
        }
        const isView = item.kind === "view";
        return (
          <Row key={`${item.kind}:${item.id}`} onPress={() => run(() => goView(isView ? `view:${item.id}` : `project:${item.id}`))}>
            {iconSlot(
              isView ? (
                <Icon name="Filter" size={16} color={themedColor(item.color, theme)} />
              ) : (
                <ProjectDot color={item.color} />
              )
            )}
            <Text numberOfLines={1} style={[styles.label, { color: theme.textPrimary }]}>
              {item.name}
            </Text>
            {metaText(isView ? "Smart View" : "Task project")}
          </Row>
        );
      }),
    });
  }

  // With a query, the group holding the best hit comes first (an exact #18 tops everything).
  const DEFAULT_ORDER = ["actions", "teams", "nav", "projects", "bugs", "features", "work", "tasks"];
  const QUERY_ORDER = ["projects", "bugs", "features", "work", "tasks", "teams", "nav", "actions"];
  const ordered = searching
    ? [...groups].sort((a, b) => b.best - a.best || QUERY_ORDER.indexOf(a.key) - QUERY_ORDER.indexOf(b.key))
    : [...groups].sort((a, b) => DEFAULT_ORDER.indexOf(a.key) - DEFAULT_ORDER.indexOf(b.key));

  const semanticForQuery = semantic && semantic.query === trimmed ? semantic : null;
  const semanticLoading = semanticForQuery?.status === "loading";
  const reportById = new Map(reports.map((r) => [r.id, r]));
  const semanticHits = (semanticForQuery?.status === "done" ? semanticForQuery.matches : [])
    .filter((m) => !shownReportIds.has(m.report.id))
    .map((m) => ({ match: m, report: reportById.get(m.report.id) ?? m.report }));

  return (
    <BottomSheet open={searchOpen} onClose={close} label="Command Palette" heightPct={0.85} scroll={false}>
      <View style={[styles.searchRow, { borderBottomColor: theme.borderHairline }]}>
        <Icon name="Search" size={16} color={theme.textTertiary} />
        <TextInput
          autoFocus
          value={query}
          onChangeText={setQuery}
          placeholder="Search teams, projects, work, #number, tasks..."
          placeholderTextColor={theme.textTertiary}
          selectionColor={theme.focusRing}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
          style={[styles.input, { color: theme.textPrimary }]}
        />
        {semanticLoading ? <ActivityIndicator size="small" color={theme.textTertiary} /> : null}
      </View>

      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        {ordered.length === 0 && semanticHits.length === 0 ? (
          <Text style={[styles.empty, { color: theme.textTertiary }]}>
            {semanticLoading ? "Searching semantically..." : "No matches. Try other words, or a #number."}
          </Text>
        ) : null}

        {ordered.map((g) => (
          <View key={g.key} style={styles.group}>
            <Text style={[styles.heading, { color: theme.textTertiary }]}>{g.heading}</Text>
            {g.rows}
          </View>
        ))}

        {semanticHits.length > 0 ? (
          <View style={styles.group}>
            <Text style={[styles.heading, { color: theme.textTertiary }]}>Semantic Matches</Text>
            {semanticHits.map(({ match, report }) =>
              reportRow(report, match.matchType === "semantic" ? "semantic" : "similar")
            )}
          </View>
        ) : null}

        {semanticLoading && ordered.length > 0 ? (
          <View style={styles.searchingRow}>
            <ActivityIndicator size="small" color={theme.textTertiary} />
            <Text style={[TYPE.meta, { color: theme.textTertiary }]}>Searching semantically...</Text>
          </View>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
}

/** Palette item: 44 tall, 12 gap, 10 inset, 8 radius, 15px label. */
function Row({ children, onPress }: { children: React.ReactNode; onPress: () => void }) {
  const { theme } = useOrbitTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.bgActive }]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 18,
    paddingTop: 4,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  input: { flex: 1, fontSize: 15, paddingVertical: 4 },
  list: { flex: 1 },
  listContent: { paddingHorizontal: 8, paddingTop: 4, paddingBottom: 8 },
  group: { marginBottom: 8 },
  heading: {
    fontSize: 11.5,
    fontWeight: "500",
    letterSpacing: 0.1,
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 6,
  },
  row: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  iconSlot: { width: 16, height: 16, alignItems: "center", justifyContent: "center" },
  number: { fontSize: 12.5, fontVariant: ["tabular-nums"] },
  label: { flex: 1, minWidth: 0, fontSize: 15, letterSpacing: -0.07 },
  empty: { fontSize: 13, textAlign: "center", paddingVertical: 32 },
  searchingRow: { height: 36, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, marginTop: 4 },
});
