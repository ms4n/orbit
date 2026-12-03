import { and, asc, desc, eq, inArray, isNotNull, isNull, like, lte, ne, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  addDays,
  computeNextOccurrence,
  getLocalToday,
  parseRecurrenceRule,
  type BootstrapPayload,
  type BulkUpdateTasksInput,
  type CreateTaskInput,
  type FilterGroup,
  type Label,
  type Project,
  type Reminder,
  type SavedView,
  type Section,
  type Task,
  type TaskPriority,
  type TaskSource,
  type TaskStatus,
  type UpdateTaskInput,
} from "@orbit/shared";
import {
  activityLog,
  labels,
  projects,
  reminders,
  savedViews,
  sections,
  taskLabels,
  tasks,
} from "../db/schema";
import type { SessionUser } from "../env";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

export function nextSortOrder(): string {
  return `${Date.now().toString(36).padStart(10, "0")}-${crypto.randomUUID().slice(0, 4)}`;
}

export class TaskService {
  private db;

  constructor(private d1: D1Database) {
    this.db = drizzle(d1);
  }

  private async logActivity(
    entityType: "task" | "project" | "label" | "view",
    entityId: string,
    action: string,
    source: TaskSource,
    summary: string,
    diff?: unknown
  ) {
    await this.db.insert(activityLog).values({
      id: crypto.randomUUID(),
      entityType,
      entityId,
      action,
      source,
      summary,
      diffJson: diff ? JSON.stringify(diff) : null,
      createdAt: new Date().toISOString(),
    });
  }

