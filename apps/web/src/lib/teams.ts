import {
  reportProjectIds,
  reportTeamIds,
  slugifyTeamName,
  type Report,
  type ReportProject,
  type ReportTeam,
  type ReportType,
  type ReportsViewer,
  type TeamBoardMode,
} from "@orbit/shared";

/**
 * Orbit 2.0 team workspaces, in the browser: which items a team's board
 * shows, which types it works with, and who may edit what. The server
 * (apps/worker/src/services/report-visibility.ts) enforces the same rules;
 * these only shape the screen.
 */

/** The workspace key for every visible team at once. */
export const ALL_TEAMS = "all";

/** localStorage keys for the chosen workspace, in the app and on /board. */
export const ACTIVE_TEAM_STORAGE_KEY = "orbit.activeTeam";
export const PUBLIC_BOARD_TEAM_STORAGE_KEY = "orbit.publicBoardTeam";

/** The item types a board mode works with, in toggle order. */
export function boardTypes(mode: TeamBoardMode): ReportType[] {
  if (mode === "engineering") return ["bug", "feature"];
  if (mode === "general") return ["task"];
  return ["bug", "feature", "task"];
}

/** A team's URL key: its slug (older servers: its id). */
export const teamKey = (team: Pick<ReportTeam, "id" | "slug">): string => team.slug || team.id;

/** The team a workspace key names, or undefined for All teams or a team that's gone. */
export function findTeam<T extends Pick<ReportTeam, "id" | "slug">>(teams: readonly T[], key: string | null | undefined): T | undefined {
  if (!key || key === ALL_TEAMS) return undefined;
  const k = key.toLowerCase();
  return teams.find((t) => t.slug?.toLowerCase() === k || t.id === key);
}

/**
 * Every team an item belongs to: its own teams, then the owning team of any
 * of its projects. Same order and rules as the server.
 */
export function effectiveTeamIds(
  report: Pick<Report, "teamIds" | "projectIds" | "projectId">,
  projectsById: ReadonlyMap<string, Pick<ReportProject, "teamId">>
): string[] {
  const out: string[] = [];
  for (const id of reportTeamIds(report)) if (!out.includes(id)) out.push(id);
  for (const pid of reportProjectIds(report)) {
    const tid = projectsById.get(pid)?.teamId;
    if (tid && !out.includes(tid)) out.push(tid);
  }
  return out;
}

/** Whether an item shows on a team's board (directly, or through one of its projects). */
export function isInTeam(
  report: Pick<Report, "teamIds" | "projectIds" | "projectId">,
  teamId: string,
  projectsById: ReadonlyMap<string, Pick<ReportProject, "teamId">>
): boolean {
  return effectiveTeamIds(report, projectsById).includes(teamId);
}

/**
 * Whether the viewer may edit or delete an item. Super admins always; others
 * when they own it, created it, or are in one of its teams. A cross-team
 * public item is read and comment only. With no teams at all, the one shared
 * board from before Orbit 2.0 stays open to everyone.
 */
export function canEditReport(
  viewer: Pick<ReportsViewer, "email" | "isSuperAdmin" | "teamIds"> | null | undefined,
  report: Pick<Report, "owners" | "createdBy" | "teamIds" | "projectIds" | "projectId">,
  projectsById: ReadonlyMap<string, Pick<ReportProject, "teamId">>,
  teamCount: number
): boolean {
  // An older server sends no viewer: it never limited edits, so neither do we.
  if (!viewer) return true;
  if (viewer.isSuperAdmin) return true;
  const email = viewer.email?.trim().toLowerCase() ?? null;
  if (email) {
    if (report.owners.some((o) => o.toLowerCase() === email)) return true;
    if (report.createdBy.trim().toLowerCase() === email) return true;
  }
  const teams = effectiveTeamIds(report, projectsById);
  if (teams.some((t) => viewer.teamIds.includes(t))) return true;
  return teamCount === 0 && teams.length === 0;
}

/**
 * Projects a team's board/sidebar shows:
 * - When a specific team is active, strictly that team's own projects.
 * - When All teams (null) is active, all visible projects (or when teams exist,
 *   for non-admins only projects from visible teams / public projects).
 */
export function teamProjects<P extends Pick<ReportProject, "teamId">>(projects: readonly P[], teamId: string | null): P[] {
  if (!teamId) return [...projects];
  return projects.filter((p) => p.teamId === teamId);
}

/**
 * Shared Option A sidebar navigation model (used by Desktop Sidebar, Mobile Drawer,
 * and mirrored in GPUI desktop). Keeps team chrome minimal for 0-team and 1-team
 * workspaces and keeps cross-team public boards visually separated.
 */
