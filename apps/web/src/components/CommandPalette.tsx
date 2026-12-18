import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Command } from "cmdk";
import {
  Bug,
  Calendar,
  Columns3,
  CheckCircle2,
  Circle,
  Clock,
  Filter,
  Folder,
  Globe,
  Inbox,
  Layers,
  Lightbulb,
  ListChecks,
  Loader2,
  Moon,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  SunMedium,
  Trash2,
  type IconComponent,
} from "./ui/Icon";
import {
  REPORT_STATUS_LABELS,
  REPORT_TYPE_LABELS,
  reportProjectIds,
  type Project,
  type Report,
  type ReportProject,
  type ReportStatus,
  type ReportType,
  type SavedView,
  type SimilarReportMatch,
  type Task,
} from "@orbit/shared";
import { api } from "../lib/api";
import { reportsApi } from "../lib/reportsApi";
import { Badge, Kbd, ProjectDot, SpotlightDialog, type BadgeTone } from "./ui";
import type { ActiveRoute, TeamNavItem } from "./Sidebar";
import { TYPE_META } from "./reportTypeMeta";
import { TeamDot } from "./TeamSwitcher";
import { cssColor, paletteVar, type PaletteKey } from "../lib/colors";
import {
  STRONG_MATCH,
  fuzzyRank,
  parseQuery,
  prepareDoc,
  type PreparedDoc,
  type PreparedQuery,
} from "../lib/fuzzySearch";
import type { ProjectActivity } from "../lib/reportProjectRanking";

const GROUP_CLASS = [
  "[&:not(:first-child)]:mt-2",
  "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1.5",
  "[&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:tracking-[0.01em]",
  "[&_[cmdk-group-heading]]:text-[var(--text-tertiary)] [&_[cmdk-group-heading]]:select-none",
].join(" ");

const ITEM_CLASS =
  "flex items-center gap-3 h-9 max-md:h-11 px-2.5 rounded-[8px] text-[13.5px] max-md:text-[15px] font-normal tracking-[-0.005em] text-[var(--text-primary)] aria-selected:bg-[var(--bg-active)] cursor-pointer select-none";

const ICON_CLASS = "w-4 h-4 shrink-0 text-[var(--text-tertiary)]";

/** Semantic search: only after a pause in typing, and never more often than the server allows. */
const SEMANTIC_DEBOUNCE_MS = 400;
const SEMANTIC_MIN_AUTO = 4;
const SEMANTIC_MIN_MANUAL = 3;
const SEMANTIC_LIMIT = 6;
/** After a failure (offline, 429, no OpenAI key), stay quiet this long. */
const SEMANTIC_BACKOFF_MS = 60_000;
/** Fewer strong local report hits than this and semantic search runs by itself. */
const SEMANTIC_STRONG_ENOUGH = 3;

const LIMITS = { projects: 6, reports: 8, tasks: 8, nav: 8, actions: 7, teams: 6 } as const;

const STATUS_TONE: Record<ReportStatus, BadgeTone> = { new: "accent", in_progress: "waiting", done: "success" };
const TYPE_ICON: Record<ReportType, { icon: IconComponent; tint: PaletteKey }> = TYPE_META;

interface CommandPaletteProps {
  open: boolean;
  tasks: Task[];
  projects: Project[];
  savedViews: SavedView[];
  /** Every item (bugs, features and work items), for #number, title, body and tab search. */
  reports: Report[];
  /** Visible team workspaces, for "Switch to <Team>". */
  teams?: TeamNavItem[];
  /** The board's workspace now (a team key or "all"). */
  activeTeam?: string;
  onSwitchTeam?: (key: string) => void;
  /** Report projects, best first (the sidebar's ranking). */
  reportProjects: ReportProject[];
  reportActivity: ReadonlyMap<string, ProjectActivity>;
  theme: "light" | "dark";
  onClose: () => void;
  onSelectRoute: (route: ActiveRoute) => void;
  onSelectTask: (id: string) => void;
  /** Goes to the report's board (or its open project workspace) and opens it. */
  onOpenReport: (report: Report) => void;
  onQuickCapture: () => void;
  onNewReport: (type: ReportType) => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenViewBuilder: () => void;
}

interface Entry {
  key: string;
  score: number;
  node: ReactNode;
}

interface Group {
  key: string;
  heading: string;
  entries: Entry[];
}

