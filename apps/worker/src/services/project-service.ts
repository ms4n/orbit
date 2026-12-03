import { and, asc, desc, eq, isNull, lte, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  evaluateFilterAst,
  getLocalToday,
  validateFilterAst,
  type ActivityLogEntry,
  type ApiToken,
  type CreateLabelInput,
  type CreateProjectInput,
  type CreateSectionInput,
  type FilterGroup,
  type ImportPayloadInput,
  type Label,
  type Project,
  type Reminder,
  type SavedView,
  type Section,
  type Task,
  type UpdateProjectInput,
  type UpdateSectionInput,
} from "@orbit/shared";
import {
  activityLog,
  apiTokens,
  labels,
  projects,
  pushSubscriptions,
  reminders,
  savedViews,
  sections,
  tasks,
} from "../db/schema";
import { HttpError, TaskService, nextSortOrder } from "./task-service";

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export class ProjectService {
  private db;

  constructor(private d1: D1Database) {
    this.db = drizzle(d1);
  }

  async listProjects(): Promise<Project[]> {
    return this.db
      .select()
      .from(projects)
      .where(isNull(projects.archivedAt))
      .orderBy(asc(projects.sortOrder));
  }

  async createProject(input: CreateProjectInput): Promise<Project> {
    const now = new Date().toISOString();
    const project: Project = {
      id: crypto.randomUUID(),
      name: input.name,
      color: input.color ?? "#3B6EF8",
      icon: input.icon ?? null,
      sortOrder: nextSortOrder(),
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.db.insert(projects).values(project);
    return project;
  }

  async updateProject(id: string, input: UpdateProjectInput): Promise<Project> {
    const [existing] = await this.db.select().from(projects).where(eq(projects.id, id)).limit(1);
    if (!existing) throw new HttpError(404, "Project not found");
    const updated: Project = {
      ...existing,
      name: input.name ?? existing.name,
      color: input.color ?? existing.color,
      icon: input.icon !== undefined ? input.icon : existing.icon,
      sortOrder: input.sortOrder ?? existing.sortOrder,
      archivedAt: input.archivedAt !== undefined ? input.archivedAt : existing.archivedAt,
      updatedAt: new Date().toISOString(),
    };
    await this.db.update(projects).set(updated).where(eq(projects.id, id));
    return updated;
  }

  async deleteProject(id: string): Promise<void> {
    await this.db.delete(projects).where(eq(projects.id, id));
  }

  // Sections (Phase 2)
  async listSections(projectId?: string): Promise<Section[]> {
    if (projectId) {
      return this.db
        .select()
        .from(sections)
        .where(eq(sections.projectId, projectId))
        .orderBy(asc(sections.sortOrder));
    }
    return this.db.select().from(sections).orderBy(asc(sections.sortOrder));
  }

  async createSection(input: CreateSectionInput): Promise<Section> {
    const sec: Section = {
      id: crypto.randomUUID(),
      projectId: input.projectId,
      name: input.name,
      sortOrder: nextSortOrder(),
      createdAt: new Date().toISOString(),
    };
    await this.db.insert(sections).values(sec);
    return sec;
  }

  async updateSection(id: string, input: UpdateSectionInput): Promise<Section> {
    const [row] = await this.db
      .update(sections)
      .set({ name: input.name })
      .where(eq(sections.id, id))
      .returning();
    if (!row) throw new HttpError(404, "Section not found");
    return row;
  }

  /** Deletes a section; its tasks stay in the project, back under "General". */
  async deleteSection(id: string): Promise<void> {
    await this.db.batch([
      this.db
        .update(tasks)
        .set({
          sectionId: null,
          version: sql`${tasks.version} + 1`,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(tasks.sectionId, id)),
      this.db.delete(sections).where(eq(sections.id, id)),
    ]);
  }

  // Labels
  async listLabels(): Promise<Label[]> {
    return this.db.select().from(labels).orderBy(asc(labels.name));
  }

  async createLabel(input: CreateLabelInput): Promise<Label> {
    const all = await this.listLabels();
    const existing = all.find((l) => l.name.toLowerCase() === input.name.toLowerCase());
    if (existing) return existing;
    const label: Label = {
      id: crypto.randomUUID(),
      name: input.name,
      color: input.color ?? "#5E6676",
      createdAt: new Date().toISOString(),
    };
    await this.db.insert(labels).values(label);
    return label;
  }

  async deleteLabel(id: string): Promise<void> {
    await this.db.delete(labels).where(eq(labels.id, id));
  }

  // Saved Smart Views (Phase 3)
  async listSavedViews(): Promise<SavedView[]> {
    const rows = await this.db.select().from(savedViews).orderBy(asc(savedViews.sortOrder));
    return rows.map((v) => ({
      id: v.id,
      name: v.name,
      icon: v.icon,
      color: v.color,
      filterAst: JSON.parse(v.filterAst) as FilterGroup,
      pinned: v.pinned === 1,
      sortOrder: v.sortOrder,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
    }));
  }

  async createSavedView(input: {
    name: string;
    icon?: string | null;
    color?: string;
    filterAst: FilterGroup;
    pinned?: boolean;
  }): Promise<SavedView> {
    const check = validateFilterAst(input.filterAst);
    if (!check.valid) throw new HttpError(400, check.error ?? "Invalid filter AST");
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const sortOrder = nextSortOrder();
    await this.db.insert(savedViews).values({
      id,
      name: input.name,
      icon: input.icon ?? null,
      color: input.color ?? "#3B6EF8",
      filterAst: JSON.stringify(input.filterAst),
      pinned: input.pinned === false ? 0 : 1,
      sortOrder,
      createdAt: now,
      updatedAt: now,
    });
    return {
      id,
      name: input.name,
      icon: input.icon ?? null,
      color: input.color ?? "#3B6EF8",
      filterAst: input.filterAst,
      pinned: input.pinned !== false,
      sortOrder,
      createdAt: now,
      updatedAt: now,
    };
  }

  async deleteSavedView(id: string): Promise<void> {
    await this.db.delete(savedViews).where(eq(savedViews.id, id));
  }

  async runSavedView(id: string, todayIso: string = getLocalToday()): Promise<Task[]> {
    const [row] = await this.db.select().from(savedViews).where(eq(savedViews.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Saved view not found");
    const ast = JSON.parse(row.filterAst) as FilterGroup;
    const taskSvc = new TaskService(this.d1);
    const active = await taskSvc.listTasks({ limit: 200, today: todayIso });
    return active.filter((t) => evaluateFilterAst(t, ast, todayIso));
  }

  // Revocable Bearer API Tokens for MCP (Phase 3)
  async listApiTokens(): Promise<ApiToken[]> {
    const rows = await this.db
      .select()
      .from(apiTokens)
      .where(isNull(apiTokens.revokedAt))
      .orderBy(desc(apiTokens.createdAt));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      tokenPrefix: r.tokenPrefix,
      scopes: r.scopes,
      lastUsedAt: r.lastUsedAt,
      revokedAt: r.revokedAt,
      createdAt: r.createdAt,
    }));
  }

  async createApiToken(name: string, scopes: string): Promise<{ token: ApiToken; plaintext: string }> {
    const rawSecret = `orb_${crypto.randomUUID().replace(/-/g, "")}`;
    const tokenHash = await sha256Hex(rawSecret);
    const tokenPrefix = rawSecret.slice(0, 10);
    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    await this.db.insert(apiTokens).values({
      id,
      name,
      tokenHash,
      tokenPrefix,
      scopes,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: now,
    });

    return {
      plaintext: rawSecret,
      token: {
        id,
        name,
        tokenPrefix,
        scopes,
        lastUsedAt: null,
        revokedAt: null,
        createdAt: now,
      },
    };
  }

  async revokeApiToken(id: string): Promise<void> {
    await this.db
      .update(apiTokens)
      .set({ revokedAt: new Date().toISOString() })
      .where(eq(apiTokens.id, id));
  }

  async verifyBearerToken(rawToken: string): Promise<boolean> {
    const hash = await sha256Hex(rawToken);
    const [row] = await this.db
      .select()
      .from(apiTokens)
      .where(and(eq(apiTokens.tokenHash, hash), isNull(apiTokens.revokedAt)))
      .limit(1);
    if (!row) return false;
    await this.db
      .update(apiTokens)
      .set({ lastUsedAt: new Date().toISOString() })
      .where(eq(apiTokens.id, row.id));
    return true;
  }

  // Activity Log (Phase 3)
  async listActivity(limit = 50): Promise<ActivityLogEntry[]> {
    const rows = await this.db
      .select()
      .from(activityLog)
      .orderBy(desc(activityLog.createdAt))
      .limit(limit);
    return rows as ActivityLogEntry[];
  }

  // Export & Import (Phase 3)
  async exportWorkspace() {
    const [allProjects, allSections, allLabels, allTasks, allViews] = await this.db.batch([
      this.db.select().from(projects),
      this.db.select().from(sections),
      this.db.select().from(labels),
      this.db.select().from(tasks).where(isNull(tasks.deletedAt)),
      this.db.select().from(savedViews),
    ]);
    return {
      exportedAt: new Date().toISOString(),
      version: 2,
      projects: allProjects,
      sections: allSections,
      labels: allLabels,
      tasks: allTasks,
      savedViews: allViews,
    };
  }

  async importWorkspace(payload: ImportPayloadInput) {
    const existingTasks = await this.db.select({ title: tasks.title }).from(tasks).where(isNull(tasks.deletedAt));
    const existingTitles = new Set(existingTasks.map((t) => t.title.toLowerCase()));
    const toCreate = payload.tasks.filter((t) => !existingTitles.has(t.title.toLowerCase()));
    const skipped = payload.tasks.length - toCreate.length;

    if (payload.dryRun) {
      return {
        dryRun: true,
        projectsToImport: payload.projects.length,
        tasksToImport: toCreate.length,
        duplicatesSkipped: skipped,
      };
    }

    const taskSvc = new TaskService(this.d1);
    for (const p of payload.projects) {
      await this.createProject({ name: p.name, color: p.color ?? "#3B6EF8" });
    }
    for (const t of toCreate) {
      await taskSvc.createTask(t, "api");
    }

    return {
      dryRun: false,
      projectsImported: payload.projects.length,
      tasksImported: toCreate.length,
      duplicatesSkipped: skipped,
    };
  }

  // Reminders & Web Push (Phase 4)
  async createReminder(taskId: string, remindAt: string): Promise<Reminder> {
    const item: Reminder = {
      id: crypto.randomUUID(),
      taskId,
      remindAt,
      sentAt: null,
      createdAt: new Date().toISOString(),
    };
    await this.db.insert(reminders).values(item);
    return item;
  }

  async deleteReminder(id: string): Promise<void> {
    await this.db.delete(reminders).where(eq(reminders.id, id));
  }

  async savePushSubscription(sub: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    userAgent?: string;
  }) {
    const now = new Date().toISOString();
    await this.db
      .insert(pushSubscriptions)
      .values({
        id: crypto.randomUUID(),
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        userAgent: sub.userAgent ?? null,
        createdAt: now,
      })
      .onConflictDoNothing();
  }

  async processDueReminders(): Promise<number> {
    const now = new Date().toISOString();
    const due = await this.db
      .select({
        id: reminders.id,
        taskId: reminders.taskId,
        remindAt: reminders.remindAt,
        title: tasks.title,
      })
      .from(reminders)
      .innerJoin(tasks, eq(reminders.taskId, tasks.id))
      .where(and(isNull(reminders.sentAt), lte(reminders.remindAt, now)));

    if (due.length === 0) return 0;

    const subs = await this.db.select().from(pushSubscriptions);
    for (const r of due) {
      // Mark sent; wire VAPID encryption (e.g., web-push-cf) with env.VAPID_PRIVATE_KEY in production
      console.log(`[Orbit Cron] Reminder due for "${r.title}" -> ${subs.length} push subscription(s)`);
      await this.db.update(reminders).set({ sentAt: now }).where(eq(reminders.id, r.id));
    }
    return due.length;
  }
}
