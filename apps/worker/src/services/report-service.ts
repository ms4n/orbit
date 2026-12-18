import { and, asc, desc, eq, gte, inArray, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { ZodError } from "zod";
import {
  REPORT_STATUSES,
  REPORT_TYPES,
  midpointOrder,
  slugifyTeamName,
  type CreateReportCommentInput,
  type CreateReportInput,
  type CreateReportPageInput,
  type CreateReportProjectInput,
  type CreateReportTeamInput,
  type PublicBoardPayload,
  type PublicReport,
  type PublicReportComment,
  type PublicTeam,
  type Report,
  type ReportComment,
  type ReportStatusEvent,
  type ReportPage,
  type ReportPriority,
  type ReportProject,
  type ReportSettings,
  type ReportStatus,
  type ReportTeam,
  type ReportType,
  type ReportUser,
  type ReportWebhookEvent,
  type ReportsViewer,
  type SimilarReportMatch,
  type TeamBoardMode,
  type UpdateReportInput,
  type UpdateReportPageInput,
  type UpdateReportProjectInput,
  type UpdateReportTeamInput,
} from "@orbit/shared";
import type { Env } from "../env";
import { allowedEmails, devBypassAccounts, isDevBypass } from "../accounts";
import {
  buildVisibilityContext,
  canViewerMutateProject,
  canViewerMutateReport,
  canViewerReadReport,
  effectiveReportTeamIds,
  filterVisibleProjects,
  filterVisibleTeams,
  isReportPubliclyVisible,
  type VisibilityContext,
  type VisibilityViewer,
} from "./report-visibility";
import {
  reportComments,
  reportOwners,
  reportPages,
  reportProjectLinks,
  reportProjects,
  reportSettings,
  reportStatusEvents,
  reportTeamLinks,
  reportTeamMembers,
  reportTeams,
  reports,
} from "../db/schema";
import { isUniqueViolation, READ_SNAPSHOT, type Db, type Executor } from "../db/client";
import { waitUntil } from "../runtime/background";
import { HttpError, nextSortOrder } from "./task-service";
import { CATEGORY_COLORS } from "./category-service";
import {
  EMBEDDING_MODEL,
  cosineSimilarity,
  embeddingTextForReport,
  fetchOpenAiEmbedding,
  lexicalSimilarity,
  refreshReportEmbedding,
  type EmbeddingFetcher,
} from "./report-embeddings";

type ReportRow = typeof reports.$inferSelect;
type ProjectRow = typeof reportProjects.$inferSelect;
type PageRow = typeof reportPages.$inferSelect;
type EventRow = typeof reportStatusEvents.$inferSelect;
type CommentRow = typeof reportComments.$inferSelect;
type TeamRow = typeof reportTeams.$inferSelect;

export interface ReportCommentChange extends ReportChange {
  comment: ReportComment;
}

/** A report's projects (in order, the primary first) and teams (in team order). */
interface ReportLinks {
  projectIds: string[];
  teamIds: string[];
}
const NO_LINKS: ReportLinks = { projectIds: [], teamIds: [] };

type ReportEnv = Pick<Env, "DB" | "OWNER_EMAIL" | "SUPER_ADMIN_EMAILS" | "ALLOWED_EMAILS" | "DEV_BYPASS_AUTH" | "APP_URL" | "PUBLIC_FILES_ORIGIN"> & {
  OPENAI_API_KEY?: string;
};

const SUPER_ADMIN_VIEWER: VisibilityViewer = { email: null, isSuperAdmin: true };

/** A webhook event before the sender adds actor, url and sentAt. */
export type ReportEventDraft = Pick<ReportWebhookEvent, "event" | "report" | "previous">;
export interface ReportChange {
  report: Report;
  events: ReportEventDraft[];
}

/** A page change: the page, plus its report (pages included) for the response and webhook. */
export interface ReportPageChange extends ReportChange {
  page: ReportPage;
}

export interface ReportFilters {
  type?: string;
  status?: string;
  /** Project id or name: reports tagged with it (primary or not). */
  project?: string;
  /** Team id or name, or "none" for reports with no team. */
  team?: string;
  /** Owner email. */
  owner?: string;
  /** Free-text search across number, title, body, tabs, reporter, and target. */
  q?: string;
  /** Case-insensitive match against reporter name. */
  reporter?: string;
  /** Filter by needsInfo flag ("true" / "false" or boolean). */
  needsInfo?: boolean;
  /** ISO date or timestamp: only reports updated at or after this instant. */
  updatedSince?: string;
  /** ISO date or timestamp: only Done reports completed at or after this instant. */
  completedSince?: string;
}

/** Where screenshots live for signed-in users, and the same file on the public board. */
export const PRIVATE_FILE_PATH = "/api/v1/reports/files/";
export const PUBLIC_FILE_PATH = "/api/public/report-files/";

const NUMBER_KEY = "last_report_number";
const WEBHOOK_URL_KEY = "webhook_url";
const WEBHOOK_SECRET_KEY = "webhook_secret";

export function toReportProject(row: ProjectRow): ReportProject {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    isPublic: row.isPublic === 1,
    teamId: row.teamId ?? null,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toReportTeam(row: TeamRow, members: string[], leads: string[] = []): ReportTeam {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    color: row.color,
    boardMode: (row.boardMode as TeamBoardMode) ?? "general",
    isPublic: row.isPublic === 1,
    sortOrder: row.sortOrder,
    members: [...members].sort(),
    leads: [...leads].sort(),
  };
}

function toPublicTeam(team: Pick<ReportTeam, "id" | "name" | "slug" | "color" | "boardMode">): PublicTeam {
  return {
    id: team.id,
    name: team.name,
    slug: team.slug,
    color: team.color,
    boardMode: team.boardMode,
  };
}

function toReportPage(row: PageRow): ReportPage {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    isPublic: row.isPublic === 1,
    sortOrder: row.sortOrder,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toTimeline(events: EventRow[]): ReportStatusEvent[] {
  return events.map((e) => ({ status: e.status as ReportStatus, at: e.at }));
}

function toReportComment(row: CommentRow): ReportComment {
  return {
    id: row.id,
    pageId: row.pageId,
    body: row.body,
    authorName: row.authorName,
    authorEmail: row.authorEmail,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toPublicComment(row: CommentRow, filesOrigin?: string): PublicReportComment {
  return {
    id: row.id,
    pageId: row.pageId,
    body: publicReportBody(row.body, filesOrigin),
    authorName: row.authorName ? maskEmails(row.authorName) : null,
    isTeam: Boolean(row.authorEmail),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function commentCountMap(rows: readonly { pageId: string | null }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of rows) {
    const key = r.pageId ?? "overview";
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** Pages and events come in sorted (callers query them that way). */
function toReport(
  row: ReportRow,
  owners: string[],
  pages: PageRow[],
  events: EventRow[],
  links: ReportLinks = NO_LINKS,
  commentCounts?: Record<string, number>
): Report {
  return {
    id: row.id,
    number: row.number,
    type: row.type as ReportType,
    title: row.title,
    body: row.body,
    status: row.status as ReportStatus,
    priority: (row.priority as ReportPriority | null) ?? null,
    projectId: links.projectIds[0] ?? null,
    projectIds: links.projectIds,
    teamIds: links.teamIds,
    owners: [...owners].sort(),
    reporter: row.reporter,
    source: row.source,
    hiddenFromPublic: row.hiddenFromPublic === 1,
    needsInfo: row.needsInfo === 1,
    target: row.target ?? null,
    pinnedPageId: row.pinnedPageId,
    sortOrder: row.sortOrder,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    statusChangedAt: row.statusChangedAt,
    pages: pages.map(toReportPage),
    timeline: toTimeline(events),
    ...(commentCounts && Object.keys(commentCounts).length > 0 ? { commentCounts } : {}),
  };
}

/** Everyone who can sign in (owner first): the only people reports can be assigned to. */
export function reportUsers(env: Pick<Env, "OWNER_EMAIL" | "SUPER_ADMIN_EMAILS" | "ALLOWED_EMAILS" | "DEV_BYPASS_AUTH" | "APP_URL">): ReportUser[] {
  const users: ReportUser[] = [...allowedEmails(env)].map((email) => ({ email }));
  // Local dev signs in to a second fake account too; let reports be assigned to it.
  if (isDevBypass(env)) {
    for (const dev of devBypassAccounts(env)) {
      const known = users.find((u) => u.email === dev.email);
      if (known) known.name = dev.name;
      else users.push({ email: dev.email, ...(dev.name ? { name: dev.name } : {}) });
    }
  }
  return users;
}

/**
 * Email addresses never reach the public board: "@name@example.com" (a
 * mention) keeps just "@name", any other address becomes "[email hidden]".
 * %40 catches addresses written into URLs.
 */
const EMAIL_PATTERN = /(@?)([^\s@<>()[\]"'`:/]+)(?:@|%40|&#64;|&#x40;)([\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[\p{L}]{2,})/giu;

export function maskEmails(text: string): string {
  // Markdown escapes ("jane\_doe") would otherwise split an address in two.
  const unescaped = text.replace(/\\([_*.+\-])/g, "$1");
  return unescaped.replace(EMAIL_PATTERN, (_match, at: string, name: string) => (at ? `@${name}` : "[email hidden]"));
}

/** A report body as the public board shows it: emails masked, screenshot links pointing at the public route. */
export function publicReportBody(body: string, filesOrigin?: string): string {
  return maskEmails(body).replaceAll(PRIVATE_FILE_PATH, filesOrigin ? `${filesOrigin}/` : PUBLIC_FILE_PATH);
}

/** One readable line from a zod error, so an AI caller can fix its request. */
export function zodMessage(error: ZodError): string {
  return error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The shared reports board. Not account-scoped: every allowlisted user (and
 * their API tokens with the reports scopes) sees and edits the same rows, so
 * this uses the raw Drizzle handle rather than an AccountDb. Callers check
 * who may do what (see routes/reports.ts); this class trusts them.
 */
export class ReportService {
  readonly #db: Db;

  constructor(private env: ReportEnv) {
    this.#db = env.DB;
  }

  users(): ReportUser[] {
    return reportUsers(this.env);
  }

  /** Resolves the viewer's role and team memberships for the signed-in UI. */
  async viewerInfo(viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<ReportsViewer> {
    const email = viewer.email?.trim().toLowerCase() ?? null;
    if (!email) {
      return { email: null, isSuperAdmin: viewer.isSuperAdmin, teamIds: [], leadTeamIds: [] };
    }
    const teams = await this.#listAllTeams();
    return {
      email,
      isSuperAdmin: viewer.isSuperAdmin,
      teamIds: teams.filter((t) => t.members.includes(email)).map((t) => t.id),
      leadTeamIds: teams.filter((t) => (t.leads ?? []).includes(email)).map((t) => t.id),
    };
  }

  // Projects

  async #listAllProjects(): Promise<ReportProject[]> {
    const rows = await this.#db.select().from(reportProjects).orderBy(asc(reportProjects.sortOrder));
    return rows.map(toReportProject);
  }

  async listProjects(viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<ReportProject[]> {
    const all = await this.#listAllProjects();
    if (viewer.isSuperAdmin) return all;
    const teams = await this.#listAllTeams();
    const ctx = buildVisibilityContext(viewer, all, teams);
    return filterVisibleProjects(viewer, all, ctx);
  }

  /** A project by id or exact name (any case). Unknown: 400 naming the valid ones, so an AI can retry. */
  async resolveProject(ref: string, known?: ReportProject[], viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<ReportProject> {
    const all = known ?? (await this.listProjects(viewer));
    const wanted = ref.trim();
    const found = all.find((p) => p.id === wanted) ?? all.find((p) => p.name.toLowerCase() === wanted.toLowerCase());
    if (found) return found;
    throw new HttpError(
      400,
      all.length > 0
        ? `Unknown project "${wanted}". Use one of: ${all.map((p) => `"${p.name}"`).join(", ")}.`
        : `Unknown project "${wanted}". There are no report projects yet, so leave project out.`
    );
  }

  async createProject(input: CreateReportProjectInput, viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<ReportProject> {
    const all = await this.#listAllProjects();
    if (all.some((p) => p.name.toLowerCase() === input.name.toLowerCase())) {
      throw new HttpError(409, `There's already a project called "${input.name}"`);
    }
    let teamId: string | null = null;
    if (input.teamId !== undefined && input.teamId !== null) {
      const visibleTeams = await this.listTeams(viewer);
      const team = await this.resolveTeam(input.teamId, visibleTeams, viewer);
      if (!viewer.isSuperAdmin) {
        const email = viewer.email?.trim().toLowerCase() ?? null;
        if (!email || !team.members.includes(email)) {
          throw new HttpError(403, "You can only create projects for your own team.");
        }
      }
      teamId = team.id;
    } else if (!viewer.isSuperAdmin) {
      // Once teams exist, default a member's new project to their own team so it
      // doesn't become an unassigned project hidden from regular members.
      const allTeams = await this.#listAllTeams();
      if (allTeams.length > 0) {
        const email = viewer.email?.trim().toLowerCase() ?? null;
        const ownTeam = email ? allTeams.find((t) => t.members.includes(email)) : undefined;
        if (!ownTeam) {
          throw new HttpError(403, "You need to belong to a team to create a project.");
        }
        teamId = ownTeam.id;
      }
    }
    const now = new Date().toISOString();
    const project: ReportProject = {
      id: crypto.randomUUID(),
      name: input.name,
      color: input.color ?? CATEGORY_COLORS[all.length % CATEGORY_COLORS.length]!,
      isPublic: input.isPublic ?? false,
      teamId,
      sortOrder: nextSortOrder(),
      createdAt: now,
      updatedAt: now,
    };
    try {
      await this.#db.insert(reportProjects).values({ ...project, isPublic: project.isPublic ? 1 : 0, teamId });
    } catch (err) {
      // Two people adding the same name at once: the unique index on lower(name) keeps one.
      if (isUniqueViolation(err)) throw new HttpError(409, `There's already a project called "${input.name}"`);
      if (teamId && isForeignKeyViolation(err)) throw new HttpError(400, "The team you picked no longer exists.");
      throw err;
    }
    return project;
  }

  async getProject(id: string): Promise<ReportProject> {
    const [row] = await this.#db.select().from(reportProjects).where(eq(reportProjects.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Project not found");
    return toReportProject(row);
  }

  async updateProject(id: string, input: UpdateReportProjectInput, viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<ReportProject> {
    const current = await this.getProject(id);
    if (!viewer.isSuperAdmin) {
      const teams = await this.#listAllTeams();
      const ctx = buildVisibilityContext(viewer, [current], teams);
      if (!canViewerMutateProject(viewer, current, ctx)) {
        throw new HttpError(403, "Only members of this project's team or super admins can edit it.");
      }
    }
    if (input.name && input.name.toLowerCase() !== current.name.toLowerCase()) {
      const all = await this.#listAllProjects();
      if (all.some((p) => p.id !== id && p.name.toLowerCase() === input.name!.toLowerCase())) {
        throw new HttpError(409, `There's already a project called "${input.name}"`);
      }
    }
    let teamId: string | null | undefined = undefined;
    if (input.teamId !== undefined) {
      if (input.teamId === null) {
        if (!viewer.isSuperAdmin) {
          const allTeams = await this.#listAllTeams();
          if (allTeams.length > 0) {
            throw new HttpError(403, "Only super admins can unlink a project from its team.");
          }
        }
        teamId = null;
      } else {
        const visibleTeams = await this.listTeams(viewer);
        const team = await this.resolveTeam(input.teamId, visibleTeams, viewer);
        if (!viewer.isSuperAdmin) {
          const email = viewer.email?.trim().toLowerCase() ?? null;
          if (!email || !team.members.includes(email)) {
            throw new HttpError(403, "You can only link a project to your own team.");
          }
        }
        teamId = team.id;
      }
    }
    try {
      await this.#db
        .update(reportProjects)
        .set({
          name: input.name ?? current.name,
          color: input.color ?? current.color,
          isPublic: (input.isPublic ?? current.isPublic) ? 1 : 0,
          teamId: teamId !== undefined ? teamId : (current.teamId ?? null),
          sortOrder: input.sortOrder ?? current.sortOrder,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(reportProjects.id, id));
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, `There's already a project called "${input.name}"`);
      if (teamId && isForeignKeyViolation(err)) throw new HttpError(400, "The team you picked no longer exists.");
      throw err;
    }
    return this.getProject(id);
  }

  /**
   * Its reports stay, without it: each keeps its other projects, the next one
   * becoming primary (a report with no project left also leaves the public board).
   */
  async deleteProject(id: string, viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<void> {
    const current = await this.getProject(id);
    if (!viewer.isSuperAdmin) {
      const teams = await this.#listAllTeams();
      const ctx = buildVisibilityContext(viewer, [current], teams);
      if (!canViewerMutateProject(viewer, current, ctx)) {
        throw new HttpError(403, "Only members of this project's team or super admins can delete it.");
      }
    }
    const now = new Date().toISOString();
    await this.#db.transaction(async (tx) => {
      // Lock the project first: a create or update adding it waits on its
      // foreign key check, then fails with a 400 once it is gone, so no report
      // can gain the project after the affected ones are read below.
      const [locked] = await tx
        .select({ id: reportProjects.id })
        .from(reportProjects)
        .where(eq(reportProjects.id, id))
        .for("update");
      if (!locked) throw new HttpError(404, "Project not found");
      const affected = await tx
        .select({ id: reports.id })
        .from(reports)
        .where(
          or(
            eq(reports.projectId, id),
            inArray(
              reports.id,
              tx.select({ id: reportProjectLinks.reportId }).from(reportProjectLinks).where(eq(reportProjectLinks.projectId, id))
            )
          )
        )
        .orderBy(asc(reports.id))
        .for("update");
      await tx.delete(reportProjectLinks).where(eq(reportProjectLinks.projectId, id));
      if (affected.length > 0) {
        // reports.project_id is ON DELETE SET NULL too; recomputing it first doesn't depend on that.
        await tx
          .update(reports)
          .set({ projectId: primaryProjectSql(), updatedAt: now })
          .where(inArray(reports.id, affected.map((r) => r.id)));
      }
      await tx.delete(reportProjects).where(eq(reportProjects.id, id));
    });
  }

  // Teams (the route lets only super admins change them)

  async #listAllTeams(): Promise<ReportTeam[]> {
    const [rows, members] = await this.#db.transaction(
      async (tx) =>
        [
          await tx.select().from(reportTeams).orderBy(asc(reportTeams.sortOrder), asc(reportTeams.name)),
          await tx.select().from(reportTeamMembers),
        ] as const,
      READ_SNAPSHOT
    );
    const byTeam = groupBy(members, (m) => m.teamId);
    return rows.map((r) => {
      const teamMembers = byTeam.get(r.id) ?? [];
      return toReportTeam(
        r,
        teamMembers.map((m) => m.email),
        teamMembers.filter((m) => m.role === "lead").map((m) => m.email)
      );
    });
  }

  async listTeams(viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<ReportTeam[]> {
    const all = await this.#listAllTeams();
    return filterVisibleTeams(viewer, all);
  }

  /** A team by id, slug, or exact name (any case). Unknown: 400 naming the valid ones. */
  async resolveTeam(ref: string, known?: ReportTeam[], viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<ReportTeam> {
    const all = known ?? (await this.listTeams(viewer));
    const wanted = ref.trim();
    const lower = wanted.toLowerCase();
    const found =
      all.find((t) => t.id === wanted) ??
      all.find((t) => t.slug.toLowerCase() === lower) ??
      all.find((t) => t.name.toLowerCase() === lower);
    if (found) return found;
    throw new HttpError(
      400,
      all.length > 0
        ? `Unknown team "${wanted}". Use one of: ${all.map((t) => `"${t.name}"`).join(", ")}.`
        : `Unknown team "${wanted}". There are no teams yet, so leave teams out.`
    );
  }

  async getTeam(id: string): Promise<ReportTeam> {
    const team = (await this.#listAllTeams()).find((t) => t.id === id);
    if (!team) throw new HttpError(404, "Team not found");
    return team;
  }

  async createTeam(input: CreateReportTeamInput): Promise<ReportTeam> {
    const all = await this.#listAllTeams();
    if (all.some((t) => t.name.toLowerCase() === input.name.toLowerCase())) {
      throw new HttpError(409, `There's already a team called "${input.name}"`);
    }
    const takenSlugs = new Set(all.map((t) => t.slug.toLowerCase()));
    let slug: string;
    if (input.slug) {
      slug = input.slug.trim().toLowerCase();
      if (takenSlugs.has(slug)) {
        throw new HttpError(409, `There's already a team with slug "${slug}"`);
      }
    } else {
      const base = slugifyTeamName(input.name);
      slug = base;
      let suffix = 2;
      while (takenSlugs.has(slug)) {
        slug = `${base.slice(0, 56)}-${suffix++}`;
      }
    }
    const rawLeads = [...new Set((input.leads ?? []).map((e) => e.trim().toLowerCase()))];
    const members = this.#checkUsers([...(input.members ?? []), ...rawLeads], "Team members");
    const leadSet = new Set(rawLeads);
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    try {
      await this.#db.transaction(async (tx) => {
        await tx.insert(reportTeams).values({
          id,
          name: input.name,
          slug,
          color: input.color ?? CATEGORY_COLORS[all.length % CATEGORY_COLORS.length]!,
          boardMode: input.boardMode ?? "general",
          isPublic: input.isPublic ? 1 : 0,
          sortOrder: nextSortOrder(),
          createdAt: now,
          updatedAt: now,
        });
        if (members.length > 0) {
          await tx
            .insert(reportTeamMembers)
            .values(members.map((email) => ({ teamId: id, email, role: leadSet.has(email) ? "lead" : "member" })));
        }
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, `There's already a team called "${input.name}" or using slug "${slug}"`);
      throw err;
    }
    return this.getTeam(id);
  }

  async updateTeam(
    id: string,
    input: UpdateReportTeamInput,
    viewer: VisibilityViewer = SUPER_ADMIN_VIEWER
  ): Promise<ReportTeam> {
    const current = await this.getTeam(id);
    if (!viewer.isSuperAdmin) {
      const email = viewer.email?.trim().toLowerCase() ?? null;
      const isLead = Boolean(email && (current.leads ?? []).includes(email));
      if (!isLead) {
        throw new HttpError(403, "Only super admins or leads of this team can edit it.");
      }
      if (input.isPublic !== undefined && input.isPublic !== current.isPublic) {
        throw new HttpError(403, "Only super admins can publish or unpublish a team.");
      }
    }
    const all = input.name || input.slug ? await this.#listAllTeams() : null;
    if (input.name && input.name.toLowerCase() !== current.name.toLowerCase()) {
      if (all!.some((t) => t.id !== id && t.name.toLowerCase() === input.name!.toLowerCase())) {
        throw new HttpError(409, `There's already a team called "${input.name}"`);
      }
    }
    const nextSlug = input.slug?.trim().toLowerCase();
    if (nextSlug && nextSlug !== current.slug.toLowerCase()) {
      if (all!.some((t) => t.id !== id && t.slug.toLowerCase() === nextSlug)) {
        throw new HttpError(409, `There's already a team with slug "${nextSlug}"`);
      }
    }
    let nextMembers: string[] | undefined;
    let nextLeads: Set<string> | undefined;
    if (input.members !== undefined || input.leads !== undefined) {
      const baseMembers =
        input.members !== undefined
          ? [...new Set(input.members.map((e) => e.trim().toLowerCase()))]
          : [...current.members];
      const requestedLeads =
        input.leads !== undefined
          ? [...new Set(input.leads.map((e) => e.trim().toLowerCase()))]
          : (current.leads ?? []).filter((e) => baseMembers.includes(e));
      // Every lead must also be a member of the team.
      nextMembers = [...new Set([...baseMembers, ...requestedLeads])];
      // Only people being added must still be Orbit users: someone who has
      // since left the allowlist can stay on (or be taken off) the team.
      this.#checkUsers(
        nextMembers.filter((e) => !current.members.includes(e)),
        "Team members"
      );
      nextLeads = new Set(requestedLeads);
    }
    try {
      await this.#db.transaction(async (tx) => {
        // Only the fields sent change, so two edits at once don't undo each other.
        const set: Partial<TeamRow> = { updatedAt: new Date().toISOString() };
        if (input.name !== undefined) set.name = input.name;
        if (nextSlug !== undefined) set.slug = nextSlug;
        if (input.color !== undefined) set.color = input.color;
        if (input.boardMode !== undefined) set.boardMode = input.boardMode;
        if (input.isPublic !== undefined) set.isPublic = input.isPublic ? 1 : 0;
        if (input.sortOrder !== undefined) set.sortOrder = input.sortOrder;
        const [row] = await tx.update(reportTeams).set(set).where(eq(reportTeams.id, id)).returning({ id: reportTeams.id });
        if (!row) throw new HttpError(404, "Team not found");
        if (nextMembers !== undefined) {
          await tx.delete(reportTeamMembers).where(eq(reportTeamMembers.teamId, id));
          if (nextMembers.length > 0) {
            await tx.insert(reportTeamMembers).values(
              nextMembers.map((email) => ({
                teamId: id,
                email,
                role: nextLeads?.has(email) ? "lead" : "member",
              }))
            );
          }
        }
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new HttpError(409, `There's already a team called "${input.name ?? current.name}" or using slug "${nextSlug ?? current.slug}"`);
      }
      throw err;
    }
    return this.getTeam(id);
  }

  /** Its reports stay, without it. */
  async deleteTeam(id: string): Promise<void> {
    await this.getTeam(id);
    const now = new Date().toISOString();
    await this.#db.transaction(async (tx) => {
      // As with projects: a report gaining this team now waits, then fails cleanly.
      const [locked] = await tx.select({ id: reportTeams.id }).from(reportTeams).where(eq(reportTeams.id, id)).for("update");
      if (!locked) throw new HttpError(404, "Team not found");
      const affected = await tx
        .select({ id: reportTeamLinks.reportId })
        .from(reportTeamLinks)
        .where(eq(reportTeamLinks.teamId, id));
      await tx.delete(reportTeamLinks).where(eq(reportTeamLinks.teamId, id));
      await tx.delete(reportTeamMembers).where(eq(reportTeamMembers.teamId, id));
      if (affected.length > 0) {
        await tx.update(reports).set({ updatedAt: now }).where(inArray(reports.id, affected.map((r) => r.id)));
      }
      await tx.delete(reportTeams).where(eq(reportTeams.id, id));
    });
  }

  // Reports

  async #visibilityContext(viewer: VisibilityViewer): Promise<VisibilityContext> {
    const [allProjects, allTeams] = await Promise.all([this.#listAllProjects(), this.#listAllTeams()]);
    return buildVisibilityContext(viewer, allProjects, allTeams);
  }

  async list(filters: ReportFilters = {}, viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<Report[]> {
    const conds: SQL[] = [];
    if (filters.type) {
      if (!(REPORT_TYPES as readonly string[]).includes(filters.type)) {
        throw new HttpError(400, `Unknown type "${filters.type}". Use one of: ${REPORT_TYPES.join(", ")}.`);
      }
      conds.push(eq(reports.type, filters.type));
    }
    if (filters.status) {
      if (!(REPORT_STATUSES as readonly string[]).includes(filters.status)) {
        throw new HttpError(400, `Unknown status "${filters.status}". Use one of: ${REPORT_STATUSES.join(", ")}.`);
      }
      conds.push(eq(reports.status, filters.status));
    }
    if (filters.project) {
      conds.push(this.#taggedWithProject((await this.resolveProject(filters.project, undefined, viewer)).id));
    }
    let teamFilterId: string | "none" | null = null;
    if (filters.team) {
      if (filters.team.trim().toLowerCase() === "none") {
        teamFilterId = "none";
      } else {
        const team = await this.resolveTeam(filters.team, undefined, viewer);
        teamFilterId = team.id;
      }
    }
    if (filters.owner) {
      const owned = this.#db
        .select({ id: reportOwners.reportId })
        .from(reportOwners)
        .where(eq(reportOwners.email, filters.owner.trim().toLowerCase()));
      conds.push(inArray(reports.id, owned));
    }
    if (filters.needsInfo !== undefined) {
      conds.push(eq(reports.needsInfo, filters.needsInfo ? 1 : 0));
    }
    const updatedSinceIso = filters.updatedSince ? parseSinceIso(filters.updatedSince, "updatedSince") : null;
    if (updatedSinceIso) {
      conds.push(gte(reports.updatedAt, updatedSinceIso));
    }
    const completedSinceIso = filters.completedSince ? parseSinceIso(filters.completedSince, "completedSince") : null;
    if (completedSinceIso) {
      conds.push(eq(reports.status, "done"));
    }
    // One shared board, small enough to read the owner, link, project and team tables whole.
    const [rows, ownerRows, pageRows, eventRows, links, commentRefRows, projectRows, teamRows, teamMemberRows] =
      await this.#db.transaction(
        async (tx) =>
          [
            await tx
              .select()
              .from(reports)
              .where(and(...conds))
              .orderBy(asc(reports.sortOrder), desc(reports.number)),
            await tx.select().from(reportOwners),
            await tx.select().from(reportPages).orderBy(asc(reportPages.sortOrder)),
            await tx.select().from(reportStatusEvents).orderBy(asc(reportStatusEvents.at), asc(reportStatusEvents.seq)),
            await readLinks(tx),
            await tx.select({ reportId: reportComments.reportId, pageId: reportComments.pageId }).from(reportComments),
            await tx.select().from(reportProjects).orderBy(asc(reportProjects.sortOrder)),
            await tx.select().from(reportTeams).orderBy(asc(reportTeams.sortOrder), asc(reportTeams.name)),
            await tx.select().from(reportTeamMembers),
          ] as const,
        READ_SNAPSHOT
      );
    const allProjects = projectRows.map(toReportProject);
    const membersByTeam = groupBy(teamMemberRows, (m) => m.teamId);
    const allTeams = teamRows.map((t) => toReportTeam(t, (membersByTeam.get(t.id) ?? []).map((m) => m.email)));
    const visCtx = buildVisibilityContext(viewer, allProjects, allTeams);

    const owners = groupBy(ownerRows, (o) => o.reportId);
    const pages = groupBy(pageRows, (p) => p.reportId);
    const events = groupBy(eventRows, (e) => e.reportId);
    const commentsByReport = groupBy(commentRefRows, (c) => c.reportId);
    let list = rows
      .map((r) =>
        toReport(
          r,
          (owners.get(r.id) ?? []).map((o) => o.email),
          pages.get(r.id) ?? [],
          events.get(r.id) ?? [],
          links.get(r.id),
          commentCountMap(commentsByReport.get(r.id) ?? [])
        )
      )
      .filter((r) => canViewerReadReport(viewer, r, visCtx));

    if (teamFilterId === "none") {
      list = list.filter((r) => effectiveReportTeamIds(r, visCtx.projectsById).length === 0);
    } else if (teamFilterId) {
      list = list.filter((r) => effectiveReportTeamIds(r, visCtx.projectsById).includes(teamFilterId));
    }
    if (completedSinceIso) {
      list = list.filter((r) => {
        if (r.status !== "done") return false;
        if (r.statusChangedAt >= completedSinceIso) return true;
        return (r.timeline ?? []).some((e) => e.status === "done" && e.at >= completedSinceIso);
      });
    }
    const reporterNeedle = filters.reporter?.trim().toLowerCase();
    if (reporterNeedle) {
      list = list.filter((r) => (r.reporter ?? "").toLowerCase().includes(reporterNeedle));
    }
    const queryNeedle = filters.q?.trim().toLowerCase();
    if (queryNeedle) {
      const refNum = queryNeedle.replace(/^#/, "");
      const words = queryNeedle.split(/\s+/).filter(Boolean);
      list = list.filter((r) => {
        if (String(r.number) === refNum) return true;
        const haystack = [
          r.title,
          r.body,
          r.reporter ?? "",
          r.target ?? "",
          ...r.pages.flatMap((p) => [p.title, p.body]),
        ]
          .join("\n")
          .toLowerCase();
        return words.every((w) => haystack.includes(w));
      });
    }
    return list;
  }

  /**
   * Hybrid semantic + lexical duplicate search.
   * Uses OpenAI text-embedding-3-small (512 dims, stored in reports.embedding)
   * when OPENAI_API_KEY is configured, and degrades cleanly to lexical scoring
   * whenever embeddings are unavailable.
   */
  async findSimilar(
    params: { query: string; type?: string; project?: string; limit?: number; minScore?: number },
    opts?: { embed?: EmbeddingFetcher; viewer?: VisibilityViewer }
  ): Promise<SimilarReportMatch[]> {
    const query = params.query.trim();
    if (query.length < 2) return [];
    const limit = Math.min(Math.max(params.limit ?? 5, 1), 10);
    const viewer = opts?.viewer ?? SUPER_ADMIN_VIEWER;

    const conds: SQL[] = [];
    if (params.type) {
      if (!(REPORT_TYPES as readonly string[]).includes(params.type)) {
        throw new HttpError(400, `Unknown type "${params.type}". Use one of: ${REPORT_TYPES.join(", ")}.`);
      }
      conds.push(eq(reports.type, params.type));
    }
    if (params.project) {
      conds.push(this.#taggedWithProject((await this.resolveProject(params.project, undefined, viewer)).id));
    }

    const [rows, projectRows, teamRows, teamMemberRows, ownerRows, pageRows, eventRows, links] = await this.#db.transaction(
      async (tx) =>
        [
          await tx
            .select()
            .from(reports)
            .where(and(...conds))
            .orderBy(desc(reports.updatedAt)),
          await tx.select().from(reportProjects),
          await tx.select().from(reportTeams),
          await tx.select().from(reportTeamMembers),
          await tx.select().from(reportOwners),
          await tx.select().from(reportPages).orderBy(asc(reportPages.sortOrder)),
          await tx.select().from(reportStatusEvents).orderBy(asc(reportStatusEvents.at), asc(reportStatusEvents.seq)),
          await readLinks(tx),
        ] as const,
      READ_SNAPSHOT
    );
    if (rows.length === 0) return [];

    const allProjects = projectRows.map(toReportProject);
    const membersByTeam = groupBy(teamMemberRows, (m) => m.teamId);
    const allTeams = teamRows.map((t) => toReportTeam(t, (membersByTeam.get(t.id) ?? []).map((m) => m.email)));
    const visCtx = buildVisibilityContext(viewer, allProjects, allTeams);

    const apiKey = this.env.OPENAI_API_KEY;
    const embedFn = opts?.embed ?? (apiKey ? fetchOpenAiEmbedding : null);
    const queryVec = embedFn ? await embedFn(query, apiKey ?? "custom") : null;

    const owners = groupBy(ownerRows, (o) => o.reportId);
    const pages = groupBy(pageRows, (p) => p.reportId);
    const events = groupBy(eventRows, (e) => e.reportId);

    const readablePairs: { row: ReportRow; report: Report }[] = [];
    for (const row of rows) {
      const report = toReport(
        row,
        (owners.get(row.id) ?? []).map((o) => o.email),
        pages.get(row.id) ?? [],
        events.get(row.id) ?? [],
        links.get(row.id)
      );
      if (canViewerReadReport(viewer, report, visCtx)) {
        readablePairs.push({ row, report });
      }
    }
    if (readablePairs.length === 0) return [];

    const vectors = new Map<string, number[]>();
    const missing: ReportRow[] = [];
    for (const { row } of readablePairs) {
      if (Array.isArray(row.embedding) && row.embedding.length > 0 && row.embeddingModel === EMBEDDING_MODEL) {
        vectors.set(row.id, row.embedding);
      } else {
        missing.push(row);
      }
    }

    // Lazily backfill up to 12 missing embeddings on demand so older reports get semantic recall.
    if (queryVec && embedFn && missing.length > 0) {
      const toBackfill = missing.slice(0, 12);
      for (let i = 0; i < toBackfill.length; i += 4) {
        const batch = toBackfill.slice(i, i + 4);
        await Promise.all(
          batch.map(async (row) => {
            const vec = await embedFn(embeddingTextForReport(row), apiKey ?? "custom");
            if (!vec) return;
            vectors.set(row.id, vec);
            await this.#db
              .update(reports)
              .set({ embedding: vec, embeddingModel: EMBEDDING_MODEL })
              .where(eq(reports.id, row.id))
              .catch(() => undefined);
          })
        );
      }
    }

    const appUrl = this.env.APP_URL.replace(/\/+$/, "");

    const scored: SimilarReportMatch[] = [];
    for (const { row, report } of readablePairs) {
      const lex = lexicalSimilarity(query, row.title, row.body);
      const vec = queryVec ? vectors.get(row.id) : undefined;
      let score: number;
      let matchType: "semantic" | "lexical";
      if (queryVec && vec && vec.length === queryVec.length) {
        const cos = cosineSimilarity(queryVec, vec);
        // Semantic similarity carries 80% weight; lexical overlap reinforces exact phrasing.
        score = Math.min(1, cos * 0.8 + lex * 0.2 + (lex >= 0.95 ? 0.15 : 0));
        matchType = "semantic";
      } else {
        score = lex;
        matchType = "lexical";
      }
      const threshold = params.minScore ?? (matchType === "semantic" ? 0.42 : 0.25);
      if (score < threshold) continue;
      const isPublicReport = isReportPubliclyVisible(report, visCtx);
      scored.push({
        report,
        score: Number(score.toFixed(4)),
        matchType,
        publicUrl: isPublicReport ? `${appUrl}/r/${row.number}` : null,
      });
    }

    scored.sort((a, b) => b.score - a.score || b.report.updatedAt.localeCompare(a.report.updatedAt));
    return scored.slice(0, limit);
  }

  /** By id, or by number ("12" or "#12"). Private cross-team reports return 404 so existence never leaks. */
  async get(ref: string, viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<Report> {
    const row = await this.#findRow(ref);
    if (!row) throw new HttpError(404, `Report ${ref} not found`);
    const report = await this.#withDetails(row);
    if (!viewer.isSuperAdmin) {
      const visCtx = await this.#visibilityContext(viewer);
      if (!canViewerReadReport(viewer, report, visCtx)) {
        throw new HttpError(404, `Report ${ref} not found`);
      }
    }
    return report;
  }

  async #assertCanMutate(ref: string, viewer: VisibilityViewer): Promise<Report> {
    const report = await this.get(ref, viewer);
    if (!viewer.isSuperAdmin) {
      const visCtx = await this.#visibilityContext(viewer);
      if (!canViewerMutateReport(viewer, report, visCtx)) {
        throw new HttpError(403, "You can view and comment on public items from other teams, but only team members or admins can edit them.");
      }
    }
    return report;
  }

  /**
   * `pages`: tabs made with the report, in this order, always private (the
   * route checks titles are unique). `pinnedPage`: one of their titles to show
   * first, or "overview" / left out for the body.
   */
  async create(
    input: CreateReportInput & { pages?: { title: string; body: string }[]; pinnedPage?: string },
    by: { actor: string; source: string; byPerson?: boolean; viewer?: VisibilityViewer }
  ): Promise<ReportChange> {
    if (by.byPerson === false && input.target !== undefined && input.target !== null && input.target.trim() !== "") {
      throw new HttpError(403, "Only a person signed in to Orbit can set a target window.");
    }
    const viewer = by.viewer ?? SUPER_ADMIN_VIEWER;
    const owners = this.#checkUsers(input.owners ?? [], "Owners");
    const listed = input.projects ? await this.#resolveProjectIds(input.projects, viewer) : [];
    const primary = input.project ? (await this.resolveProject(input.project, undefined, viewer)).id : null;
    const projectIds = primary ? [primary, ...listed.filter((p) => p !== primary)] : listed;
    const teamIds = input.teams ? await this.#resolveTeamIds(input.teams, viewer) : [];
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const status = input.status ?? "new";
    const sortOrder = await this.#topOfColumn(input.type, status);
    let order: string | null = null;
    const pages = (input.pages ?? []).map((p) => {
      order = midpointOrder(order, null);
      return {
        id: crypto.randomUUID(),
        reportId: id,
        title: p.title,
        body: p.body,
        sortOrder: order,
        createdBy: by.actor,
        createdAt: now,
        updatedAt: now,
      };
    });
    const pin = input.pinnedPage?.trim().toLowerCase();
    const pinnedPageId = pin && pin !== "overview" ? (pages.find((p) => p.title.toLowerCase() === pin)?.id ?? null) : null;

    // One transaction: the counter bump locks its row until the insert that
    // uses the number commits, so concurrent creates get consecutive numbers.
    try {
      await this.#db.transaction(async (tx) => {
        const number = await this.#allocateNumber(tx);
        await tx.insert(reports).values({
          id,
          number,
          type: input.type,
          title: input.title,
          body: input.body ?? "",
          status,
          priority: input.priority ?? null,
          projectId: projectIds[0] ?? null,
          reporter: input.reporter || null,
          source: input.source || by.source,
          hiddenFromPublic: input.hiddenFromPublic ? 1 : 0,
          needsInfo: input.needsInfo ? 1 : 0,
          target: input.target?.trim() || null,
          sortOrder,
          createdBy: by.actor,
          createdAt: now,
          updatedAt: now,
          statusChangedAt: now,
        });
        await tx.insert(reportStatusEvents).values({ id: crypto.randomUUID(), reportId: id, status, at: now });
        if (owners.length > 0) await tx.insert(reportOwners).values(owners.map((email) => ({ reportId: id, email })));
        await writeLinks(tx, id, projectIds, teamIds);
        if (pages.length > 0) await tx.insert(reportPages).values(pages);
        // After the pages: pinned_page_id references them.
        if (pinnedPageId) await tx.update(reports).set({ pinnedPageId }).where(eq(reports.id, id));
      });
    } catch (err) {
      // A project or team deleted since it was looked up.
      if ((projectIds.length > 0 || teamIds.length > 0) && isForeignKeyViolation(err)) {
        throw new HttpError(400, "A project or team you picked no longer exists.");
      }
      throw err;
    }

    const report = await this.get(id);
    this.#scheduleEmbedding(report);
    return { report, events: [{ event: "report.created", report }] };
  }

  /**
   * `byPerson`: a signed-in Orbit user. API tokens and MCP (an AI acting for
   * someone) can't put an existing report on the public board: they can't
   * un-hide one, and one they move into a public project arrives hidden, so
   * a person decides whether it shows.
   *
   * Everything that depends on the report's current state (visibility,
   * pages, status, sort order, the time) is read after locking its row, so
   * two concurrent updates can't both act on the same old state: a status
   * change goes on the timeline once, and a check passed before someone
   * else's change can't be written over it.
   */
  async update(
    ref: string,
    input: UpdateReportInput,
    opts: { byPerson: boolean; allowTarget?: boolean; viewer?: VisibilityViewer }
  ): Promise<ReportChange> {
    if (!(opts.allowTarget ?? opts.byPerson) && input.target !== undefined) {
      throw new HttpError(403, "Only a person signed in to Orbit can set a target window.");
    }
    const viewer = opts.viewer ?? SUPER_ADMIN_VIEWER;
    const found = await this.#assertCanMutate(ref, viewer);
    // Checks that don't depend on the report itself.
    const owners = input.owners !== undefined ? this.#checkUsers(input.owners, "Owners") : undefined;
    const primary =
      input.project === undefined ? undefined : input.project === null ? null : (await this.resolveProject(input.project, undefined, viewer)).id;
    const listed = input.projects !== undefined ? await this.#resolveProjectIds(input.projects, viewer) : undefined;
    const teamIds = input.teams !== undefined ? await this.#resolveTeamIds(input.teams, viewer) : undefined;

    let before!: Report;
    try {
      await this.#db.transaction(async (tx) => {
        const [row] = await tx.select().from(reports).where(eq(reports.id, found.id)).for("update");
        if (!row) throw new HttpError(404, `Report ${ref} not found`);
        if (!opts.byPerson && input.hiddenFromPublic === false && row.hiddenFromPublic === 1) {
          throw new HttpError(403, "Only a person signed in to Orbit can show a report on In the Works, the public board.");
        }
        before = await this.#withDetails(row, tx);
        const now = new Date().toISOString();

        const set: Partial<ReportRow> = { updatedAt: now };
        if (input.type !== undefined) set.type = input.type;
        if (input.title !== undefined) set.title = input.title;
        if (input.body !== undefined) set.body = input.body;
        if (input.priority !== undefined) set.priority = input.priority;
        if (input.reporter !== undefined) set.reporter = input.reporter || null;
        if (input.hiddenFromPublic !== undefined) set.hiddenFromPublic = input.hiddenFromPublic ? 1 : 0;
        if (input.needsInfo !== undefined) set.needsInfo = input.needsInfo ? 1 : 0;
        if (input.target !== undefined) set.target = input.target?.trim() || null;
        // `projects` is the exact list (`project` with it picks the primary);
        // `project` alone swaps the primary and keeps the rest; null alone
        // removes the primary, and the next one (if any) becomes primary.
        const had = before.projectIds;
        let projectIds: string[] | undefined;
        if (listed !== undefined) projectIds = primary ? [primary, ...listed.filter((p) => p !== primary)] : listed;
        else if (primary === null) projectIds = had.slice(1);
        else if (primary !== undefined) {
          projectIds = had.includes(primary) ? [primary, ...had.filter((p) => p !== primary)] : [primary, ...had.slice(1)];
        }
        const projectsChanged = projectIds !== undefined && projectIds.join(",") !== had.join(",");
        if (projectIds && projectsChanged) {
          set.projectId = projectIds[0] ?? null;
          const added = projectIds.filter((p) => !had.includes(p));
          if (!opts.byPerson && added.length > 0) {
            // Read the flags under a share lock: a project (or its owning team)
            // made public at this moment waits for this commit, so the move can't slip past.
            const targets = await tx
              .select({ id: reportProjects.id, isPublic: reportProjects.isPublic, teamId: reportProjects.teamId })
              .from(reportProjects)
              .where(inArray(reportProjects.id, added))
              .for("share");
            if (targets.length !== added.length) throw new HttpError(400, "A project you picked no longer exists.");
            const addedProjectTeamIds = targets.map((t) => t.teamId).filter((t): t is string => Boolean(t));
            let projectTeamIsPublic = false;
            if (addedProjectTeamIds.length > 0) {
              const owningTeams = await tx
                .select({ id: reportTeams.id, isPublic: reportTeams.isPublic })
                .from(reportTeams)
                .where(inArray(reportTeams.id, addedProjectTeamIds))
                .for("share");
              projectTeamIsPublic = owningTeams.some((t) => t.isPublic === 1);
            }
            if (targets.some((t) => t.isPublic === 1) || projectTeamIsPublic) set.hiddenFromPublic = 1;
          }
        }
        if (teamIds !== undefined) {
          const addedTeams = teamIds.filter((tid) => !before.teamIds.includes(tid));
          if (!opts.byPerson && addedTeams.length > 0) {
            const targetTeams = await tx
              .select({ id: reportTeams.id, isPublic: reportTeams.isPublic })
              .from(reportTeams)
              .where(inArray(reportTeams.id, addedTeams))
              .for("share");
            if (targetTeams.length !== addedTeams.length) throw new HttpError(400, "A team you picked no longer exists.");
            if (targetTeams.some((t) => t.isPublic === 1)) set.hiddenFromPublic = 1;
          }
        }
        // Belt and braces: whatever the input, a token or MCP never un-hides a report.
        if (!opts.byPerson && row.hiddenFromPublic === 1) delete set.hiddenFromPublic;
        if (input.pinnedPageId !== undefined) {
          // A page of this report (by id, or exact title ignoring case), or null for the Overview.
          if (input.pinnedPageId === null) set.pinnedPageId = null;
          else set.pinnedPageId = pinnablePage(before, input.pinnedPageId).id;
        }
        if (input.status !== undefined && input.status !== row.status) {
          set.status = input.status;
          set.statusChangedAt = now;
        }
        const type = set.type ?? row.type;
        const status = set.status ?? row.status;
        if (input.sortOrder !== undefined) set.sortOrder = input.sortOrder;
        else if (type !== row.type || status !== row.status) set.sortOrder = await this.#topOfColumn(type, status, row.id, tx);

        await tx.update(reports).set(set).where(eq(reports.id, row.id));
        // Every real status change goes on the timeline, moves back included.
        if (set.status !== undefined) {
          await tx.insert(reportStatusEvents).values({ id: crypto.randomUUID(), reportId: row.id, status: set.status, at: now });
        }
        if (owners !== undefined) await tx.delete(reportOwners).where(eq(reportOwners.reportId, row.id));
        if (owners && owners.length > 0) {
          await tx.insert(reportOwners).values(owners.map((email) => ({ reportId: row.id, email })));
        }
        await writeLinks(tx, row.id, projectsChanged ? projectIds : undefined, teamIds);
      });
    } catch (err) {
      // The pinned page went away after all (the lock makes this unlikely): a 400, not a 500.
      if (input.pinnedPageId && isForeignKeyViolation(err)) {
        throw new HttpError(400, `pinnedPageId: "${input.pinnedPageId.trim()}" is no longer a page of this report.`);
      }
      // A project or team deleted since it was looked up.
      if ((listed !== undefined || primary || teamIds !== undefined) && isForeignKeyViolation(err)) {
        throw new HttpError(400, "A project or team you picked no longer exists.");
      }
      throw err;
    }

    const report = await this.get(found.id);
    const events: ReportEventDraft[] = [];
    if (report.status !== before.status) {
      events.push({ event: "report.status_changed", report, previous: { status: before.status } });
    }
    if (report.owners.join(",") !== before.owners.join(",")) {
      events.push({ event: "report.owners_changed", report, previous: { owners: before.owners } });
    }
    // Reordering within a column (sortOrder alone) is not news for a webhook.
    const fields = [
      "type",
      "title",
      "body",
      "priority",
      "projectId",
      "reporter",
      "hiddenFromPublic",
      "needsInfo",
      "target",
      "pinnedPageId",
    ] as const;
    const linksChanged =
      report.projectIds.join(",") !== before.projectIds.join(",") || report.teamIds.join(",") !== before.teamIds.join(",");
    if (linksChanged) {
      events.push({ event: "report.updated", report, previous: { projectIds: before.projectIds, teamIds: before.teamIds } });
    } else if (fields.some((f) => report[f] !== before[f])) {
      events.push({ event: "report.updated", report });
    }
    if (report.type !== before.type || report.title !== before.title || report.body !== before.body) {
      this.#scheduleEmbedding(report);
    }
    return { report, events };
  }

  async remove(ref: string, viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<ReportChange> {
    const report = await this.#assertCanMutate(ref, viewer);
    await this.#db.transaction(async (tx) => {
      await lockReport(tx, report.id);
      await tx.delete(reportOwners).where(eq(reportOwners.reportId, report.id));
      await tx.delete(reportProjectLinks).where(eq(reportProjectLinks.reportId, report.id));
      await tx.delete(reportTeamLinks).where(eq(reportTeamLinks.reportId, report.id));
      await tx.delete(reportPages).where(eq(reportPages.reportId, report.id));
      await tx.delete(reportStatusEvents).where(eq(reportStatusEvents.reportId, report.id));
      await tx.delete(reports).where(eq(reports.id, report.id));
    });
    return { report, events: [{ event: "report.deleted", report }] };
  }

  // Pages: extra markdown tabs after the main body. Any change counts as a
  // report update (updatedAt, and a report.updated webhook).

  async addPage(
    ref: string,
    input: CreateReportPageInput,
    actor: string,
    viewer: VisibilityViewer = SUPER_ADMIN_VIEWER
  ): Promise<ReportPageChange> {
    const before = await this.#assertCanMutate(ref, viewer);
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    // New pages go after the last one.
    const last = before.pages.at(-1)?.sortOrder ?? null;
    await this.#db.transaction(async (tx) => {
      await lockReport(tx, before.id);
      await tx.insert(reportPages).values({
        id,
        reportId: before.id,
        title: input.title,
        body: input.body ?? "",
        sortOrder: midpointOrder(last, null),
        createdBy: actor,
        createdAt: now,
        updatedAt: now,
      });
      await tx.update(reports).set({ updatedAt: now }).where(eq(reports.id, before.id));
    });
    return this.#pageChange(before.id, id);
  }

  /**
   * `byPerson`: a signed-in Orbit user. Only a person can put a page on the
   * public board; tokens and MCP may only make one private again.
   */
  async updatePage(
    ref: string,
    pageRef: string,
    input: UpdateReportPageInput,
    opts: { byPerson: boolean; viewer?: VisibilityViewer }
  ): Promise<ReportPageChange> {
    if (input.isPublic === true && !opts.byPerson) {
      throw new HttpError(403, "Only a person signed in to Orbit can make a report page public.");
    }
    const before = await this.#assertCanMutate(ref, opts.viewer ?? SUPER_ADMIN_VIEWER);
    const page = this.#findPage(before, pageRef);
    const now = new Date().toISOString();
    // Only the fields sent change: a concurrent edit of another field (or of
    // isPublic by someone else) is never written back with a stale value.
    const set: Partial<PageRow> = { updatedAt: now };
    if (input.title !== undefined) set.title = input.title;
    if (input.body !== undefined) set.body = input.body;
    if (input.isPublic !== undefined) set.isPublic = input.isPublic ? 1 : 0;
    if (input.sortOrder !== undefined) set.sortOrder = input.sortOrder;
    await this.#db.transaction(async (tx) => {
      await lockReport(tx, before.id);
      const [current] = await tx
        .select({ id: reportPages.id })
        .from(reportPages)
        .where(and(eq(reportPages.id, page.id), eq(reportPages.reportId, before.id)))
        .for("update");
      if (!current) throw new HttpError(404, `Report #${before.number} has no page "${pageRef.trim()}".`);
      await tx.update(reportPages).set(set).where(eq(reportPages.id, page.id));
      await tx.update(reports).set({ updatedAt: now }).where(eq(reports.id, before.id));
    });
    return this.#pageChange(before.id, page.id);
  }

  async deletePage(ref: string, pageRef: string, viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<ReportChange> {
    const before = await this.#assertCanMutate(ref, viewer);
    const page = this.#findPage(before, pageRef);
    const now = new Date().toISOString();
    await this.#db.transaction(async (tx) => {
      await lockReport(tx, before.id);
      await tx.delete(reportPages).where(and(eq(reportPages.id, page.id), eq(reportPages.reportId, before.id)));
      await tx.update(reports).set({ updatedAt: now }).where(eq(reports.id, before.id));
    });
    const report = await this.get(before.id);
    return { report, events: [{ event: "report.updated", report }] };
  }

  async #pageChange(reportId: string, pageId: string): Promise<ReportPageChange> {
    const report = await this.get(reportId);
    const page = report.pages.find((p) => p.id === pageId)!;
    return { page, report, events: [{ event: "report.updated", report }] };
  }

  // Comments: flat per-tab threads (Overview has pageId null; extra tabs use their page id)

  async listComments(ref: string, pageRef?: string, viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<ReportComment[]> {
    const report = await this.get(ref, viewer);
    const conds: SQL[] = [eq(reportComments.reportId, report.id)];
    if (pageRef !== undefined && pageRef.trim() !== "") {
      const target = this.#resolveCommentPageId(report, pageRef);
      conds.push(target === null ? isNull(reportComments.pageId) : eq(reportComments.pageId, target));
    }
    const rows = await this.#db
      .select()
      .from(reportComments)
      .where(and(...conds))
      .orderBy(asc(reportComments.createdAt), asc(reportComments.id));
    return rows.map(toReportComment);
  }

  async addComment(
    ref: string,
    input: CreateReportCommentInput,
    actor: { name: string | null; email: string | null },
    viewer: VisibilityViewer = SUPER_ADMIN_VIEWER
  ): Promise<ReportCommentChange> {
    const before = await this.get(ref, viewer);
    const pageId = this.#resolveCommentPageId(before, input.pageId ?? null);
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const row: CommentRow = {
      id,
      reportId: before.id,
      pageId,
      body: input.body.trim(),
      authorName: actor.name?.trim() || null,
      authorEmail: actor.email?.trim().toLowerCase() || null,
      createdAt: now,
      updatedAt: now,
    };
    await this.#db.transaction(async (tx) => {
      await lockReport(tx, before.id);
      if (pageId) {
        const [exists] = await tx
          .select({ id: reportPages.id })
          .from(reportPages)
          .where(and(eq(reportPages.id, pageId), eq(reportPages.reportId, before.id)))
          .limit(1);
        if (!exists) throw new HttpError(404, `Report #${before.number} has no page "${input.pageId}".`);
      }
      await tx.insert(reportComments).values(row);
      await tx.update(reports).set({ updatedAt: now }).where(eq(reports.id, before.id));
    });
    const report = await this.get(before.id);
    return { comment: toReportComment(row), report, events: [{ event: "report.updated", report }] };
  }

  async updateComment(
    ref: string,
    commentId: string,
    body: string,
    viewer: VisibilityViewer = SUPER_ADMIN_VIEWER
  ): Promise<ReportCommentChange> {
    const before = await this.get(ref, viewer);
    const canMutate = viewer.isSuperAdmin || canViewerMutateReport(viewer, before, await this.#visibilityContext(viewer));
    const viewerEmail = viewer.email?.trim().toLowerCase() ?? null;
    const now = new Date().toISOString();
    const updated = await this.#db.transaction(async (tx) => {
      await lockReport(tx, before.id);
      const [existing] = await tx
        .select()
        .from(reportComments)
        .where(and(eq(reportComments.id, commentId), eq(reportComments.reportId, before.id)))
        .limit(1);
      if (!existing) throw new HttpError(404, "Comment not found.");
      if (!canMutate && (!viewerEmail || existing.authorEmail?.toLowerCase() !== viewerEmail)) {
        throw new HttpError(403, "You can only edit your own comments on public items from other teams.");
      }
      const [row] = await tx
        .update(reportComments)
        .set({ body: body.trim(), updatedAt: now })
        .where(and(eq(reportComments.id, commentId), eq(reportComments.reportId, before.id)))
        .returning();
      if (!row) throw new HttpError(404, "Comment not found.");
      await tx.update(reports).set({ updatedAt: now }).where(eq(reports.id, before.id));
      return row;
    });
    const report = await this.get(before.id);
    return { comment: toReportComment(updated), report, events: [{ event: "report.updated", report }] };
  }

  async deleteComment(ref: string, commentId: string, viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<ReportChange> {
    const before = await this.get(ref, viewer);
    const canMutate = viewer.isSuperAdmin || canViewerMutateReport(viewer, before, await this.#visibilityContext(viewer));
    const viewerEmail = viewer.email?.trim().toLowerCase() ?? null;
    const now = new Date().toISOString();
    await this.#db.transaction(async (tx) => {
      await lockReport(tx, before.id);
      const [existing] = await tx
        .select({ id: reportComments.id, authorEmail: reportComments.authorEmail })
        .from(reportComments)
        .where(and(eq(reportComments.id, commentId), eq(reportComments.reportId, before.id)))
        .limit(1);
      if (!existing) throw new HttpError(404, "Comment not found.");
      if (!canMutate && (!viewerEmail || existing.authorEmail?.toLowerCase() !== viewerEmail)) {
        throw new HttpError(403, "You can only delete your own comments on public items from other teams.");
      }
      await tx.delete(reportComments).where(and(eq(reportComments.id, commentId), eq(reportComments.reportId, before.id)));
      await tx.update(reports).set({ updatedAt: now }).where(eq(reports.id, before.id));
    });
    const report = await this.get(before.id);
    return { report, events: [{ event: "report.updated", report }] };
  }

  /** Resolves a public report row and its public page ids; throws 404 if not visible on In the Works. */
  async #publicReportContext(number: number): Promise<{ report: ReportRow; publicPageIds: Set<string> }> {
    const [found] = await this.#db
      .select()
      .from(reports)
      .where(and(eq(reports.number, number), this.#publiclyVisible()))
      .limit(1);
    if (!found) throw new HttpError(404, "Report not found.");
    const pages = await this.#db
      .select({ id: reportPages.id })
      .from(reportPages)
      .where(and(eq(reportPages.reportId, found.id), eq(reportPages.isPublic, 1)));
    return { report: found, publicPageIds: new Set(pages.map((p) => p.id)) };
  }

  /** Whether a public report exists by number (used to gate open file uploads on public comments). */
  async isPublicReportNumber(number: number): Promise<boolean> {
    const [found] = await this.#db
      .select({ id: reports.id })
      .from(reports)
      .where(and(eq(reports.number, number), this.#publiclyVisible()))
      .limit(1);
    return Boolean(found);
  }

  /** Public comments for Overview and public pages only. Private page comments are never returned. */
  async publicComments(number: number, pageId?: string): Promise<PublicReportComment[]> {
    const { report, publicPageIds } = await this.#publicReportContext(number);
    const wanted = pageId?.trim();
    if (wanted && wanted.toLowerCase() !== "overview" && !publicPageIds.has(wanted)) {
      throw new HttpError(404, "Tab not found.");
    }
    const rows = await this.#db
      .select()
      .from(reportComments)
      .where(eq(reportComments.reportId, report.id))
      .orderBy(asc(reportComments.createdAt), asc(reportComments.id));
    return rows
      .filter((r) => {
        const visible = r.pageId === null || publicPageIds.has(r.pageId);
        if (!visible) return false;
        if (!wanted) return true;
        return wanted.toLowerCase() === "overview" ? r.pageId === null : r.pageId === wanted;
      })
      .map((r) => toPublicComment(r, this.env.PUBLIC_FILES_ORIGIN));
  }

  /** Open friction-free comment on a public report's Overview or public tab. */
  async addPublicComment(
    number: number,
    input: CreateReportCommentInput,
    actor?: { name: string | null; email: string | null }
  ): Promise<PublicReportComment> {
    const { report, publicPageIds } = await this.#publicReportContext(number);
    const rawPage = input.pageId?.trim() || null;
    const pageId = !rawPage || rawPage.toLowerCase() === "overview" ? null : rawPage;
    if (pageId && !publicPageIds.has(pageId)) {
      throw new HttpError(404, "Tab not found.");
    }
    const now = new Date().toISOString();
    const row: CommentRow = {
      id: crypto.randomUUID(),
      reportId: report.id,
      pageId,
      body: input.body.trim(),
      authorName: actor?.name?.trim() || null,
      authorEmail: actor?.email?.trim().toLowerCase() || null,
      createdAt: now,
      updatedAt: now,
    };
    await this.#db.transaction(async (tx) => {
      await lockReport(tx, report.id);
      if (pageId) {
        const [exists] = await tx
          .select({ id: reportPages.id })
          .from(reportPages)
          .where(and(eq(reportPages.id, pageId), eq(reportPages.reportId, report.id), eq(reportPages.isPublic, 1)))
          .limit(1);
        if (!exists) throw new HttpError(404, "Tab not found.");
      }
      await tx.insert(reportComments).values(row);
      await tx.update(reports).set({ updatedAt: now }).where(eq(reports.id, report.id));
    });
    return toPublicComment(row, this.env.PUBLIC_FILES_ORIGIN);
  }

  // Settings (owner only; the route checks)

  async getSettings(): Promise<ReportSettings> {
    const rows = await this.#db
      .select()
      .from(reportSettings)
      .where(inArray(reportSettings.key, [WEBHOOK_URL_KEY, WEBHOOK_SECRET_KEY]));
    const get = (key: string) => rows.find((r) => r.key === key)?.value || null;
    return { webhookUrl: get(WEBHOOK_URL_KEY), webhookSecret: get(WEBHOOK_SECRET_KEY) };
  }

  async updateSettings(input: { webhookUrl?: string | null; rotateSecret?: boolean }): Promise<ReportSettings> {
    const current = await this.getSettings();
    const webhookUrl = input.webhookUrl === undefined ? current.webhookUrl : input.webhookUrl;
    // A webhook is never sent unsigned: setting a URL makes a secret if there is none.
    const webhookSecret = input.rotateSecret || (webhookUrl && !current.webhookSecret) ? randomHex(32) : current.webhookSecret;
    const upsert = (tx: Executor, key: string, value: string | null) =>
      tx.insert(reportSettings).values({ key, value }).onConflictDoUpdate({ target: reportSettings.key, set: { value } });
    await this.#db.transaction(async (tx) => {
      await upsert(tx, WEBHOOK_URL_KEY, webhookUrl);
      await upsert(tx, WEBHOOK_SECRET_KEY, webhookSecret);
    });
    return { webhookUrl, webhookSecret };
  }

  // Public notice board

  async publicBoard(teamFilter?: string): Promise<PublicBoardPayload> {
    const [allProjects, allTeams] = await Promise.all([this.#listAllProjects(), this.#listAllTeams()]);
    const publicTeams = allTeams.filter((t) => t.isPublic);
    const publicTeamById = new Map(publicTeams.map((t) => [t.id, t]));
    const publicTeamIds = new Set(publicTeams.map((t) => t.id));
    const publicProjects = allProjects.filter((p) => p.isPublic || (p.teamId != null && publicTeamIds.has(p.teamId)));
    const publicProjectById = new Map(publicProjects.map((p) => [p.id, p]));
    const allProjectsById = new Map(allProjects.map((p) => [p.id, p]));

    const serializedTeams = publicTeams.map(toPublicTeam);

    if (publicProjects.length === 0 && publicTeams.length === 0) {
      return { reports: [], projects: [], teams: [] };
    }

    let matchedTeam: ReportTeam | null = null;
    if (teamFilter && teamFilter.trim() !== "") {
      const needle = teamFilter.trim().toLowerCase();
      matchedTeam =
        publicTeams.find((t) => t.slug.toLowerCase() === needle || t.id === teamFilter.trim() || t.name.toLowerCase() === needle) ??
        null;
      if (!matchedTeam) {
        // Unknown or private team: return empty items without leaking private team existence.
        return { reports: [], projects: [], teams: serializedTeams };
      }
    }

    // On the board when not hidden AND in a public project or public team.
    // Names of private projects, private teams, member emails, owners and reporters never leave.
    const [rows, allLinks] = await this.#db.transaction(
      async (tx) =>
        [
          await tx
            .select()
            .from(reports)
            .where(this.#publiclyVisible())
            .orderBy(asc(reports.sortOrder), desc(reports.number)),
          await readLinks(tx),
        ] as const,
      READ_SNAPSHOT
    );

    const filteredRows = matchedTeam
      ? rows.filter((r) => {
          const links = allLinks.get(r.id) ?? NO_LINKS;
          return effectiveReportTeamIds(links, allProjectsById).includes(matchedTeam!.id);
        })
      : rows;

    const ids = filteredRows.map((r) => r.id);
    // Statuses and times only: safe for the public board.
    const events = groupBy(await this.#events(ids), (e) => e.reportId);
    // Public pages only, masked like the body.
    const pages = groupBy(await this.#publicPages(ids), (p) => p.reportId);
    const publicCommentsRef = await this.#publicCommentRefs(ids);
    const commentsByReport = groupBy(publicCommentsRef, (c) => c.reportId);

    const visibleProjects = matchedTeam
      ? publicProjects.filter((p) => p.teamId === matchedTeam!.id || p.teamId == null)
      : publicProjects;

    return {
      reports: filteredRows.map((r) => {
        const links = allLinks.get(r.id) ?? NO_LINKS;
        const own = links.projectIds
          .map((pid) => publicProjectById.get(pid))
          .filter((p): p is ReportProject => Boolean(p))
          .map((p) => ({ name: p.name, color: p.color }));
        const effectivePublicTeams = effectiveReportTeamIds(links, allProjectsById)
          .map((tid) => publicTeamById.get(tid))
          .filter((t): t is ReportTeam => Boolean(t))
          .map(toPublicTeam);
        const pubPages = pages.get(r.id) ?? [];
        const pubPageIds = new Set(pubPages.map((p) => p.id));
        const visibleComments = (commentsByReport.get(r.id) ?? []).filter((c) => c.pageId === null || pubPageIds.has(c.pageId));
        const counts = commentCountMap(visibleComments);
        return {
          number: r.number,
          type: r.type as ReportType,
          title: maskEmails(r.title),
          body: publicReportBody(r.body, this.env.PUBLIC_FILES_ORIGIN),
          status: r.status as ReportStatus,
          priority: (r.priority as ReportPriority | null) ?? null,
          project: own[0] ?? null,
          projects: own,
          ...(effectivePublicTeams.length > 0 ? { teams: effectivePublicTeams } : {}),
          needsInfo: r.needsInfo === 1,
          target: r.target ? maskEmails(r.target) : null,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          pinnedPageId: r.pinnedPageId && pubPages.some((p) => p.id === r.pinnedPageId) ? r.pinnedPageId : null,
          pages: pubPages.map((p) => ({ id: p.id, title: maskEmails(p.title), body: publicReportBody(p.body, this.env.PUBLIC_FILES_ORIGIN) })),
          timeline: toTimeline(events.get(r.id) ?? []),
          ...(Object.keys(counts).length > 0 ? { commentCounts: counts } : {}),
        };
      }),
      projects: visibleProjects.map((p) => ({ name: p.name, color: p.color, teamId: p.teamId ?? null })),
      teams: serializedTeams,
    };
  }

  /** Whether some report on the public board, a public page, or a public comment links to this uploaded file. */
  async isPublicFile(fileId: string): Promise<boolean> {
    const needle = `${PRIVATE_FILE_PATH}${fileId}/`;
    const visible = this.#publiclyVisible();
    const [inBody] = await this.#db
      .select({ id: reports.id })
      .from(reports)
      .where(and(visible, sql`strpos(${reports.body}, ${needle}) > 0`))
      .limit(1);
    if (inBody) return true;
    const [inPage] = await this.#db
      .select({ id: reportPages.id })
      .from(reportPages)
      .innerJoin(reports, eq(reportPages.reportId, reports.id))
      .where(and(visible, eq(reportPages.isPublic, 1), sql`strpos(${reportPages.body}, ${needle}) > 0`))
      .limit(1);
    if (inPage) return true;
    const [inOverviewComment] = await this.#db
      .select({ id: reportComments.id })
      .from(reportComments)
      .innerJoin(reports, eq(reportComments.reportId, reports.id))
      .where(and(visible, isNull(reportComments.pageId), sql`strpos(${reportComments.body}, ${needle}) > 0`))
      .limit(1);
    if (inOverviewComment) return true;
    const [inPageComment] = await this.#db
      .select({ id: reportComments.id })
      .from(reportComments)
      .innerJoin(reports, eq(reportComments.reportId, reports.id))
      .innerJoin(reportPages, eq(reportComments.pageId, reportPages.id))
      .where(and(visible, eq(reportPages.isPublic, 1), sql`strpos(${reportComments.body}, ${needle}) > 0`))
      .limit(1);
    return Boolean(inPageComment);
  }

  // Helpers

  /** Reports tagged with this project, primary or not. */
  #taggedWithProject(projectId: string): SQL {
    return inArray(
      reports.id,
      this.#db.select({ id: reportProjectLinks.reportId }).from(reportProjectLinks).where(eq(reportProjectLinks.projectId, projectId))
    );
  }

  /**
   * On In the Works (and readable cross-team): not hidden, and linked to at
   * least one public project OR public team (directly or via a project's teamId).
   */
  #publiclyVisible(): SQL {
    return and(
      eq(reports.hiddenFromPublic, 0),
      or(
        inArray(
          reports.id,
          this.#db
            .select({ id: reportProjectLinks.reportId })
            .from(reportProjectLinks)
            .innerJoin(reportProjects, eq(reportProjectLinks.projectId, reportProjects.id))
            .where(eq(reportProjects.isPublic, 1))
        ),
        inArray(
          reports.id,
          this.#db
            .select({ id: reportTeamLinks.reportId })
            .from(reportTeamLinks)
            .innerJoin(reportTeams, eq(reportTeamLinks.teamId, reportTeams.id))
            .where(eq(reportTeams.isPublic, 1))
        ),
        inArray(
          reports.id,
          this.#db
            .select({ id: reportProjectLinks.reportId })
            .from(reportProjectLinks)
            .innerJoin(reportProjects, eq(reportProjectLinks.projectId, reportProjects.id))
            .innerJoin(reportTeams, eq(reportProjects.teamId, reportTeams.id))
            .where(eq(reportTeams.isPublic, 1))
        )
      )
    )!;
  }

  /** Project refs (ids or names) to ids, in order, each once. */
  async #resolveProjectIds(refs: string[], viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<string[]> {
    if (refs.length === 0) return [];
    const known = await this.listProjects(viewer);
    const ids: string[] = [];
    for (const ref of refs) ids.push((await this.resolveProject(ref, known, viewer)).id);
    return [...new Set(ids)];
  }

  /** Team refs (ids, slugs or names) to ids, each once. */
  async #resolveTeamIds(refs: string[], viewer: VisibilityViewer = SUPER_ADMIN_VIEWER): Promise<string[]> {
    if (refs.length === 0) return [];
    const known = await this.listTeams(viewer);
    const ids: string[] = [];
    for (const ref of refs) ids.push((await this.resolveTeam(ref, known, viewer)).id);
    return [...new Set(ids)];
  }

  async #findRow(ref: string): Promise<ReportRow | undefined> {
    const wanted = ref.trim().replace(/^#/, "");
    const cond = /^\d{1,9}$/.test(wanted) ? eq(reports.number, Number(wanted)) : eq(reports.id, wanted);
    const [row] = await this.#db.select().from(reports).where(cond).limit(1);
    return row;
  }

  /** `inTx`: read in that open transaction (holding the report's lock) instead of a fresh snapshot. */
  async #withDetails(row: ReportRow, inTx?: Executor): Promise<Report> {
    const read = async (tx: Executor) =>
      [
        await tx.select().from(reportOwners).where(eq(reportOwners.reportId, row.id)),
        await tx.select().from(reportPages).where(eq(reportPages.reportId, row.id)).orderBy(asc(reportPages.sortOrder)),
        await this.#events([row.id], tx),
        await readLinks(tx, row.id),
        await tx.select({ pageId: reportComments.pageId }).from(reportComments).where(eq(reportComments.reportId, row.id)),
      ] as const;
    const [owners, pages, events, links, commentRefs] = inTx ? await read(inTx) : await this.#db.transaction(read, READ_SNAPSHOT);
    return toReport(
      row,
      owners.map((o) => o.email),
      pages,
      events,
      links.get(row.id),
      commentCountMap(commentRefs)
    );
  }

  /** Comment page refs for a set of reports (used for publicBoard comment counts). */
  async #publicCommentRefs(reportIds: string[]): Promise<{ reportId: string; pageId: string | null }[]> {
    const rows: { reportId: string; pageId: string | null }[] = [];
    for (let i = 0; i < reportIds.length; i += 500) {
      rows.push(
        ...(await this.#db
          .select({ reportId: reportComments.reportId, pageId: reportComments.pageId })
          .from(reportComments)
          .where(inArray(reportComments.reportId, reportIds.slice(i, i + 500))))
      );
    }
    return rows;
  }

  /** Resolves null / "overview" -> null, or an existing page id/title -> page.id. */
  #resolveCommentPageId(report: Report, pageRef: string | null): string | null {
    if (!pageRef) return null;
    const wanted = pageRef.trim();
    if (!wanted || wanted.toLowerCase() === "overview") return null;
    return this.#findPage(report, wanted).id;
  }

  /** The public pages of these reports, in tab order (one query, in chunks for long lists). */
  async #publicPages(reportIds: string[]): Promise<PageRow[]> {
    const rows: PageRow[] = [];
    for (let i = 0; i < reportIds.length; i += 500) {
      rows.push(
        ...(await this.#db
          .select()
          .from(reportPages)
          .where(and(inArray(reportPages.reportId, reportIds.slice(i, i + 500)), eq(reportPages.isPublic, 1)))
          .orderBy(asc(reportPages.sortOrder)))
      );
    }
    return rows;
  }

  /** Status events of these reports, oldest first (one query, in chunks for long lists). */
  async #events(reportIds: string[], db: Executor = this.#db): Promise<EventRow[]> {
    const rows: EventRow[] = [];
    for (let i = 0; i < reportIds.length; i += 500) {
      rows.push(
        ...(await db
          .select()
          .from(reportStatusEvents)
          .where(inArray(reportStatusEvents.reportId, reportIds.slice(i, i + 500)))
          .orderBy(asc(reportStatusEvents.at), asc(reportStatusEvents.seq)))
      );
    }
    return rows;
  }

  /** A report's page by id, or by exact title ignoring case (handy for an AI: "Proof"). */
  #findPage(report: Report, pageRef: string): ReportPage {
    const wanted = pageRef.trim();
    const page =
      report.pages.find((p) => p.id === wanted) ?? report.pages.find((p) => p.title.toLowerCase() === wanted.toLowerCase());
    if (page) return page;
    const titles = report.pages.map((p) => `"${p.title}"`).join(", ");
    throw new HttpError(404, `Report #${report.number} has no page "${wanted}".${titles ? ` Its pages: ${titles}.` : ""}`);
  }

  /** Owners and team members must be people who can sign in; unknown ones are named in a 400. */
  #checkUsers(emails: string[], who: "Owners" | "Team members"): string[] {
    const wanted = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
    const known = this.users().map((u) => u.email);
    const unknown = wanted.filter((e) => !known.includes(e));
    if (unknown.length > 0) {
      throw new HttpError(400, `Not Orbit users: ${unknown.join(", ")}. ${who} must be one of: ${known.join(", ")}.`);
    }
    return wanted;
  }

  /** A sort key above everything in the type+status column (new and moved reports go on top). */
  async #topOfColumn(type: string, status: string, excludeId?: string, db: Executor = this.#db): Promise<string> {
    const [first] = await db
      .select({ sortOrder: reports.sortOrder })
      .from(reports)
      .where(and(eq(reports.type, type), eq(reports.status, status), excludeId ? ne(reports.id, excludeId) : undefined))
      .orderBy(asc(reports.sortOrder))
      .limit(1);
    return midpointOrder(null, first?.sortOrder ?? null);
  }

  /**
   * Bumps the running number and returns it. Never below the highest number
   * in use, so it survives a missing or reset counter row; never reuses a
   * deleted one. The upsert locks the counter row until `tx` ends, so a
   * concurrent create waits, then reads the bumped value: numbers are unique
   * and consecutive (reports.number is UNIQUE as a backstop).
   */
  async #allocateNumber(tx: Executor): Promise<number> {
    const highest = sql`(SELECT COALESCE(MAX(${reports.number}), 0) FROM ${reports})`;
    const [row] = await tx
      .insert(reportSettings)
      .values({ key: NUMBER_KEY, value: sql`(${highest} + 1)::text` })
      .onConflictDoUpdate({
        target: reportSettings.key,
        set: { value: sql`(GREATEST(CAST(${reportSettings.value} AS INTEGER), ${highest}) + 1)::text` },
      })
      .returning({ value: reportSettings.value });
    const number = Number(row?.value);
    if (!Number.isInteger(number) || number < 1) throw new Error("Report number allocation failed");
    return number;
  }

  #scheduleEmbedding(report: { id: string; type: string; title: string; body: string }): void {
    const apiKey = this.env.OPENAI_API_KEY;
    if (!apiKey) return;
    waitUntil(refreshReportEmbedding(this.#db, apiKey, report), "report embedding");
  }
}