export interface SidebarTeamLayout<T> {
  /** Primary teams: viewer's own teams (or all teams for a super admin). */
  primary: T[];
  /** Cross-team public teams the viewer is NOT a member of (non-admin only). */
  publicOthers: T[];
  /** Show the zero-team "All Work" workspace row (no Teams heading, no "Board"). */
  showAllWorkRow: boolean;
  /** Show the "Teams" / "Your teams" section heading. */
  showTeamsHeading: boolean;
  /** Section heading text when showTeamsHeading is true. */
  teamsHeading: string;
  /** Show the "All teams" aggregate row (only for super admins or multi-team members). */
  showAllTeamsRow: boolean;
}

export function resolveSidebarTeams<T extends { mine: boolean; isPublic: boolean }>(
  teams: readonly T[],
  isSuperAdmin: boolean
): SidebarTeamLayout<T> {
  if (teams.length === 0) {
    return {
      primary: [],
      publicOthers: [],
      showAllWorkRow: true,
      showTeamsHeading: false,
      teamsHeading: "Teams",
      showAllTeamsRow: false,
    };
  }
  if (isSuperAdmin) {
    return {
      primary: [...teams],
      publicOthers: [],
      showAllWorkRow: false,
      showTeamsHeading: teams.length > 1,
      teamsHeading: "Teams",
      showAllTeamsRow: teams.length >= 2,
    };
  }
  const primary = teams.filter((t) => t.mine);
  const publicOthers = teams.filter((t) => !t.mine && t.isPublic);
  const showAllTeamsRow = primary.length >= 2;
  const showTeamsHeading = primary.length >= 2 || (primary.length === 1 && publicOthers.length > 0);
  return {
    primary,
    publicOthers,
    showAllWorkRow: false,
    showTeamsHeading,
    teamsHeading: publicOthers.length > 0 ? "Your teams" : "Teams",
    showAllTeamsRow,
  };
}

/** Short team / role label for the bottom account row so users always know their team(s). */
export function viewerTeamSummary(
  teams: ReadonlyArray<Pick<ReportTeam, "id" | "name">>,
  viewer: Pick<ReportsViewer, "isSuperAdmin" | "teamIds"> | null | undefined
): string | undefined {
  if (!viewer) return undefined;
  const mine = teams.filter((t) => viewer.teamIds.includes(t.id)).map((t) => t.name);
  if (viewer.isSuperAdmin) {
    if (mine.length === 0) return "Super admin";
    return mine.length <= 2 ? `Super admin · ${mine.join(", ")}` : `Super admin · ${mine[0]} +${mine.length - 1}`;
  }
  if (mine.length === 0) return undefined;
  return mine.length <= 2 ? mine.join(", ") : `${mine[0]} +${mine.length - 1}`;
}

/**
 * The workspace to open: the one asked for (address or storage) when it is
 * still visible, else the viewer's own first team, else the first visible
 * team, else All teams.
 */
export function resolveActiveTeam(
  wanted: string | null | undefined,
  teams: ReadonlyArray<Pick<ReportTeam, "id" | "slug">>,
  viewerTeamIds: readonly string[] = []
): string {
  if (wanted === ALL_TEAMS) return ALL_TEAMS;
  const found = findTeam(teams, wanted);
  if (found) return teamKey(found);
  const own = teams.find((t) => viewerTeamIds.includes(t.id));
  if (own) return teamKey(own);
  const first = teams[0];
  return first ? teamKey(first) : ALL_TEAMS;
}

/** Visible teams in switcher order: the viewer's own first, then the rest (public ones), each in team order. */
export function orderTeams<T extends Pick<ReportTeam, "id">>(teams: readonly T[], viewerTeamIds: readonly string[]): {
  mine: T[];
  others: T[];
} {
  const mine = teams.filter((t) => viewerTeamIds.includes(t.id));
  const others = teams.filter((t) => !viewerTeamIds.includes(t.id));
  return { mine, others };
}

/** The public board's address for one team, or for every public team. */
export function publicBoardUrl(slug?: string | null, origin = typeof window === "undefined" ? "" : window.location.origin): string {
  return slug ? `${origin}/board?team=${encodeURIComponent(slug)}` : `${origin}/board`;
}

/** Slug preview while typing a team name (the server makes the same one when none is sent). */
export const previewSlug = (name: string): string => slugifyTeamName(name);

/** A slug the server accepts: lowercase letters, numbers and single hyphens. */
export const isValidSlug = (slug: string): boolean => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 64;

/** Short labels for the type toggle and chips. */
export const TYPE_SHORT_LABELS: Record<ReportType, { one: string; many: string }> = {
  bug: { one: "Bug", many: "Bugs" },
  feature: { one: "Feature", many: "Features" },
  task: { one: "Work", many: "Work" },
};

export const BOARD_MODE_LABELS: Record<TeamBoardMode, { label: string; hint: string }> = {
  engineering: { label: "Engineering", hint: "Bugs and features" },
  general: { label: "General", hint: "Work items" },
  all: { label: "All", hint: "Bugs, features and work items" },
};
