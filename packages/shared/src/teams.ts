import {
  reportProjectIds,
  reportTeamIds,
  type Report,
  type ReportProject,
  type ReportTeam,
  type ReportType,
  type ReportsViewer,
  type TeamBoardMode,
} from "./reports";

export function boardTypes(mode: TeamBoardMode): ReportType[] {
  if (mode === "engineering") return ["bug", "feature"];
  if (mode === "general") return ["task"];
  return ["bug", "feature", "task"];
}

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

export function isInTeam(
  report: Pick<Report, "teamIds" | "projectIds" | "projectId">,
  teamId: string,
  projectsById: ReadonlyMap<string, Pick<ReportProject, "teamId">>
): boolean {
  return effectiveTeamIds(report, projectsById).includes(teamId);
}

export function canEditReport(
  viewer: Pick<ReportsViewer, "email" | "isSuperAdmin" | "teamIds"> | null | undefined,
  report: Pick<Report, "owners" | "createdBy" | "teamIds" | "projectIds" | "projectId">,
  projectsById: ReadonlyMap<string, Pick<ReportProject, "teamId">>,
  teamCount: number
): boolean {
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

export function isReadOnlyTeamBoard(
  viewer: Pick<ReportsViewer, "isSuperAdmin" | "teamIds"> | null | undefined,
  team: Pick<ReportTeam, "id"> | null | undefined
): boolean {
  if (!viewer || !team) return false;
  if (viewer.isSuperAdmin) return false;
  return !viewer.teamIds.includes(team.id);
}

export function teamProjects<P extends Pick<ReportProject, "teamId">>(
  projects: readonly P[],
  teamId: string | null
): P[] {
  if (!teamId) return [...projects];
  return projects.filter((p) => p.teamId === teamId);
}

export interface SidebarTeamLayout<T> {
  primary: T[];
  publicOthers: T[];
  showAllWorkRow: boolean;
  showTeamsHeading: boolean;
  teamsHeading: string;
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