/** Validates an ISO-8601 date (YYYY-MM-DD) or timestamp query filter and normalizes to UTC ISO string. */
function parseSinceIso(raw: string, field: string): string {
  const trimmed = raw.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T00:00:00.000Z` : trimmed;
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) {
    throw new HttpError(400, `${field}: expected an ISO date (YYYY-MM-DD) or ISO timestamp.`);
  }
  return new Date(ms).toISOString();
}

/** The page `wanted` names (id, or exact title ignoring case), or a 400 listing the report's pages. */
function pinnablePage(report: Report, wanted: string): ReportPage {
  const ref = wanted.trim();
  const page = report.pages.find((p) => p.id === ref) ?? report.pages.find((p) => p.title.toLowerCase() === ref.toLowerCase());
  if (page) return page;
  const titles = report.pages.map((p) => `"${p.title}"`).join(", ");
  throw new HttpError(
    400,
    `pinnedPageId: report #${report.number} has no page "${ref}".${titles ? ` Its pages: ${titles}.` : " It has no pages."}`
  );
}

/**
 * Project and team links of one report (or of every report, for the board):
 * projects by position, teams in team order.
 */
async function readLinks(db: Executor, reportId?: string): Promise<Map<string, ReportLinks>> {
  const projectRows = await db
    .select({ reportId: reportProjectLinks.reportId, id: reportProjectLinks.projectId })
    .from(reportProjectLinks)
    .where(reportId ? eq(reportProjectLinks.reportId, reportId) : undefined)
    .orderBy(asc(reportProjectLinks.position), asc(reportProjectLinks.projectId));
  const teamRows = await db
    .select({ reportId: reportTeamLinks.reportId, id: reportTeamLinks.teamId })
    .from(reportTeamLinks)
    .innerJoin(reportTeams, eq(reportTeamLinks.teamId, reportTeams.id))
    .where(reportId ? eq(reportTeamLinks.reportId, reportId) : undefined)
    .orderBy(asc(reportTeams.sortOrder), asc(reportTeams.name));
  const out = new Map<string, ReportLinks>();
  const entry = (id: string) => {
    let links = out.get(id);
    if (!links) out.set(id, (links = { projectIds: [], teamIds: [] }));
    return links;
  };
  for (const r of projectRows) entry(r.reportId).projectIds.push(r.id);
  for (const r of teamRows) entry(r.reportId).teamIds.push(r.id);
  return out;
}

