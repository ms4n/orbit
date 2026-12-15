import { and, asc, desc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { ZodError } from "zod";
import {
  REPORT_STATUSES,
  REPORT_TYPES,
  midpointOrder,
  type CreateReportInput,
  type CreateReportPageInput,
  type CreateReportProjectInput,
  type PublicReport,
  type Report,
  type ReportPage,
  type ReportPriority,
  type ReportProject,
  type ReportSettings,
  type ReportStatus,
  type ReportType,
  type ReportUser,
  type ReportWebhookEvent,
  type UpdateReportInput,
  type UpdateReportPageInput,
  type UpdateReportProjectInput,
} from "@orbit/shared";
import type { Env } from "../env";
import { allowedEmails, devBypassAccounts, isDevBypass } from "../accounts";
import { reportOwners, reportPages, reportProjects, reportSettings, reports } from "../db/schema";
import { HttpError, nextSortOrder } from "./task-service";
import { CATEGORY_COLORS } from "./category-service";

type ReportRow = typeof reports.$inferSelect;
type ProjectRow = typeof reportProjects.$inferSelect;
type PageRow = typeof reportPages.$inferSelect;
type ReportEnv = Pick<Env, "DB" | "OWNER_EMAIL" | "ALLOWED_EMAILS" | "DEV_BYPASS_AUTH" | "APP_URL">;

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
  /** Project id or name. */
  project?: string;
  /** Owner email. */
  owner?: string;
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
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toReportPage(row: PageRow): ReportPage {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    sortOrder: row.sortOrder,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Pages come in sorted by sort_order (callers query them that way). */
function toReport(row: ReportRow, owners: string[], pages: PageRow[]): Report {
  return {
    id: row.id,
    number: row.number,
    type: row.type as ReportType,
    title: row.title,
    body: row.body,
    status: row.status as ReportStatus,
    priority: (row.priority as ReportPriority | null) ?? null,
    projectId: row.projectId,
    owners: [...owners].sort(),
    reporter: row.reporter,
    source: row.source,
    hiddenFromPublic: row.hiddenFromPublic === 1,
    sortOrder: row.sortOrder,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    statusChangedAt: row.statusChangedAt,
    pages: pages.map(toReportPage),
  };
}

/** Everyone who can sign in (owner first): the only people reports can be assigned to. */
export function reportUsers(env: Pick<Env, "OWNER_EMAIL" | "ALLOWED_EMAILS" | "DEV_BYPASS_AUTH" | "APP_URL">): ReportUser[] {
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
export function publicReportBody(body: string): string {
  return maskEmails(body).replaceAll(PRIVATE_FILE_PATH, PUBLIC_FILE_PATH);
}

/** One readable line from a zod error, so an AI caller can fix its request. */
export function zodMessage(error: ZodError): string {
  return error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
}

function isUniqueViolation(err: unknown): boolean {
  const text = (e: unknown): string => (e instanceof Error ? `${e.message} ${text(e.cause)}` : "");
  return /UNIQUE constraint failed/i.test(text(err));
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
  readonly #db;

  constructor(private env: ReportEnv) {
    this.#db = drizzle(env.DB);
  }

  users(): ReportUser[] {
    return reportUsers(this.env);
  }

  // Projects

  async listProjects(): Promise<ReportProject[]> {
    const rows = await this.#db.select().from(reportProjects).orderBy(asc(reportProjects.sortOrder));
    return rows.map(toReportProject);
  }

  /** A project by id or exact name (any case). Unknown: 400 naming the valid ones, so an AI can retry. */
  async resolveProject(ref: string, known?: ReportProject[]): Promise<ReportProject> {
    const all = known ?? (await this.listProjects());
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

  async createProject(input: CreateReportProjectInput): Promise<ReportProject> {
    const all = await this.listProjects();
    if (all.some((p) => p.name.toLowerCase() === input.name.toLowerCase())) {
      throw new HttpError(409, `There's already a project called "${input.name}"`);
    }
    const now = new Date().toISOString();
    const project: ReportProject = {
      id: crypto.randomUUID(),
      name: input.name,
      color: input.color ?? CATEGORY_COLORS[all.length % CATEGORY_COLORS.length]!,
      isPublic: input.isPublic ?? false,
      sortOrder: nextSortOrder(),
      createdAt: now,
      updatedAt: now,
    };
    try {
      await this.#db.insert(reportProjects).values({ ...project, isPublic: project.isPublic ? 1 : 0 });
    } catch (err) {
      // Two people adding the same name at once: the NOCASE unique index keeps one.
      if (isUniqueViolation(err)) throw new HttpError(409, `There's already a project called "${input.name}"`);
      throw err;
    }
    return project;
  }

  async getProject(id: string): Promise<ReportProject> {
    const [row] = await this.#db.select().from(reportProjects).where(eq(reportProjects.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Project not found");
    return toReportProject(row);
  }

  async updateProject(id: string, input: UpdateReportProjectInput): Promise<ReportProject> {
    const current = await this.getProject(id);
    if (input.name && input.name.toLowerCase() !== current.name.toLowerCase()) {
      const all = await this.listProjects();
      if (all.some((p) => p.id !== id && p.name.toLowerCase() === input.name!.toLowerCase())) {
        throw new HttpError(409, `There's already a project called "${input.name}"`);
      }
    }
    try {
      await this.#db
        .update(reportProjects)
        .set({
          name: input.name ?? current.name,
          color: input.color ?? current.color,
          isPublic: (input.isPublic ?? current.isPublic) ? 1 : 0,
          sortOrder: input.sortOrder ?? current.sortOrder,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(reportProjects.id, id));
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, `There's already a project called "${input.name}"`);
      throw err;
    }
    return this.getProject(id);
  }

  /** Its reports stay, with no project (so they also leave the public board). */
  async deleteProject(id: string): Promise<void> {
    await this.getProject(id);
    // reports.project_id is ON DELETE SET NULL too; clearing it first doesn't depend on that.
    const now = new Date().toISOString();
    await this.#db.batch([
      this.#db.update(reports).set({ projectId: null, updatedAt: now }).where(eq(reports.projectId, id)),
      this.#db.delete(reportProjects).where(eq(reportProjects.id, id)),
    ]);
  }

  // Reports

  async list(filters: ReportFilters = {}): Promise<Report[]> {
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
      conds.push(eq(reports.projectId, (await this.resolveProject(filters.project)).id));
    }
    if (filters.owner) {
      const owned = this.#db
        .select({ id: reportOwners.reportId })
        .from(reportOwners)
        .where(eq(reportOwners.email, filters.owner.trim().toLowerCase()));
      conds.push(inArray(reports.id, owned));
    }
    // One shared board, small enough to read the owner table whole.
    const [rows, ownerRows, pageRows] = await this.#db.batch([
      this.#db
        .select()
        .from(reports)
        .where(and(...conds))
        .orderBy(asc(reports.sortOrder), desc(reports.number)),
      this.#db.select().from(reportOwners),
      this.#db.select().from(reportPages).orderBy(asc(reportPages.sortOrder)),
    ]);
    const owners = new Map<string, string[]>();
    for (const o of ownerRows) owners.set(o.reportId, [...(owners.get(o.reportId) ?? []), o.email]);
    const pages = new Map<string, PageRow[]>();
    for (const p of pageRows) pages.set(p.reportId, [...(pages.get(p.reportId) ?? []), p]);
    return rows.map((r) => toReport(r, owners.get(r.id) ?? [], pages.get(r.id) ?? []));
  }

  /** By id, or by number ("12" or "#12"). */
  async get(ref: string): Promise<Report> {
    const row = await this.#findRow(ref);
    if (!row) throw new HttpError(404, `Report ${ref} not found`);
    return this.#withDetails(row);
  }

  async create(input: CreateReportInput, by: { actor: string; source: string }): Promise<ReportChange> {
    const owners = this.#checkOwners(input.owners ?? []);
    const projectId = input.project ? (await this.resolveProject(input.project)).id : null;
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const status = input.status ?? "new";
    const sortOrder = await this.#topOfColumn(input.type, status);

    // One D1 batch is one transaction: the counter bump and the insert that
    // reads it can't interleave with another create.
    await this.#db.batch([
      this.#allocateNumber(),
      this.#db.insert(reports).values({
        id,
        number: sql`(SELECT CAST(${reportSettings.value} AS INTEGER) FROM ${reportSettings} WHERE ${reportSettings.key} = ${NUMBER_KEY})`,
        type: input.type,
        title: input.title,
        body: input.body ?? "",
        status,
        priority: input.priority ?? null,
        projectId,
        reporter: input.reporter || null,
        source: input.source || by.source,
        hiddenFromPublic: input.hiddenFromPublic ? 1 : 0,
        sortOrder,
        createdBy: by.actor,
        createdAt: now,
        updatedAt: now,
        statusChangedAt: now,
      }),
      ...(owners.length > 0 ? [this.#db.insert(reportOwners).values(owners.map((email) => ({ reportId: id, email })))] : []),
    ]);

    const report = await this.get(id);
    return { report, events: [{ event: "report.created", report }] };
  }

  /**
   * `byPerson`: a signed-in Orbit user. API tokens and MCP (an AI acting for
   * someone) can't put an existing report on the public board: they can't
   * un-hide one, and one they move into a public project arrives hidden, so
   * a person decides whether it shows.
   */
  async update(ref: string, input: UpdateReportInput, opts: { byPerson: boolean }): Promise<ReportChange> {
    const row = await this.#findRow(ref);
    if (!row) throw new HttpError(404, `Report ${ref} not found`);
    if (!opts.byPerson && input.hiddenFromPublic === false && row.hiddenFromPublic === 1) {
      throw new HttpError(403, "Only a person signed in to Orbit can show a report on In the Works, the public board.");
    }
    const before = await this.#withDetails(row);
    const now = new Date().toISOString();

    const set: Partial<ReportRow> = { updatedAt: now };
    if (input.type !== undefined) set.type = input.type;
    if (input.title !== undefined) set.title = input.title;
    if (input.body !== undefined) set.body = input.body;
    if (input.priority !== undefined) set.priority = input.priority;
    if (input.reporter !== undefined) set.reporter = input.reporter || null;
    if (input.hiddenFromPublic !== undefined) set.hiddenFromPublic = input.hiddenFromPublic ? 1 : 0;
    if (input.project !== undefined) {
      const project = input.project === null ? null : await this.resolveProject(input.project);
      set.projectId = project?.id ?? null;
      if (!opts.byPerson && project?.isPublic && project.id !== row.projectId) set.hiddenFromPublic = 1;
    }
    if (input.status !== undefined && input.status !== row.status) {
      set.status = input.status;
      set.statusChangedAt = now;
    }
    const type = set.type ?? row.type;
    const status = set.status ?? row.status;
    if (input.sortOrder !== undefined) set.sortOrder = input.sortOrder;
    else if (type !== row.type || status !== row.status) set.sortOrder = await this.#topOfColumn(type, status, row.id);

    const owners = input.owners !== undefined ? this.#checkOwners(input.owners) : undefined;
    await this.#db.batch([
      this.#db.update(reports).set(set).where(eq(reports.id, row.id)),
      ...(owners !== undefined ? [this.#db.delete(reportOwners).where(eq(reportOwners.reportId, row.id))] : []),
      ...(owners && owners.length > 0
        ? [this.#db.insert(reportOwners).values(owners.map((email) => ({ reportId: row.id, email })))]
        : []),
    ]);

    const report = await this.get(row.id);
    const events: ReportEventDraft[] = [];
    if (report.status !== before.status) {
      events.push({ event: "report.status_changed", report, previous: { status: before.status } });
    }
    if (report.owners.join(",") !== before.owners.join(",")) {
      events.push({ event: "report.owners_changed", report, previous: { owners: before.owners } });
    }
    // Reordering within a column (sortOrder alone) is not news for a webhook.
    const fields = ["type", "title", "body", "priority", "projectId", "reporter", "hiddenFromPublic"] as const;
    if (fields.some((f) => report[f] !== before[f])) events.push({ event: "report.updated", report });
    return { report, events };
  }

  async remove(ref: string): Promise<ReportChange> {
    const report = await this.get(ref);
    await this.#db.batch([
      this.#db.delete(reportOwners).where(eq(reportOwners.reportId, report.id)),
      this.#db.delete(reportPages).where(eq(reportPages.reportId, report.id)),
      this.#db.delete(reports).where(eq(reports.id, report.id)),
    ]);
    return { report, events: [{ event: "report.deleted", report }] };
  }

  // Pages: extra markdown tabs after the main body. Any change counts as a
  // report update (updatedAt, and a report.updated webhook).

  async addPage(ref: string, input: CreateReportPageInput, actor: string): Promise<ReportPageChange> {
    const before = await this.get(ref);
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    // New pages go after the last one.
    const last = before.pages.at(-1)?.sortOrder ?? null;
    await this.#db.batch([
      this.#db.insert(reportPages).values({
        id,
        reportId: before.id,
        title: input.title,
        body: input.body ?? "",
        sortOrder: midpointOrder(last, null),
        createdBy: actor,
        createdAt: now,
        updatedAt: now,
      }),
      this.#db.update(reports).set({ updatedAt: now }).where(eq(reports.id, before.id)),
    ]);
    return this.#pageChange(before.id, id);
  }

  async updatePage(ref: string, pageRef: string, input: UpdateReportPageInput): Promise<ReportPageChange> {
    const before = await this.get(ref);
    const page = this.#findPage(before, pageRef);
    const now = new Date().toISOString();
    await this.#db.batch([
      this.#db
        .update(reportPages)
        .set({
          title: input.title ?? page.title,
          body: input.body ?? page.body,
          sortOrder: input.sortOrder ?? page.sortOrder,
          updatedAt: now,
        })
        .where(and(eq(reportPages.id, page.id), eq(reportPages.reportId, before.id))),
      this.#db.update(reports).set({ updatedAt: now }).where(eq(reports.id, before.id)),
    ]);
    return this.#pageChange(before.id, page.id);
  }

  async deletePage(ref: string, pageRef: string): Promise<ReportChange> {
    const before = await this.get(ref);
    const page = this.#findPage(before, pageRef);
    const now = new Date().toISOString();
    await this.#db.batch([
      this.#db.delete(reportPages).where(and(eq(reportPages.id, page.id), eq(reportPages.reportId, before.id))),
      this.#db.update(reports).set({ updatedAt: now }).where(eq(reports.id, before.id)),
    ]);
    const report = await this.get(before.id);
    return { report, events: [{ event: "report.updated", report }] };
  }

  async #pageChange(reportId: string, pageId: string): Promise<ReportPageChange> {
    const report = await this.get(reportId);
    const page = report.pages.find((p) => p.id === pageId)!;
    return { page, report, events: [{ event: "report.updated", report }] };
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
    const upsert = (key: string, value: string | null) =>
      this.#db.insert(reportSettings).values({ key, value }).onConflictDoUpdate({ target: reportSettings.key, set: { value } });
    await this.#db.batch([upsert(WEBHOOK_URL_KEY, webhookUrl), upsert(WEBHOOK_SECRET_KEY, webhookSecret)]);
    return { webhookUrl, webhookSecret };
  }

  // Public notice board

  async publicBoard(): Promise<{ reports: PublicReport[]; projects: { name: string; color: string }[] }> {
    const projects = (await this.listProjects()).filter((p) => p.isPublic);
    if (projects.length === 0) return { reports: [], projects: [] };
    const rows = await this.#db
      .select({ report: reports, project: { name: reportProjects.name, color: reportProjects.color } })
      .from(reports)
      .innerJoin(reportProjects, eq(reports.projectId, reportProjects.id))
      .where(and(eq(reportProjects.isPublic, 1), eq(reports.hiddenFromPublic, 0)))
      .orderBy(asc(reports.sortOrder), desc(reports.number));
    return {
      reports: rows.map(({ report: r, project }) => ({
        number: r.number,
        type: r.type as ReportType,
        title: maskEmails(r.title),
        body: publicReportBody(r.body),
        status: r.status as ReportStatus,
        priority: (r.priority as ReportPriority | null) ?? null,
        project,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
      projects: projects.map((p) => ({ name: p.name, color: p.color })),
    };
  }

  /** Whether some report now on the public board links to this uploaded file. */
  async isPublicFile(fileId: string): Promise<boolean> {
    const needle = `${PRIVATE_FILE_PATH}${fileId}/`;
    const [hit] = await this.#db
      .select({ id: reports.id })
      .from(reports)
      .innerJoin(reportProjects, eq(reports.projectId, reportProjects.id))
      .where(and(eq(reportProjects.isPublic, 1), eq(reports.hiddenFromPublic, 0), sql`instr(${reports.body}, ${needle}) > 0`))
      .limit(1);
    return Boolean(hit);
  }

  // Helpers

  async #findRow(ref: string): Promise<ReportRow | undefined> {
    const wanted = ref.trim().replace(/^#/, "");
    const cond = /^\d{1,9}$/.test(wanted) ? eq(reports.number, Number(wanted)) : eq(reports.id, wanted);
    const [row] = await this.#db.select().from(reports).where(cond).limit(1);
    return row;
  }

  async #withDetails(row: ReportRow): Promise<Report> {
    const [owners, pages] = await this.#db.batch([
      this.#db.select().from(reportOwners).where(eq(reportOwners.reportId, row.id)),
      this.#db.select().from(reportPages).where(eq(reportPages.reportId, row.id)).orderBy(asc(reportPages.sortOrder)),
    ]);
    return toReport(
      row,
      owners.map((o) => o.email),
      pages
    );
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

  /** Owners must be people who can sign in; unknown ones are named in a 400. */
  #checkOwners(owners: string[]): string[] {
    const wanted = [...new Set(owners.map((e) => e.trim().toLowerCase()))];
    const known = this.users().map((u) => u.email);
    const unknown = wanted.filter((e) => !known.includes(e));
    if (unknown.length > 0) {
      throw new HttpError(400, `Not Orbit users: ${unknown.join(", ")}. Owners must be one of: ${known.join(", ")}.`);
    }
    return wanted;
  }

  /** A sort key above everything in the type+status column (new and moved reports go on top). */
  async #topOfColumn(type: string, status: string, excludeId?: string): Promise<string> {
    const [first] = await this.#db
      .select({ sortOrder: reports.sortOrder })
      .from(reports)
      .where(and(eq(reports.type, type), eq(reports.status, status), excludeId ? ne(reports.id, excludeId) : undefined))
      .orderBy(asc(reports.sortOrder))
      .limit(1);
    return midpointOrder(null, first?.sortOrder ?? null);
  }

  /**
   * Bumps the running number. Never below the highest number in use, so it
   * survives a missing or reset counter row; never reuses a deleted one.
   */
  #allocateNumber() {
    const highest = sql`(SELECT COALESCE(MAX(${reports.number}), 0) FROM ${reports})`;
    return this.#db
      .insert(reportSettings)
      .values({ key: NUMBER_KEY, value: sql`${highest} + 1` })
      .onConflictDoUpdate({
        target: reportSettings.key,
        set: { value: sql`MAX(CAST(${reportSettings.value} AS INTEGER), ${highest}) + 1` },
      });
  }
}
