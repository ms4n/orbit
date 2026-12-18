import { asc, desc, eq, isNull, lte, sql } from "drizzle-orm";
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
  type TaskPage,
  type UpdateProjectInput,
  type UpdateSectionInput,
} from "@orbit/shared";
import {
  activityLog,
  apiTokens,
  categories,
  labels,
  projects,
  pushSubscriptions,
  reminders,
  savedViews,
  sections,
  taskPages,
  tasks,
} from "../db/schema";
import type { AccountDb } from "../db/account-db";
import { READ_SNAPSHOT } from "../db/client";
import { HttpError, TaskService, nextSortOrder, toLabel, toProject, toSection, toTaskPage } from "./task-service";

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Projects, sections, labels, views, tokens, reminders and more for ONE account (see AccountDb). */
export class ProjectService {
  constructor(private db: AccountDb) {}

  async listProjects(): Promise<Project[]> {
    const rows = await this.db.select(projects, isNull(projects.archivedAt)).orderBy(asc(projects.sortOrder));
    return rows.map(toProject);
  }

  /** Active and archived projects (for unarchiving or deleting archived ones). */
  async listAllProjects(): Promise<Project[]> {
    const rows = await this.db.select(projects).orderBy(asc(projects.sortOrder));
    return rows.map(toProject);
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
    await this.db.insert(projects, project);
    return project;
  }