  async getBootstrap(user: SessionUser): Promise<BootstrapPayload> {
    const [activeTaskRows, projectRows, sectionRows, labelRows, joinRows, viewRows, reminderRows] =
      await this.db.batch([
        this.db
          .select()
          .from(tasks)
          .where(
            and(
              isNull(tasks.deletedAt),
              ne(tasks.status, "completed"),
              ne(tasks.status, "cancelled")
            )
          )
          .orderBy(asc(tasks.priority), asc(tasks.sortOrder)),
        this.db
          .select()
          .from(projects)
          .where(isNull(projects.archivedAt))
          .orderBy(asc(projects.sortOrder)),
        this.db.select().from(sections).orderBy(asc(sections.sortOrder)),
        this.db.select().from(labels).orderBy(asc(labels.name)),
        this.db.select().from(taskLabels),
        this.db.select().from(savedViews).orderBy(asc(savedViews.sortOrder)),
        this.db.select().from(reminders).where(isNull(reminders.sentAt)),
      ]);

    const labelMap = new Map<string, Label>();
    for (const row of labelRows) labelMap.set(row.id, row);

    const labelsByTask = new Map<string, Label[]>();
    for (const j of joinRows) {
      const lbl = labelMap.get(j.labelId);
      if (!lbl) continue;
      const list = labelsByTask.get(j.taskId) ?? [];
      list.push(lbl);
      labelsByTask.set(j.taskId, list);
    }

    const hydratedTasks: Task[] = activeTaskRows.map((row) => ({
      ...row,
      status: row.status as TaskStatus,
      priority: row.priority as TaskPriority,
      source: row.source as TaskSource,
      labels: labelsByTask.get(row.id) ?? [],
    }));

    const parsedViews: SavedView[] = viewRows.map((v) => ({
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

    return {
      user,
      tasks: hydratedTasks,
      projects: projectRows as Project[],
      sections: sectionRows as Section[],
      labels: labelRows as Label[],
      savedViews: parsedViews,
      reminders: reminderRows as Reminder[],
      syncedAt: new Date().toISOString(),
    };
  }

  async listTasks(params: {
    view?: "inbox" | "today" | "upcoming" | "waiting" | "completed" | "trash";
    projectId?: string;
    today?: string;
    limit?: number;
  }): Promise<Task[]> {
    const today = params.today ?? getLocalToday();
    const limit = params.limit ?? 100;

    if (params.view === "trash") {
      const rows = await this.db
        .select()
        .from(tasks)
        .where(isNotNull(tasks.deletedAt))
        .orderBy(desc(tasks.deletedAt))
        .limit(limit);
      return this.hydrateTaskLabels(rows);
    }

    const conditions = [isNull(tasks.deletedAt)];

    if (params.projectId) {
      conditions.push(eq(tasks.projectId, params.projectId));
      if (params.view !== "completed") conditions.push(ne(tasks.status, "completed"));
    } else if (params.view === "completed") {
      conditions.push(eq(tasks.status, "completed"));
    } else {
      conditions.push(ne(tasks.status, "completed"), ne(tasks.status, "cancelled"));
      if (params.view === "inbox") {
        conditions.push(isNull(tasks.projectId), isNull(tasks.scheduledDate));
      } else if (params.view === "waiting") {
        conditions.push(eq(tasks.status, "waiting"));
      } else if (params.view === "today") {
        const deadlineWindow = addDays(today, 2);
        conditions.push(or(lte(tasks.scheduledDate, today), lte(tasks.deadline, deadlineWindow))!);
      }
    }

    const rows = await this.db
      .select()
      .from(tasks)
      .where(and(...conditions))
      .orderBy(
        params.view === "completed" ? desc(tasks.completedAt) : asc(tasks.priority),
        asc(tasks.sortOrder)
      )
      .limit(limit);

    return this.hydrateTaskLabels(rows);
  }

  async searchTasks(query: string, includeCompleted = true): Promise<Task[]> {
    const q = `%${query.trim()}%`;
    const conditions = [
      isNull(tasks.deletedAt),
      or(like(tasks.title, q), like(tasks.description, q))!,
    ];
    if (!includeCompleted) {
      conditions.push(ne(tasks.status, "completed"));
    }
    const rows = await this.db
      .select()
      .from(tasks)
      .where(and(...conditions))
      .orderBy(desc(tasks.updatedAt))
      .limit(50);
    return this.hydrateTaskLabels(rows);
  }

  async getTaskById(id: string, includeDeleted = false): Promise<Task | null> {
    const whereClause = includeDeleted
      ? eq(tasks.id, id)
      : and(eq(tasks.id, id), isNull(tasks.deletedAt));
    const [row] = await this.db.select().from(tasks).where(whereClause).limit(1);
    if (!row) return null;
    const [hydrated] = await this.hydrateTaskLabels([row]);
    return hydrated ?? null;
  }

  async createTask(input: CreateTaskInput, source: TaskSource = "manual"): Promise<Task> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const sortOrder = nextSortOrder();

    await this.db.insert(tasks).values({
      id,
      title: input.title,
      description: input.description ?? null,
      status: input.status ?? "open",
      priority: input.priority ?? 3,
      projectId: input.projectId ?? null,
      sectionId: input.sectionId ?? null,
      parentTaskId: input.parentTaskId ?? null,
      scheduledDate: input.scheduledDate ?? null,
      scheduledTime: input.scheduledTime ?? null,
      deadline: input.deadline ?? null,
      estimatedMinutes: input.estimatedMinutes ?? null,
      externalUrl: input.externalUrl ?? null,
      recurrenceRule: input.recurrenceRule ?? null,
      recurrenceInstanceKey: null,
      sortOrder,
      source,
      version: 1,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      deletedAt: null,
    });

    const resolvedLabelIds = new Set<string>(input.labelIds ?? []);
    if (input.labelNames && input.labelNames.length > 0) {
      const existing = await this.db.select().from(labels);
      const byLower = new Map(existing.map((l) => [l.name.toLowerCase(), l.id]));
      for (const rawName of input.labelNames) {
        const key = rawName.toLowerCase();
        let labelId = byLower.get(key);
        if (!labelId) {
          labelId = crypto.randomUUID();
          await this.db
            .insert(labels)
            .values({ id: labelId, name: rawName, color: "#5E6676", createdAt: now })
            .onConflictDoNothing();
          byLower.set(key, labelId);
        }
        resolvedLabelIds.add(labelId);
      }
    }

    if (resolvedLabelIds.size > 0) {
      await this.db.insert(taskLabels).values(
        Array.from(resolvedLabelIds).map((labelId) => ({ taskId: id, labelId }))
      );
    }

    await this.logActivity("task", id, "create", source, `Created "${input.title}"`);
    const created = await this.getTaskById(id);
    if (!created) throw new HttpError(500, "Failed to load newly created task");
    return created;
  }

  async updateTask(id: string, input: UpdateTaskInput, source: TaskSource = "manual"): Promise<Task> {
    const existing = await this.getTaskById(id);
    if (!existing) throw new HttpError(404, "Task not found");

    if (!input.force && input.version !== undefined && input.version !== existing.version) {
      throw new HttpError(409, "Version conflict: task was modified on another device");
    }

    const now = new Date().toISOString();
    const nextStatus = input.status ?? existing.status;
    const completedAt =
      nextStatus === "completed"
        ? existing.completedAt ?? now
        : input.status !== undefined
          ? null
          : existing.completedAt;

    await this.db
      .update(tasks)
      .set({
        title: input.title ?? existing.title,
        description: input.description !== undefined ? input.description : existing.description,
        status: nextStatus,
        priority: input.priority ?? existing.priority,
        projectId: input.projectId !== undefined ? input.projectId : existing.projectId,
        sectionId: input.sectionId !== undefined ? input.sectionId : existing.sectionId,
        parentTaskId: input.parentTaskId !== undefined ? input.parentTaskId : existing.parentTaskId,
        scheduledDate:
          input.scheduledDate !== undefined ? input.scheduledDate : existing.scheduledDate,
        scheduledTime:
          input.scheduledTime !== undefined ? input.scheduledTime : existing.scheduledTime,
        deadline: input.deadline !== undefined ? input.deadline : existing.deadline,
        estimatedMinutes:
          input.estimatedMinutes !== undefined
            ? input.estimatedMinutes
            : existing.estimatedMinutes,
        externalUrl: input.externalUrl !== undefined ? input.externalUrl : existing.externalUrl,
        recurrenceRule:
          input.recurrenceRule !== undefined ? input.recurrenceRule : existing.recurrenceRule,
        sortOrder: input.sortOrder ?? existing.sortOrder,
        version: existing.version + 1,
        updatedAt: now,
        completedAt,
      })
      .where(eq(tasks.id, id));

    if (input.labelIds !== undefined) {
      await this.db.delete(taskLabels).where(eq(taskLabels.taskId, id));
      if (input.labelIds.length > 0) {
        await this.db
          .insert(taskLabels)
          .values(input.labelIds.map((labelId) => ({ taskId: id, labelId })));
      }
    }

    await this.logActivity("task", id, "update", source, `Updated "${input.title ?? existing.title}"`, input);
    const updated = await this.getTaskById(id);
    if (!updated) throw new HttpError(500, "Failed to reload updated task");
    return updated;
  }

  async bulkUpdateTasks(input: BulkUpdateTasksInput, source: TaskSource = "manual"): Promise<number> {
    const now = new Date().toISOString();
    if (input.patch.delete) {
      await this.db
        .update(tasks)
        .set({ deletedAt: now, updatedAt: now })
        .where(inArray(tasks.id, input.taskIds));
    } else {
      const updates: Record<string, unknown> = { updatedAt: now };
      if (input.patch.scheduledDate !== undefined) updates.scheduledDate = input.patch.scheduledDate;
      if (input.patch.projectId !== undefined) updates.projectId = input.patch.projectId;
      if (input.patch.priority !== undefined) updates.priority = input.patch.priority;
      if (input.patch.status !== undefined) updates.status = input.patch.status;
      await this.db.update(tasks).set(updates).where(inArray(tasks.id, input.taskIds));
    }
    await this.logActivity(
      "task",
      input.taskIds[0] ?? "bulk",
      "bulk_update",
      source,
      `Bulk updated ${input.taskIds.length} tasks`
    );
    return input.taskIds.length;
  }

  /**
   * Completes a task; if it has a recurrence_rule, transactionally inserts the
   * next occurrence in a single D1 batch guarded by recurrence_instance_key.
   */
  async completeTask(
    id: string,
    source: TaskSource = "manual",
    todayIso: string = getLocalToday()
  ): Promise<{ task: Task; nextOccurrence: Task | null }> {
    const existing = await this.getTaskById(id);
    if (!existing) throw new HttpError(404, "Task not found");

    const now = new Date().toISOString();
    const rule = parseRecurrenceRule(existing.recurrenceRule);
    const nextDate = rule ? computeNextOccurrence(rule, existing.scheduledDate, todayIso) : null;
    let nextId: string | null = null;

    if (nextDate) {
      nextId = crypto.randomUUID();
      const instanceKey = `${existing.id}:${nextDate}`;
      await this.db.batch([
        this.db
          .update(tasks)
          .set({
            status: "completed",
            completedAt: now,
            updatedAt: now,
            version: existing.version + 1,
          })
          .where(eq(tasks.id, id)),
        this.db
          .insert(tasks)
          .values({
            id: nextId,
            title: existing.title,
            description: existing.description,
            status: "open",
            priority: existing.priority,
            projectId: existing.projectId,
            sectionId: existing.sectionId,
            parentTaskId: existing.parentTaskId,
            scheduledDate: nextDate,
            scheduledTime: existing.scheduledTime,
            deadline: existing.deadline,
            estimatedMinutes: existing.estimatedMinutes,
            externalUrl: existing.externalUrl,
            recurrenceRule: existing.recurrenceRule,
            recurrenceInstanceKey: instanceKey,
            sortOrder: nextSortOrder(),
            source,
            version: 1,
            createdAt: now,
            updatedAt: now,
            completedAt: null,
            deletedAt: null,
          })
          .onConflictDoNothing(),
      ]);
    } else {
      await this.db
        .update(tasks)
        .set({
          status: "completed",
          completedAt: now,
          updatedAt: now,
          version: existing.version + 1,
        })
        .where(eq(tasks.id, id));
    }

    await this.logActivity("task", id, "complete", source, `Completed "${existing.title}"`);
    const completed = await this.getTaskById(id);
    if (!completed) throw new HttpError(500, "Failed to load completed task");
    const nextOccurrence = nextId ? await this.getTaskById(nextId) : null;
    return { task: completed, nextOccurrence };
  }

  async reopenTask(id: string, source: TaskSource = "manual"): Promise<Task> {
    const existing = await this.getTaskById(id);
    if (!existing) throw new HttpError(404, "Task not found");
    const now = new Date().toISOString();
    await this.db
      .update(tasks)
      .set({ status: "open", completedAt: null, updatedAt: now, version: existing.version + 1 })
      .where(eq(tasks.id, id));
    await this.logActivity("task", id, "reopen", source, `Reopened "${existing.title}"`);
    return (await this.getTaskById(id))!;
  }

  async softDeleteTask(id: string, source: TaskSource = "manual"): Promise<void> {
    const existing = await this.getTaskById(id);
    const now = new Date().toISOString();
    await this.db
      .update(tasks)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(tasks.id, id), isNull(tasks.deletedAt)));
    if (existing) {
      await this.logActivity("task", id, "delete", source, `Moved "${existing.title}" to Trash`);
    }
  }