interface NavEntry {
  key: string;
  label: string;
  keywords: string;
  icon: IconComponent;
  tint?: PaletteKey;
  route: ActiveRoute;
}

const NAV: NavEntry[] = [
  { key: "inbox", label: "Inbox", keywords: "unsorted capture", icon: Inbox, tint: "blue", route: { kind: "inbox" } },
  { key: "today", label: "Today", keywords: "due now agenda", icon: SunMedium, tint: "orange", route: { kind: "today" } },
  { key: "upcoming", label: "Upcoming", keywords: "scheduled later calendar future", icon: Calendar, tint: "red", route: { kind: "upcoming" } },
  { key: "waiting", label: "Waiting", keywords: "blocked waiting on others", icon: Clock, tint: "purple", route: { kind: "waiting" } },
  { key: "all", label: "All Tasks", keywords: "all everything tasks", icon: Layers, tint: "indigo", route: { kind: "all" } },
  { key: "board", label: "Team Board", keywords: "kanban board team workspace bugs features work items", icon: Columns3, tint: "blue", route: { kind: "board" } },
  { key: "my-work", label: "My Work", keywords: "assigned to me mine work items", icon: CheckCircle2, tint: "orange", route: { kind: "my-work" } },
  { key: "roadmap", label: "Roadmap", keywords: "in the works public board", icon: Globe, tint: "teal", route: { kind: "roadmap" } },
  { key: "projects", label: "All Projects", keywords: "report projects directory", icon: Folder, route: { kind: "report-projects" } },
  { key: "trash", label: "Trash", keywords: "deleted bin restore", icon: Trash2, route: { kind: "trash" } },
];