/**
 * Replaces a report's project links (in order) and team links. undefined
 * leaves that kind as it is. The caller keeps reports.project_id in step.
 */
async function writeLinks(tx: Executor, reportId: string, projectIds?: string[], teamIds?: string[]): Promise<void> {
  if (projectIds !== undefined) {
    await tx.delete(reportProjectLinks).where(eq(reportProjectLinks.reportId, reportId));
    if (projectIds.length > 0) {
      await tx.insert(reportProjectLinks).values(projectIds.map((projectId, position) => ({ reportId, projectId, position })));
    }
  }
  if (teamIds !== undefined) {
    await tx.delete(reportTeamLinks).where(eq(reportTeamLinks.reportId, reportId));
    if (teamIds.length > 0) await tx.insert(reportTeamLinks).values(teamIds.map((teamId) => ({ reportId, teamId })));
  }
}

/** A report's primary project from its links (for an UPDATE of reports). */
function primaryProjectSql(): SQL {
  return sql`(SELECT ${reportProjectLinks.projectId} FROM ${reportProjectLinks} WHERE ${reportProjectLinks.reportId} = ${reports.id} ORDER BY ${reportProjectLinks.position}, ${reportProjectLinks.projectId} LIMIT 1)`;
}

/** Postgres foreign_key_violation, possibly wrapped in another error's cause. */
function isForeignKeyViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 5; depth++) {
    if (typeof e === "object" && (e as { code?: unknown }).code === "23503") return true;
    e = e instanceof Error ? e.cause : undefined;
  }
  return false;
}

/**
 * Locks a report's row for the rest of `tx`. Writes that touch a report and
 * its pages take this first, so they always lock in the same order (report,
 * then pages) and can't deadlock each other.
 */
async function lockReport(tx: Executor, reportId: string): Promise<void> {
  await tx.select({ id: reports.id }).from(reports).where(eq(reports.id, reportId)).for("update");
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = map.get(k);
    if (list) list.push(row);
    else map.set(k, [row]);
  }
  return map;
}