  async restoreTask(id: string, source: TaskSource = "manual"): Promise<Task> {
    const existing = await this.getTaskById(id, true);
    if (!existing) throw new HttpError(404, "Task not found");
    const now = new Date().toISOString();
    await this.db
      .update(tasks)
      .set({ deletedAt: null, updatedAt: now, version: existing.version + 1 })
      .where(eq(tasks.id, id));
    await this.logActivity("task", id, "restore", source, `Restored "${existing.title}"`);
    return (await this.getTaskById(id))!;
  }

  async permanentlyDeleteTask(id: string): Promise<void> {
    await this.db.delete(tasks).where(eq(tasks.id, id));
  }

  private async hydrateTaskLabels(rows: Array<typeof tasks.$inferSelect>): Promise<Task[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const joins = await this.db
      .select({
        taskId: taskLabels.taskId,
        id: labels.id,
        name: labels.name,
        color: labels.color,
        createdAt: labels.createdAt,
      })
      .from(taskLabels)
      .innerJoin(labels, eq(taskLabels.labelId, labels.id))
      .where(inArray(taskLabels.taskId, ids));

    const map = new Map<string, Label[]>();
    for (const j of joins) {
      const list = map.get(j.taskId) ?? [];
      list.push({ id: j.id, name: j.name, color: j.color, createdAt: j.createdAt });
      map.set(j.taskId, list);
    }

    return rows.map((r) => ({
      ...r,
      status: r.status as TaskStatus,
      priority: r.priority as TaskPriority,
      source: r.source as TaskSource,
      labels: map.get(r.id) ?? [],
    }));
  }
}