/** Typo-tolerant local search first; a semantic pass over reports when it comes up short. */
export function CommandPalette({
  open,
  tasks,
  projects,
  savedViews,
  reports,
  teams = [],
  activeTeam,
  onSwitchTeam,
  reportProjects,
  reportActivity,
  theme,
  onClose,
  onSelectRoute,
  onSelectTask,
  onOpenReport,
  onQuickCapture,
  onNewReport,
  onToggleTheme,
  onOpenSettings,
  onOpenViewBuilder,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [remoteResults, setRemoteResults] = useState<Task[]>([]);
  // Not deferred: cmdk selects the first row as the query changes, so the rows must change in the same render.
  const trimmed = query.trim();
  const parsed = useMemo(() => parseQuery(trimmed), [trimmed]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setRemoteResults([]);
      setSemantic(null);
      setManualFor(null);
    }
  }, [open]);

  // Debounced /api/v1/search fallback for completed/archived tasks
  useEffect(() => {
    if (!open || trimmed.length < 2) {
      setRemoteResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.searchTasks(trimmed);
        const localIds = new Set(tasks.map((t) => t.id));
        setRemoteResults(res.tasks.filter((t) => !localIds.has(t.id)));
      } catch {
        // Offline or network error
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [open, trimmed, tasks]);

  const run = (fn: () => void) => {
    onClose();
    fn();
  };

  // ---- Indexes: normalized once per data change, only while open ----------
  const projectById = useMemo(() => new Map(reportProjects.map((p) => [p.id, p])), [reportProjects]);
  const taskProjectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const reportIndex = useMemo(() => {
    if (!open) return [];
    return reports.map((r) => ({
      item: r,
      doc: prepareDoc({
        number: r.number,
        fields: [
          { text: r.title, weight: 1 },
          { text: reportProjectIds(r).map((id) => projectById.get(id)?.name ?? "").join(" "), weight: 0.6 },
          { text: (r.pages ?? []).map((p) => p.title).join(" "), weight: 0.5 },
          { text: REPORT_TYPE_LABELS[r.type].one, weight: 0.3, fuzzy: false },
          { text: r.body, weight: 0.35, fuzzy: false },
        ],
      }),
    }));
  }, [open, reports, projectById]);

  const projectIndex = useMemo(
    () => (open ? reportProjects.map((p) => ({ item: p, doc: prepareDoc({ fields: [{ text: p.name }] }) })) : []),
    [open, reportProjects]
  );

  const taskIndex = useMemo(() => {
    if (!open) return [];
    return tasks
      .filter((t) => !t.deletedAt && !t.completedAt)
      .map((t) => ({
        item: t,
        doc: prepareDoc({
          fields: [
            { text: t.title, weight: 1 },
            { text: t.projectId ? taskProjectById.get(t.projectId)?.name : null, weight: 0.5 },
            { text: t.description, weight: 0.35, fuzzy: false },
          ],
        }),
      }));
  }, [open, tasks, taskProjectById]);

  type NavItem =
    | { kind: "nav"; nav: NavEntry }
    | { kind: "view"; view: SavedView }
    | { kind: "task-project"; project: Project };
  const navIndex = useMemo(() => {
    if (!open) return [];
    const items: Array<{ item: NavItem; doc: PreparedDoc }> = NAV.map((nav) => ({
      item: { kind: "nav" as const, nav },
      doc: prepareDoc({ fields: [{ text: nav.label }, { text: nav.keywords, weight: 0.6 }] }),
    }));
    for (const view of savedViews) {
      items.push({
        item: { kind: "view", view },
        doc: prepareDoc({ fields: [{ text: view.name }, { text: "smart view", weight: 0.5 }] }),
      });
    }
    for (const project of projects) {
      items.push({
        item: { kind: "task-project", project },
        doc: prepareDoc({ fields: [{ text: project.name }, { text: "task project list", weight: 0.4 }] }),
      });
    }
    return items;
  }, [open, savedViews, projects]);

  interface ActionItem {
    key: string;
    label: string;
    keywords: string;
    icon: ReactNode;
    kbd?: string;
    onSelect: () => void;
  }
  const actions: ActionItem[] = [
    {
      key: "new-task",
      label: "New Task",
      keywords: "add create capture todo",
      icon: <Plus className="w-4 h-4 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.75} />,
      kbd: "N",
      onSelect: () => run(onQuickCapture),
    },
    {
      key: "new-bug",
      label: "New Bug Report",
      keywords: "file report bug broken issue",
      icon: <Bug className="w-4 h-4 shrink-0" strokeWidth={1.75} style={{ color: paletteVar("red") }} />,
      onSelect: () => run(() => onNewReport("bug")),
    },
    {
      key: "new-feature",
      label: "New Feature Request",
      keywords: "request feature idea",
      icon: <Lightbulb className="w-4 h-4 shrink-0" strokeWidth={1.75} style={{ color: paletteVar("yellow") }} />,
      onSelect: () => run(() => onNewReport("feature")),
    },
    {
      key: "new-work",
      label: "New Work Item",
      keywords: "add create work item task todo team",
      icon: <ListChecks className="w-4 h-4 shrink-0" strokeWidth={1.75} style={{ color: paletteVar("blue") }} />,
      onSelect: () => run(() => onNewReport("task")),
    },
    {
      key: "new-view",
      label: "Create Custom Smart View",
      keywords: "smart views filter saved new",
      icon: <Filter className={ICON_CLASS} strokeWidth={1.75} />,
      onSelect: () => run(onOpenViewBuilder),
    },
    {
      key: "theme",
      label: `Switch to ${theme === "light" ? "Dark" : "Light"} Theme`,
      keywords: "theme appearance dark light mode",
      icon:
        theme === "light" ? (
          <Moon className={ICON_CLASS} strokeWidth={1.75} />
        ) : (
          <Sun className={ICON_CLASS} strokeWidth={1.75} />
        ),
      onSelect: () => run(onToggleTheme),
    },
    {
      key: "settings",
      label: "Settings, MCP Tokens & Export",
      keywords: "preferences settings mcp tokens export account",
      icon: <Settings className={ICON_CLASS} strokeWidth={1.75} />,
      onSelect: () => run(onOpenSettings),
    },
  ];

  // ---- Local results --------------------------------------------------------
  const searching = parsed.tokens.length > 0 || parsed.number !== null;
  const rank = <T,>(index: Array<{ item: T; doc: PreparedDoc }>, limit: number, q: PreparedQuery = parsed) =>
    fuzzyRank(index, q, { limit });

  const projectHits = useMemo(
    () => (searching ? rank(projectIndex, LIMITS.projects) : projectIndex.slice(0, 5).map(({ item }) => ({ item, score: 0 }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searching, projectIndex, parsed]
  );
  const reportHits = useMemo(
    () => (searching ? fuzzyRank(reportIndex, parsed, { limit: LIMITS.reports * 2 }) : []),
    [searching, reportIndex, parsed]
  );
  const bugHits = reportHits.filter((h) => h.item.type === "bug").slice(0, LIMITS.reports);
  const featureHits = reportHits.filter((h) => h.item.type === "feature").slice(0, LIMITS.reports);
  const workHits = reportHits.filter((h) => h.item.type === "task").slice(0, LIMITS.reports);

  // ---- Team switching: "Switch to <Team>" ------------------------------------
  const teamIndex = useMemo(
    () =>
      open && onSwitchTeam
        ? [
            ...teams.map((t) => ({ item: t as TeamNavItem | null, doc: prepareDoc({ fields: [{ text: t.name }, { text: "switch team workspace board", weight: 0.4 }] }) })),
            { item: null, doc: prepareDoc({ fields: [{ text: "All teams" }, { text: "switch team workspace board every", weight: 0.4 }] }) },
          ]
        : [],
    [open, teams, onSwitchTeam]
  );
  const teamHits = useMemo(
    () =>
      searching
        ? rank(teamIndex, LIMITS.teams)
        : teamIndex.slice(0, LIMITS.teams).map(({ item }) => ({ item, score: 0 })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searching, teamIndex, parsed]
  );
  const taskHits = useMemo(
    () => (searching ? rank(taskIndex, LIMITS.tasks) : taskIndex.slice(0, LIMITS.tasks).map(({ item }) => ({ item, score: 0 }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searching, taskIndex, parsed]
  );
  const navHits = useMemo(
    () => (searching ? rank(navIndex, LIMITS.nav) : navIndex.map(({ item }) => ({ item, score: 0 }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searching, navIndex, parsed]
  );
  const actionHits = useMemo(() => {
    const index = actions.map((a) => ({ item: a, doc: prepareDoc({ fields: [{ text: a.label }, { text: a.keywords, weight: 0.6 }] }) }));
    return searching ? rank(index, LIMITS.actions) : index.map(({ item }) => ({ item, score: 0 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, parsed, theme]);

  // ---- Tier 2: semantic search over reports --------------------------------
  const strongReports = reportHits.filter((h) => h.score >= STRONG_MATCH).length;
  const [semantic, setSemantic] = useState<{ query: string; status: "loading" | "done"; matches: SimilarReportMatch[] } | null>(null);
  const [manualFor, setManualFor] = useState<string | null>(null);
  const cacheRef = useRef(new Map<string, SimilarReportMatch[]>());
  const backoffUntil = useRef(0);
  const autoSemantic =
    trimmed.length >= SEMANTIC_MIN_AUTO && parsed.number === null && strongReports < SEMANTIC_STRONG_ENOUGH;
  const manualSemantic = manualFor !== null && manualFor === trimmed && trimmed.length >= SEMANTIC_MIN_MANUAL;
  const semanticWanted = open && (autoSemantic || manualSemantic);

  useEffect(() => {
    if (!semanticWanted) return;
    const key = trimmed.toLowerCase();
    const cached = cacheRef.current.get(key);
    if (cached) {
      setSemantic({ query: trimmed, status: "done", matches: cached });
      return;
    }
    // Offline or recently refused (429, no OpenAI): the local results stand on their own.
    if (!navigator.onLine || Date.now() < backoffUntil.current) return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(
      async () => {
        setSemantic({ query: trimmed, status: "loading", matches: [] });
        try {
          const { matches } = await reportsApi.similar(trimmed, SEMANTIC_LIMIT, ctrl.signal);
          cacheRef.current.set(key, matches);
          if (!ctrl.signal.aborted) setSemantic({ query: trimmed, status: "done", matches });
        } catch {
          if (ctrl.signal.aborted) return;
          backoffUntil.current = Date.now() + SEMANTIC_BACKOFF_MS;
          setSemantic({ query: trimmed, status: "done", matches: [] });
        }
      },
      manualSemantic ? 0 : SEMANTIC_DEBOUNCE_MS
    );
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [semanticWanted, manualSemantic, trimmed]);

  const semanticForQuery = semantic && semantic.query === trimmed ? semantic : null;
  const shownReportIds = new Set([...bugHits, ...featureHits, ...workHits].map((h) => h.item.id));
  const reportById = useMemo(() => new Map(reports.map((r) => [r.id, r])), [reports]);
  const semanticHits = (semanticForQuery?.status === "done" ? semanticForQuery.matches : [])
    .filter((m) => !shownReportIds.has(m.report.id))
    .map((m) => ({ match: m, report: reportById.get(m.report.id) ?? m.report }));
  const semanticLoading = semanticForQuery?.status === "loading";
  const offerSemantic =
    trimmed.length >= SEMANTIC_MIN_MANUAL && parsed.number === null && !semanticWanted && !semanticForQuery;

  // ---- Rows -----------------------------------------------------------------
  const reportRow = (r: Report, badge?: "semantic" | "similar") => {
    const { icon: Icon, tint } = TYPE_ICON[r.type];
    const project = projectById.get(reportProjectIds(r)[0] ?? "");
    return (
      <Command.Item
        key={`${badge ?? "report"}:${r.id}`}
        value={`${badge ?? "report"}:${r.id}`}
        onSelect={() => run(() => onOpenReport(r))}
        className={ITEM_CLASS}
      >
        <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} style={{ color: paletteVar(tint) }} />
        <span className="shrink-0 tabular-nums text-[12.5px] text-[var(--text-tertiary)]">#{r.number}</span>
        <span className="flex-1 min-w-0 truncate">{r.title}</span>
        {project && (
          <span
            className="max-sm:hidden shrink-0 max-w-[140px] inline-flex items-center gap-1 h-5 px-1.5 rounded-full text-[11px] font-medium"
            style={{ color: cssColor(project.color), backgroundColor: `color-mix(in srgb, ${cssColor(project.color)} 12%, transparent)` }}
          >
            <span aria-hidden className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: cssColor(project.color) }} />
            <span className="truncate">{project.name}</span>
          </span>
        )}
        {badge && (
          <Badge tone="neutral" className="shrink-0" title={badge === "semantic" ? "Close in meaning" : "Similar wording"}>
            <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden />
            {badge === "semantic" ? "Semantic" : "Similar"}
          </Badge>
        )}
        <Badge tone={STATUS_TONE[r.status]} className="shrink-0">
          {REPORT_STATUS_LABELS[r.status]}
        </Badge>
      </Command.Item>
    );
  };

  const groups: Group[] = [];
  const best = (hits: Array<{ score: number }>) => hits.reduce((m, h) => Math.max(m, h.score), 0);

  if (actionHits.length > 0) {
    groups.push({
      key: "actions",
      heading: "Actions",
      entries: actionHits.map(({ item: a, score }) => ({
        key: a.key,
        score,
        node: (
          <Command.Item
            key={a.key}
            value={`action:${a.key}`}
            onSelect={a.onSelect}
            className={a.kbd ? `${ITEM_CLASS} justify-between` : ITEM_CLASS}
          >
            {a.kbd ? (
              <>
                <span className="flex items-center gap-3">
                  {a.icon}
                  {a.label}
                </span>
                <Kbd>{a.kbd}</Kbd>
              </>
            ) : (
              <>
                {a.icon}
                {a.label}
              </>
            )}
          </Command.Item>
        ),
      })),
    });
  }

  if (projectHits.length > 0) {
    groups.push({
      key: "projects",
      heading: "Projects",
      entries: projectHits.map(({ item: p, score }) => {
        const open = reportActivity.get(p.id)?.open ?? 0;
        return {
          key: p.id,
          score,
          node: (
            <Command.Item
              key={p.id}
              value={`project:${p.id}`}
              onSelect={() => run(() => onSelectRoute({ kind: "report-project", projectId: p.id }))}
              className={ITEM_CLASS}
            >
              <span className="w-4 h-4 shrink-0 flex items-center justify-center">
                <ProjectDot color={p.color} className="w-2.5 h-2.5" />
              </span>
              <span className="flex-1 min-w-0 truncate">{p.name}</span>
              {p.isPublic && <Globe className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} aria-label="Public" />}
              {open > 0 && <span className="shrink-0 orbit-meta text-[var(--text-tertiary)] tabular-nums">{open} open</span>}
            </Command.Item>
          ),
        };
      }),
    });
  }

  if (bugHits.length > 0) {
    groups.push({
      key: "bugs",
      heading: "Bug Reports",
      entries: bugHits.map(({ item, score }) => ({ key: item.id, score, node: reportRow(item) })),
    });
  }
  if (featureHits.length > 0) {
    groups.push({
      key: "features",
      heading: "Feature Requests",
      entries: featureHits.map(({ item, score }) => ({ key: item.id, score, node: reportRow(item) })),
    });
  }
  if (workHits.length > 0) {
    groups.push({
      key: "work",
      heading: "Work Items",
      entries: workHits.map(({ item, score }) => ({ key: item.id, score, node: reportRow(item) })),
    });
  }
  if (teamHits.length > 0 && onSwitchTeam) {
    groups.push({
      key: "teams",
      heading: "Teams",
      entries: teamHits.map(({ item: t, score }) => {
        const key = t ? t.key : "all";
        const current = activeTeam === key;
        return {
          key: `team:${key}`,
          score,
          node: (
            <Command.Item key={`team:${key}`} value={`team:${key}`} onSelect={() => run(() => onSwitchTeam(key))} className={ITEM_CLASS}>
              <span className="w-4 h-4 shrink-0 flex items-center justify-center">
                {t ? <TeamDot color={t.color} /> : <Layers className={ICON_CLASS} strokeWidth={1.75} />}
              </span>
              <span className="flex-1 min-w-0 truncate">Switch to {t ? t.name : "All teams"}</span>
              {t && !t.mine && t.isPublic && <Badge tone="neutral" className="shrink-0">Public</Badge>}
              {current && <span className="shrink-0 orbit-meta text-[var(--text-tertiary)]">Current</span>}
            </Command.Item>
          ),
        };
      }),
    });
  }

  const remoteRows = searching ? remoteResults : [];
  if (taskHits.length > 0 || remoteRows.length > 0) {
    groups.push({
      key: "tasks",
      heading: "Tasks",
      entries: [
        ...taskHits.map(({ item: t, score }) => ({
          key: t.id,
          score,
          node: (
            <Command.Item
              key={t.id}
              value={`task:${t.id}`}
              onSelect={() => run(() => onSelectTask(t.id))}
              className={`${ITEM_CLASS} justify-between`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Circle className={ICON_CLASS} strokeWidth={1.75} />
                <span className="truncate">{t.title}</span>
              </span>
              {t.status === "waiting" && <Badge tone="waiting">Waiting</Badge>}
            </Command.Item>
          ),
        })),
        ...remoteRows.map((t) => ({
          key: `done:${t.id}`,
          score: 0,
          node: (
            <Command.Item
              key={`done:${t.id}`}
              value={`done-task:${t.id}`}
              onSelect={() => run(() => onSelectTask(t.id))}
              className={`${ITEM_CLASS} justify-between !text-[var(--text-secondary)]`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <CheckCircle2 className={ICON_CLASS} strokeWidth={1.75} />
                <span className="truncate">{t.title}</span>
              </span>
              <Badge tone="success">Completed</Badge>
            </Command.Item>
          ),
        })),
      ],
    });
  }

  if (navHits.length > 0) {
    groups.push({
      key: "nav",
      heading: "Views & Navigation",
      entries: navHits.map(({ item, score }) => {
        if (item.kind === "nav") {
          const { nav } = item;
          return {
            key: nav.key,
            score,
            node: (
              <Command.Item
                key={nav.key}
                value={`nav:${nav.key}`}
                onSelect={() => run(() => onSelectRoute(nav.route))}
                className={ITEM_CLASS}
              >
                <nav.icon
                  className={ICON_CLASS}
                  strokeWidth={1.75}
                  style={nav.tint ? { color: paletteVar(nav.tint) } : undefined}
                />
                {nav.label}
              </Command.Item>
            ),
          };
        }
        if (item.kind === "view") {
          const v = item.view;
          return {
            key: v.id,
            score,
            node: (
              <Command.Item
                key={v.id}
                value={`view:${v.id}`}
                onSelect={() => run(() => onSelectRoute({ kind: "saved-view", viewId: v.id }))}
                className={ITEM_CLASS}
              >
                <Filter className="w-4 h-4 shrink-0" style={{ color: cssColor(v.color) }} strokeWidth={1.75} />
                <span className="flex-1 min-w-0 truncate">{v.name}</span>
                <span className="shrink-0 orbit-meta text-[var(--text-tertiary)]">Smart View</span>
              </Command.Item>
            ),
          };
        }
        const p = item.project;
        return {
          key: p.id,
          score,
          node: (
            <Command.Item
              key={p.id}
              value={`task-project:${p.id}`}
              onSelect={() => run(() => onSelectRoute({ kind: "project", projectId: p.id }))}
              className={ITEM_CLASS}
            >
              <span className="w-4 h-4 shrink-0 flex items-center justify-center">
                <ProjectDot color={p.color} />
              </span>
              <span className="flex-1 min-w-0 truncate">{p.name}</span>
              <span className="shrink-0 orbit-meta text-[var(--text-tertiary)]">Task project</span>
            </Command.Item>
          ),
        };
      }),
    });
  }

  // With a query, the group holding the best hit comes first (an exact #18 tops everything).
  const DEFAULT_ORDER = ["actions", "teams", "nav", "projects", "bugs", "features", "work", "tasks"];
  const QUERY_ORDER = ["projects", "bugs", "features", "work", "tasks", "teams", "nav", "actions"];
  const ordered = searching
    ? [...groups].sort(
        (a, b) => best(b.entries) - best(a.entries) || QUERY_ORDER.indexOf(a.key) - QUERY_ORDER.indexOf(b.key)
      )
    : [...groups].sort((a, b) => DEFAULT_ORDER.indexOf(a.key) - DEFAULT_ORDER.indexOf(b.key));

  return (
    <SpotlightDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Command Palette"
      sheetClassName="h-[min(85dvh,calc(100dvh-env(safe-area-inset-top)-12px))]"
    >
      {/* Phones: the sheet keeps one height; the search stays on top and the results scroll. */}
      <Command className="w-full max-md:flex-1 max-md:min-h-0 max-md:flex max-md:flex-col" label="Command Palette" shouldFilter={false} loop>
        <div
          className="shrink-0 flex items-center gap-3 px-[18px] py-3 max-md:pt-1"
          style={{ borderBottom: "1px solid var(--border-hairline)" }}
        >
          <Search className="w-4 h-4 text-[var(--text-tertiary)] shrink-0" strokeWidth={1.75} />
          <Command.Input
            value={query}
            onValueChange={(v) => {
              setQuery(v);
              setManualFor(null);
            }}
            placeholder="Search teams, projects, work, #number, tasks..."
            className="w-full bg-transparent text-[14.5px] max-md:text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
          />
          {semanticLoading ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin text-[var(--text-tertiary)]" strokeWidth={1.75} aria-hidden />
          ) : (
            <span className="max-md:hidden">
              <Kbd>Esc</Kbd>
            </span>
          )}
        </div>

        <Command.List className="max-h-[min(440px,60dvh)] max-md:max-h-none max-md:flex-1 max-md:min-h-0 overflow-y-auto overscroll-contain px-2 pt-1 pb-2 scroll-py-2">
          <Command.Empty className="py-8 text-center text-[13px] text-[var(--text-tertiary)]">
            {semanticLoading ? "Searching semantically..." : "No matches. Try other words, or a #number."}
          </Command.Empty>

          {ordered.map((g) => (
            <Command.Group key={g.key} heading={g.heading} className={GROUP_CLASS}>
              {g.entries.map((e) => e.node)}
            </Command.Group>
          ))}

          {semanticHits.length > 0 && (
            <Command.Group heading="Semantic Matches" className={GROUP_CLASS}>
              {semanticHits.map(({ match, report }) => reportRow(report, match.matchType === "semantic" ? "semantic" : "similar"))}
            </Command.Group>
          )}

          {semanticLoading && ordered.length > 0 && (
            <div
              role="status"
              className="flex items-center gap-2 h-9 px-2.5 mt-1 text-[12.5px] text-[var(--text-tertiary)] select-none"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} aria-hidden />
              Searching semantically...
            </div>
          )}

          {offerSemantic && (
            <Command.Group heading="More" className={GROUP_CLASS}>
              <Command.Item
                value="semantic-search"
                onSelect={() => setManualFor(trimmed)}
                className={`${ITEM_CLASS} !text-[var(--text-secondary)]`}
              >
                <Sparkles className={ICON_CLASS} strokeWidth={1.75} />
                <span className="flex-1 min-w-0 truncate">Search semantically for “{trimmed}”</span>
              </Command.Item>
            </Command.Group>
          )}
        </Command.List>
      </Command>
    </SpotlightDialog>
  );
}