  async updateProject(id: string, input: UpdateProjectInput): Promise<Project> {
    const [row] = await this.db.select(projects, eq(projects.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Project not found");
    const existing = toProject(row);
    const updated: Project = {
      ...existing,
      name: input.name ?? existing.name,
      color: input.color ?? existing.color,
      icon: input.icon !== undefined ? input.icon : existing.icon,
      sortOrder: input.sortOrder ?? existing.sortOrder,
      archivedAt: input.archivedAt !== undefined ? input.archivedAt : existing.archivedAt,
      updatedAt: new Date().toISOString(),
    };
    const { id: _id, ...changes } = updated;
    await this.db.update(projects, changes, eq(projects.id, id));
    return updated;
  }

  async deleteProject(id: string): Promise<void> {
    const [row] = await this.db.select(projects, eq(projects.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Project not found");
    await this.db.delete(projects, eq(projects.id, id));
  }

  // Sections (Phase 2)
  async listSections(projectId?: string): Promise<Section[]> {
    const rows = await this.db
      .select(sections, projectId ? eq(sections.projectId, projectId) : undefined)
      .orderBy(asc(sections.sortOrder));
    return rows.map(toSection);
  }

  async createSection(input: CreateSectionInput): Promise<Section> {
    const [project] = await this.db.select(projects, eq(projects.id, input.projectId)).limit(1);
    if (!project) throw new HttpError(404, "Project not found");
    const sec: Section = {
      id: crypto.randomUUID(),
      projectId: input.projectId,
      name: input.name,
      sortOrder: nextSortOrder(),
      createdAt: new Date().toISOString(),
    };
    await this.db.insert(sections, sec);
    return sec;
  }

  async updateSection(id: string, input: UpdateSectionInput): Promise<Section> {
    const [row] = await this.db.update(sections, { name: input.name }, eq(sections.id, id)).returning();
    if (!row) throw new HttpError(404, "Section not found");
    return toSection(row);
  }

  /** Deletes a section; its tasks stay in the project, back under "General". */
  async deleteSection(id: string): Promise<void> {
    const [row] = await this.db.select(sections, eq(sections.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Section not found");
    await this.db.transaction(async (tx) => {
      await tx.update(
        tasks,
        {
          sectionId: null,
          version: sql`${tasks.version} + 1`,
          updatedAt: new Date().toISOString(),
        },
        eq(tasks.sectionId, id)
      );
      await tx.delete(sections, eq(sections.id, id));
    });
  }

  // Labels
  async listLabels(): Promise<Label[]> {
    const rows = await this.db.select(labels).orderBy(asc(labels.name));
    return rows.map(toLabel);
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
    await this.db.insert(labels, label);
    return label;
  }

  async deleteLabel(id: string): Promise<void> {
    const [row] = await this.db.select(labels, eq(labels.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Label not found");
    await this.db.delete(labels, eq(labels.id, id));
  }

  // Saved Smart Views (Phase 3)
  async listSavedViews(): Promise<SavedView[]> {
    const rows = await this.db.select(savedViews).orderBy(asc(savedViews.sortOrder));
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
    await this.db.insert(savedViews, {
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
    const [row] = await this.db.select(savedViews, eq(savedViews.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Saved view not found");
    await this.db.delete(savedViews, eq(savedViews.id, id));
  }

  async runSavedView(id: string, todayIso: string = getLocalToday()): Promise<Task[]> {
    const [row] = await this.db.select(savedViews, eq(savedViews.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Saved view not found");
    const ast = JSON.parse(row.filterAst) as FilterGroup;
    const taskSvc = new TaskService(this.db);
    const active = await taskSvc.listTasks({ limit: 200, today: todayIso });
    return active.filter((t) => evaluateFilterAst(t, ast, todayIso));
  }

  // Revocable Bearer API Tokens for MCP (Phase 3)
  async listApiTokens(): Promise<ApiToken[]> {
    const rows = await this.db.select(apiTokens, isNull(apiTokens.revokedAt)).orderBy(desc(apiTokens.createdAt));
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

    await this.db.insert(apiTokens, {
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
    const [row] = await this.db.select(apiTokens, eq(apiTokens.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Token not found");
    await this.db.update(apiTokens, { revokedAt: new Date().toISOString() }, eq(apiTokens.id, id));
  }

  async markTokenUsed(id: string): Promise<void> {
    await this.db.update(apiTokens, { lastUsedAt: new Date().toISOString() }, eq(apiTokens.id, id));
  }

  // Activity Log (Phase 3)
  async listActivity(limit = 50): Promise<ActivityLogEntry[]> {
    const rows = await this.db.select(activityLog).orderBy(desc(activityLog.createdAt)).limit(limit);
    return rows.map(({ userId: _u, ...r }) => r as ActivityLogEntry);
  }

  // Export & Import (Phase 3)
  async exportWorkspace() {
    const [allProjects, allSections, allLabels, allTasks, allPages, allViews, allCategories] = await this.db.transaction(
      async (tx) =>
        [
          await tx.select(projects),
          await tx.select(sections),
          await tx.select(labels),
          await tx.select(tasks, isNull(tasks.deletedAt)),
          await tx.select(taskPages),
          await tx.select(savedViews),
          await tx.select(categories),
        ] as const,
      READ_SNAPSHOT
    );
    const strip = <T extends { userId: string }>({ userId: _u, ...r }: T) => r;
    const pagesByTask = new Map<string, TaskPage[]>();
    const orderedPages = [...allPages].sort(
      (a, b) => a.sortOrder - b.sortOrder || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)
    );
    for (const p of orderedPages) pagesByTask.set(p.taskId, [...(pagesByTask.get(p.taskId) ?? []), toTaskPage(p)]);
    return {
      exportedAt: new Date().toISOString(),
      version: 2,
      projects: allProjects.map(strip),
      sections: allSections.map(strip),
      labels: allLabels.map(strip),
      categories: allCategories.map(strip),
      // Each task carries its extra tabs, so an import brings them back.
      tasks: allTasks.map((t) => ({ ...strip(t), pages: pagesByTask.get(t.id) ?? [] })),
      savedViews: allViews.map(strip),
    };
  }

  async importWorkspace(payload: ImportPayloadInput) {
    const existingTasks = await this.db.select(tasks, isNull(tasks.deletedAt));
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

    const taskSvc = new TaskService(this.db);
    for (const p of payload.projects) {
      await this.createProject({ name: p.name, color: p.color ?? "#3B6EF8" });
    }
    for (const t of toCreate) {
      // Category ids in an export don't exist here; AI can sort the tasks afterwards.
      const { categoryId: _category, pages, ...task } = t as typeof t & { categoryId?: unknown };
      const created = await taskSvc.createTask(task, "api");
      if (pages?.length) await taskSvc.copyPagesTo(created.id, pages);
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
    const [task] = await this.db.select(tasks, eq(tasks.id, taskId)).limit(1);
    if (!task) throw new HttpError(404, "Task not found");
    const item: Reminder = {
      id: crypto.randomUUID(),
      taskId,
      remindAt,
      sentAt: null,
      createdAt: new Date().toISOString(),
    };
    await this.db.insert(reminders, item);
    return item;
  }

  async deleteReminder(id: string): Promise<void> {
    const [row] = await this.db.select(reminders, eq(reminders.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Reminder not found");
    await this.db.delete(reminders, eq(reminders.id, id));
  }

  /** A task's reminders that haven't gone off yet, soonest first. */
  async listPendingReminders(taskId: string): Promise<Reminder[]> {
    const rows = await this.db
      .select(reminders, eq(reminders.taskId, taskId), isNull(reminders.sentAt))
      .orderBy(asc(reminders.remindAt));
    return rows.map(({ userId: _u, ...r }) => r);
  }

  async savePushSubscription(sub: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    userAgent?: string;
  }) {
    const now = new Date().toISOString();
    await this.db
      .insert(pushSubscriptions, {
        id: crypto.randomUUID(),
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        userAgent: sub.userAgent ?? null,
        createdAt: now,
      })
      .onConflictDoNothing();
  }

  /**
   * Sends this account's due reminders to this account's push subscriptions
   * only. The cron (src/index.ts) calls it once per account that has any due.
   */
  async processDueReminders(now: string = new Date().toISOString()): Promise<number> {
    const due = await this.db.select(reminders, isNull(reminders.sentAt), lte(reminders.remindAt, now));
    if (due.length === 0) return 0;

    const taskIds = Array.from(new Set(due.map((r) => r.taskId)));
    const taskRows = await this.db.selectIn(tasks, tasks.id, taskIds);
    const titles = new Map(taskRows.map((t) => [t.id, t.title]));
    const subs = await this.db.select(pushSubscriptions);
    let sent = 0;
    for (const r of due) {
      const title = titles.get(r.taskId);
      if (title !== undefined) {
        // Mark sent; wire VAPID encryption (e.g., web-push-cf) with env.VAPID_PRIVATE_KEY in production
        console.log(`[Orbit Cron] Reminder due for "${title}" -> ${subs.length} push subscription(s)`);
        sent += 1;
      }
      await this.db.update(reminders, { sentAt: now }, eq(reminders.id, r.id));
    }
    return sent;
  }
}
