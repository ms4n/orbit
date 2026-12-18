import type { Report, ReportProject, ReportTeam } from "@orbit/shared";

/**
 * Resolved viewer identity for multi-team visibility checks.
 * - Super admins (OWNER_EMAIL + SUPER_ADMIN_EMAILS, and their API tokens) see
 *   and manage all teams, projects, and reports.
 * - Regular users see their own team(s), items they own/created, and cross-team
 *   data ONLY when the other team/project made it public (and not hidden).
 */
export interface VisibilityViewer {
  email: string | null;
  isSuperAdmin: boolean;
}

export interface VisibilityContext {
  projectsById: Map<string, ReportProject>;
  teamsById: Map<string, ReportTeam>;
  memberTeamIds: Set<string>;
}

export function buildVisibilityContext(
  viewer: VisibilityViewer,
  projects: readonly ReportProject[],
  teams: readonly ReportTeam[]
): VisibilityContext {
  const projectsById = new Map(projects.map((p) => [p.id, p]));
  const teamsById = new Map(teams.map((t) => [t.id, t]));
  const email = viewer.email?.trim().toLowerCase() ?? null;
  const memberTeamIds = new Set<string>();
  if (email) {
    for (const t of teams) {
      if (t.members.includes(email)) memberTeamIds.add(t.id);
    }
  }
  return { projectsById, teamsById, memberTeamIds };
}

/**
 * Every team a report effectively belongs to: direct `teamIds` plus the owning
 * `teamId` of any linked project. Deduplicated, preserving direct teams first.
 */
export function effectiveReportTeamIds(
  report: Pick<Report, "teamIds" | "projectIds">,
  projectsById: ReadonlyMap<string, Pick<ReportProject, "teamId">>
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tid of report.teamIds) {
    if (!seen.has(tid)) {
      seen.add(tid);
      out.push(tid);
    }
  }
  for (const pid of report.projectIds) {
    const tid = projectsById.get(pid)?.teamId;
    if (tid && !seen.has(tid)) {
      seen.add(tid);
      out.push(tid);
    }
  }
  return out;
}

/**
 * Whether a report is publicly visible (both for /board and for cross-team read):
 * - Must NOT have hiddenFromPublic = true.
 * - Must belong to at least one public project OR at least one public team
 *   (directly via report.teamIds or indirectly via a linked project's teamId).
 */
export function isReportPubliclyVisible(
  report: Pick<Report, "hiddenFromPublic" | "projectIds" | "teamIds">,
  ctx: Pick<VisibilityContext, "projectsById" | "teamsById">
): boolean {
  if (report.hiddenFromPublic) return false;
  for (const pid of report.projectIds) {
    const project = ctx.projectsById.get(pid);
    if (project?.isPublic) return true;
  }
  for (const tid of effectiveReportTeamIds(report, ctx.projectsById)) {
    const team = ctx.teamsById.get(tid);
    if (team?.isPublic) return true;
  }
  return false;
}

/** Whether a viewer directly owns, created, or is a member of one of the report's teams. */
function isOwnOrTeamReport(
  viewer: VisibilityViewer,
  report: Pick<Report, "owners" | "createdBy" | "projectIds" | "teamIds">,
  ctx: VisibilityContext
): boolean {
  const email = viewer.email?.trim().toLowerCase() ?? null;
  if (email) {
    if (report.owners.some((o) => o.toLowerCase() === email)) return true;
    if (report.createdBy.trim().toLowerCase() === email) return true;
  }
  const effectiveTeams = effectiveReportTeamIds(report, ctx.projectsById);
  if (effectiveTeams.some((tid) => ctx.memberTeamIds.has(tid))) return true;
  // Legacy single-board fallback: when no teams exist in the workspace yet, every
  // allowlisted member shares the board just as before Orbit 2.0.
  if (ctx.teamsById.size === 0 && effectiveTeams.length === 0) return true;
  return false;
}

/**
 * Read access for signed-in users & API tokens:
 * - Super admin: always true.
 * - Own team / owner / creator: true.
 * - Cross-team: true ONLY when the item is publicly visible.
 * - Private cross-team item: false (routes return 404 so existence never leaks).
 */
export function canViewerReadReport(
  viewer: VisibilityViewer,
  report: Pick<Report, "owners" | "createdBy" | "hiddenFromPublic" | "projectIds" | "teamIds">,
  ctx: VisibilityContext
): boolean {
  if (viewer.isSuperAdmin) return true;
  if (isOwnOrTeamReport(viewer, report, ctx)) return true;
  return isReportPubliclyVisible(report, ctx);
}

/**
 * Mutate access (edit/delete report or its pages):
 * - Super admin: always true.
 * - Own team / owner / creator (or legacy no-teams workspace): true.
 * - Cross-team public item: FALSE (read + comment only; 403 on edit/delete).
 */
export function canViewerMutateReport(
  viewer: VisibilityViewer,
  report: Pick<Report, "owners" | "createdBy" | "projectIds" | "teamIds">,
  ctx: VisibilityContext
): boolean {
  if (viewer.isSuperAdmin) return true;
  return isOwnOrTeamReport(viewer, report, ctx);
}

/**
 * Teams visible to a viewer:
 * - Super admin: all teams.
 * - Regular user: teams they belong to, plus teams marked isPublic = true.
 */
export function filterVisibleTeams(viewer: VisibilityViewer, teams: readonly ReportTeam[]): ReportTeam[] {
  if (viewer.isSuperAdmin) return [...teams];
  const email = viewer.email?.trim().toLowerCase() ?? null;
  return teams.filter((t) => t.isPublic || (email !== null && t.members.includes(email)));
}

/**
 * Projects visible to a viewer:
 * - Super admin: all projects (including unassigned ones).
 * - Regular user:
 *   - legacy no-teams mode (teamsById.size === 0): all unassigned projects
 *   - projects belonging to the viewer's own team(s)
 *   - projects explicitly marked isPublic = true
 *   - projects belonging to a public team
 *   Once any team exists, private unassigned projects (teamId == null && !isPublic)
 *   are hidden from regular members so names never leak and open empty.
 */
export function filterVisibleProjects(
  viewer: VisibilityViewer,
  projects: readonly ReportProject[],
  ctx: Pick<VisibilityContext, "teamsById" | "memberTeamIds">
): ReportProject[] {
  if (viewer.isSuperAdmin) return [...projects];
  return projects.filter((p) => {
    if (!p.teamId) return ctx.teamsById.size === 0 || p.isPublic;
    if (ctx.memberTeamIds.has(p.teamId)) return true;
    if (p.isPublic) return true;
    if (ctx.teamsById.get(p.teamId)?.isPublic) return true;
    return false;
  });
}

/**
 * Whether a viewer may edit or delete a project:
 * - Super admin: always true.
 * - Regular user: projects owned by their own team, or unassigned projects ONLY
 *   in legacy no-teams mode (teamsById.size === 0).
 */
export function canViewerMutateProject(
  viewer: VisibilityViewer,
  project: Pick<ReportProject, "teamId">,
  ctx: Pick<VisibilityContext, "teamsById" | "memberTeamIds">
): boolean {
  if (viewer.isSuperAdmin) return true;
  if (!project.teamId) return ctx.teamsById.size === 0;
  return ctx.memberTeamIds.has(project.teamId);
}
