import { asc, desc, eq, ilike, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import {
  addDays,
  computeNextOccurrence,
  getLocalToday,
  parseRecurrenceRule,
  type BootstrapPayload,
  type BulkUpdateTasksInput,
  type Category,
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
  categories,
  labels,
  projects,
  reminders,
  savedViews,
  sections,
  taskLabels,
  tasks,
} from "../db/schema";
import type { AccountDb } from "../db/account-db";
import { READ_SNAPSHOT } from "../db/client";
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

/**
 * Task reads and writes for ONE account. It only ever sees the database
 * through an AccountDb, so every query is limited to that account; ids from
 * another account behave as "not found".
 */
export class TaskService {
  constructor(private db: AccountDb) {}

  /**
   * Checks that ids a task points at (project, section, parent, labels) are
   * this account's. Without it a client could attach another account's
   * project or label id to its own task.
   */
  async assertOwnRefs(refs: {
    projectId?: string | null;
    sectionId?: string | null;
    parentTaskId?: string | null;
    categoryId?: string | null;
    labelIds?: string[];
  }): Promise<void> {
    if (refs.categoryId) {
      const [cat] = await this.db.select(categories, eq(categories.id, refs.categoryId)).limit(1);
      if (!cat) throw new HttpError(404, "Category not found");
    }
    if (refs.projectId) {
      const [p] = await this.db.select(projects, eq(projects.id, refs.projectId)).limit(1);
      if (!p) throw new HttpError(404, "Project not found");
    }
    if (refs.sectionId) {
      const [sec] = await this.db.select(sections, eq(sections.id, refs.sectionId)).limit(1);
      if (!sec) throw new HttpError(404, "Section not found");
    }
    if (refs.parentTaskId) {
      const [t] = await this.db.select(tasks, eq(tasks.id, refs.parentTaskId)).limit(1);
      if (!t) throw new HttpError(404, "Parent task not found");
    }
    const ids = Array.from(new Set(refs.labelIds ?? []));
    if (ids.length > 0) {
      const found = await this.db.selectIn(labels, labels.id, ids);
      if (found.length !== ids.length) throw new HttpError(404, "Label not found");
    }
  }

  private async logActivity(
    entityType: "task" | "project" | "label" | "view" | "category",
    entityId: string,
    action: string,
    source: TaskSource,
    summary: string,
    diff?: unknown
  ) {
    await this.db.insert(activityLog, {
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

  async getBootstrap(user: SessionUser, accounts: SessionUser[]): Promise<BootstrapPayload> {
    const [activeTaskRows, projectRows, sectionRows, labelRows, joinRows, viewRows, reminderRows, categoryRows] =
      await this.db.transaction(
        async (tx) =>
          [
            await tx
              .select(tasks, isNull(tasks.deletedAt), ne(tasks.status, "completed"), ne(tasks.status, "cancelled"))
              .orderBy(asc(tasks.sortOrder)),
            await tx.select(projects, isNull(projects.archivedAt)).orderBy(asc(projects.sortOrder)),
            await tx.select(sections).orderBy(asc(sections.sortOrder)),
            await tx.select(labels).orderBy(asc(labels.name)),
            await tx.select(taskLabels),
            await tx.select(savedViews).orderBy(asc(savedViews.sortOrder)),
            await tx.select(reminders, isNull(reminders.sentAt)),
            await tx.select(categories).orderBy(asc(categories.sortOrder)),
          ] as const,
        READ_SNAPSHOT
      );

    const labelMap = new Map<string, Label>();
    for (const row of labelRows) labelMap.set(row.id, toLabel(row));

    const labelsByTask = new Map<string, Label[]>();
    for (const j of joinRows) {
      const lbl = labelMap.get(j.labelId);
      if (!lbl) continue;
      const list = labelsByTask.get(j.taskId) ?? [];
      list.push(lbl);
      labelsByTask.set(j.taskId, list);
    }

    const hydratedTasks: Task[] = activeTaskRows.map((row) => ({
      ...toTask(row),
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
      accounts,
      tasks: hydratedTasks,
      projects: projectRows.map(toProject),
      sections: sectionRows.map(toSection),
      labels: labelRows.map(toLabel),
      categories: categoryRows.map(toCategory),
      savedViews: parsedViews,
      reminders: reminderRows.map(toReminder),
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
        .select(tasks, isNotNull(tasks.deletedAt))
        .orderBy(desc(tasks.deletedAt))
        .limit(limit);
      return this.hydrateTaskLabels(rows);
    }

    const conditions = [isNull(tasks.deletedAt)];

    if (params.projectId) {
      conditions.push(eq(tasks.projectId, params.projectId));
      conditions.push(params.view === "completed" ? eq(tasks.status, "completed") : ne(tasks.status, "completed"));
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
      .select(tasks, ...conditions)
      .orderBy(
        // NULLS LAST: where SQLite put them for DESC (Postgres would put them first).
        params.view === "completed" ? sql`${tasks.completedAt} desc nulls last` : asc(tasks.priority),
        asc(tasks.sortOrder)
      )
      .limit(limit);

    return this.hydrateTaskLabels(rows);
  }

  async searchTasks(query: string, includeCompleted = true): Promise<Task[]> {
    // Searched for literally: \, % and _ in the query are not wildcards.
    const q = `%${query.trim().replace(/[\\%_]/g, "\\$&")}%`;
    const conditions = [
      isNull(tasks.deletedAt),
      // ILIKE: SQLite's LIKE ignored (ASCII) case; with COLLATE "C" so does this.
      or(ilike(tasks.title, q), ilike(tasks.description, q))!,
    ];
    if (!includeCompleted) {
      conditions.push(ne(tasks.status, "completed"));
    }
    const rows = await this.db
      .select(tasks, ...conditions)
      .orderBy(desc(tasks.updatedAt))
      .limit(50);
    return this.hydrateTaskLabels(rows);
  }

  async getTaskById(id: string, includeDeleted = false): Promise<Task | null> {
    const [row] = await this.db
      .select(tasks, eq(tasks.id, id), includeDeleted ? undefined : isNull(tasks.deletedAt))
      .limit(1);
    if (!row) return null;
    const [hydrated] = await this.hydrateTaskLabels([row]);
    return hydrated ?? null;
  }

  /**
   * A category that no longer exists (deleted while a change waited in the
   * offline queue) becomes "none" rather than failing the whole change.
   */
  private async liveCategory(id: string | null | undefined): Promise<string | null | undefined> {
    if (!id) return id;
    const [cat] = await this.db.select(categories, eq(categories.id, id)).limit(1);
    return cat ? id : null;
  }

  async createTask(input: CreateTaskInput, source: TaskSource = "manual"): Promise<Task> {
    input = { ...input, categoryId: await this.liveCategory(input.categoryId) };
    await this.assertOwnRefs(input);
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const sortOrder = nextSortOrder();

    await this.db.insert(tasks, {
      id,
      title: input.title,
      description: input.description ?? null,
      status: input.status ?? "open",
      priority: input.priority ?? 3,
      projectId: input.projectId ?? null,
      categoryId: input.categoryId ?? null,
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
      const existing = await this.db.select(labels);
      const byLower = new Map(existing.map((l) => [l.name.toLowerCase(), l.id]));
      for (const rawName of input.labelNames) {
        const key = rawName.toLowerCase();
        let labelId = byLower.get(key);
        if (!labelId) {
          labelId = crypto.randomUUID();
          await this.db
            .insert(labels, { id: labelId, name: rawName, color: "#5E6676", createdAt: now })
            .onConflictDoNothing();
          byLower.set(key, labelId);
        }
        resolvedLabelIds.add(labelId);
      }
    }

    if (resolvedLabelIds.size > 0) {
      await this.db.insert(
        taskLabels,
        Array.from(resolvedLabelIds).map((labelId) => ({ taskId: id, labelId }))
      );
    }

    await this.logActivity("task", id, "create", source, `Created "${input.title}"`);
    const created = await this.getTaskById(id);
    if (!created) throw new HttpError(500, "Failed to load newly created task");
    return created;
  }

  async updateTask(id: string, input: UpdateTaskInput, source: TaskSource = "manual"): Promise<Task> {
    if (input.categoryId !== undefined) input = { ...input, categoryId: await this.liveCategory(input.categoryId) };
    const existing = await this.getTaskById(id);
    if (!existing) throw new HttpError(404, "Task not found");

    if (!input.force && input.version !== undefined && input.version !== existing.version) {
      throw new HttpError(409, "Version conflict: task was modified on another device");
    }
    await this.assertOwnRefs({
      projectId: input.projectId,
      sectionId: input.sectionId,
      parentTaskId: input.parentTaskId,
      categoryId: input.categoryId,
      labelIds: input.labelIds,
    });

    const now = new Date().toISOString();
    const nextStatus = input.status ?? existing.status;
    const completedAt =
      nextStatus === "completed"
        ? existing.completedAt ?? now
        : input.status !== undefined
          ? null
          : existing.completedAt;

    // The version can change during reference checks. Check it again in the
    // same SQL statement that writes the note, before replacing any labels.
    const written = await this.db
      .update(
        tasks,
        {
          title: input.title ?? existing.title,
          description: input.description !== undefined ? input.description : existing.description,
          status: nextStatus,
          priority: input.priority ?? existing.priority,
          projectId: input.projectId !== undefined ? input.projectId : existing.projectId,
          categoryId: input.categoryId !== undefined ? input.categoryId : existing.categoryId,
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
        },
        eq(tasks.id, id),
        isNull(tasks.deletedAt),
        !input.force && input.version !== undefined ? eq(tasks.version, input.version) : undefined
      )
      .returning({ id: tasks.id });
    if (written.length === 0) {
      throw new HttpError(409, "Version conflict: task was modified on another device");
    }

    if (input.labelIds !== undefined) {
      await this.db.delete(taskLabels, eq(taskLabels.taskId, id));
      if (input.labelIds.length > 0) {
        await this.db.insert(
          taskLabels,
          Array.from(new Set(input.labelIds)).map((labelId) => ({ taskId: id, labelId }))
        );
      }
    }

    await this.logActivity("task", id, "update", source, `Updated "${input.title ?? existing.title}"`, input);
    const updated = await this.getTaskById(id);
    if (!updated) throw new HttpError(500, "Failed to reload updated task");
    return updated;
  }

  async bulkUpdateTasks(input: BulkUpdateTasksInput, source: TaskSource = "manual"): Promise<number> {
    const now = new Date().toISOString();
    // Only this account's tasks count (and change); other ids are ignored.
    const own = await this.db.selectIn(tasks, tasks.id, input.taskIds);
    const ownIds = own.map((t) => t.id);
    if (ownIds.length === 0) return 0;
    if (input.patch.delete) {
      await this.db.updateIn(tasks, { deletedAt: now, updatedAt: now }, tasks.id, ownIds);
    } else {
      await this.assertOwnRefs({
        projectId: input.patch.projectId,
        categoryId: input.patch.categoryId,
      });
      const updates: Record<string, unknown> = { updatedAt: now };
      if (input.patch.scheduledDate !== undefined) updates.scheduledDate = input.patch.scheduledDate;
      if (input.patch.projectId !== undefined) updates.projectId = input.patch.projectId;
      if (input.patch.categoryId !== undefined) updates.categoryId = input.patch.categoryId;
      if (input.patch.priority !== undefined) updates.priority = input.patch.priority;
      if (input.patch.status !== undefined) updates.status = input.patch.status;
      await this.db.updateIn(tasks, updates, tasks.id, ownIds);
    }
    await this.logActivity(
      "task",
      ownIds[0] ?? "bulk",
      "bulk_update",
      source,
      `Bulk updated ${ownIds.length} tasks`
    );
    return ownIds.length;
  }

  /**
   * Completes a task; if it has a recurrence_rule, inserts the next
   * occurrence in the same transaction, guarded by recurrence_instance_key.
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
      const newId = crypto.randomUUID();
      nextId = newId;
      const instanceKey = `${existing.id}:${nextDate}`;
      await this.db.transaction(async (tx) => {
        await tx.update(
          tasks,
          {
            status: "completed",
            completedAt: now,
            updatedAt: now,
            version: existing.version + 1,
          },
          eq(tasks.id, id)
        );
        await tx
          .insert(tasks, {
            id: newId,
            title: existing.title,
            description: existing.description,
            status: "open",
            priority: existing.priority,
            projectId: existing.projectId,
            categoryId: existing.categoryId,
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
          .onConflictDoNothing();
      });
    } else {
      await this.db.update(
        tasks,
        {
          status: "completed",
          completedAt: now,
          updatedAt: now,
          version: existing.version + 1,
        },
        eq(tasks.id, id)
      );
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
    await this.db.update(
      tasks,
      { status: "open", completedAt: null, updatedAt: now, version: existing.version + 1 },
      eq(tasks.id, id)
    );
    await this.logActivity("task", id, "reopen", source, `Reopened "${existing.title}"`);
    return (await this.getTaskById(id))!;
  }

  async softDeleteTask(id: string, source: TaskSource = "manual"): Promise<void> {
    const existing = await this.getTaskById(id);
    if (!existing) throw new HttpError(404, "Task not found");
    const now = new Date().toISOString();
    await this.db.update(tasks, { deletedAt: now, updatedAt: now }, eq(tasks.id, id), isNull(tasks.deletedAt));
    await this.logActivity("task", id, "delete", source, `Moved "${existing.title}" to Trash`);
  }

  async restoreTask(id: string, source: TaskSource = "manual"): Promise<Task> {
    const existing = await this.getTaskById(id, true);
    if (!existing) throw new HttpError(404, "Task not found");
    const now = new Date().toISOString();
    await this.db.update(tasks, { deletedAt: null, updatedAt: now, version: existing.version + 1 }, eq(tasks.id, id));
    await this.logActivity("task", id, "restore", source, `Restored "${existing.title}"`);
    return (await this.getTaskById(id))!;
  }

  async permanentlyDeleteTask(id: string): Promise<void> {
    const existing = await this.getTaskById(id, true);
    if (!existing) throw new HttpError(404, "Task not found");
    await this.db.delete(tasks, eq(tasks.id, id));
  }

  private async hydrateTaskLabels(rows: Array<typeof tasks.$inferSelect>): Promise<Task[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const joins = await this.db.selectIn(taskLabels, taskLabels.taskId, ids);
    const labelIds = Array.from(new Set(joins.map((j) => j.labelId)));
    const labelRows = labelIds.length > 0 ? await this.db.selectIn(labels, labels.id, labelIds) : [];
    const byId = new Map(labelRows.map((l) => [l.id, toLabel(l)]));

    const map = new Map<string, Label[]>();
    for (const j of joins) {
      const label = byId.get(j.labelId);
      if (!label) continue;
      const list = map.get(j.taskId) ?? [];
      list.push(label);
      map.set(j.taskId, list);
    }

    return rows.map((r) => ({ ...toTask(r), labels: map.get(r.id) ?? [] }));
  }
}

/*
 * Row -> API shape. user_id stays on the server: the client never needs it.
 */
type Row<T extends { $inferSelect: unknown }> = T["$inferSelect"];

export function toTask({ userId: _u, ...r }: Row<typeof tasks>): Omit<Task, "labels"> {
  return {
    ...r,
    status: r.status as TaskStatus,
    priority: r.priority as TaskPriority,
    source: r.source as TaskSource,
  };
}
export function toLabel({ userId: _u, ...r }: Row<typeof labels>): Label {
  return r;
}
export function toCategory({ userId: _u, ...r }: Row<typeof categories>): Category {
  return r;
}
export function toProject({ userId: _u, ...r }: Row<typeof projects>): Project {
  return r;
}
export function toSection({ userId: _u, ...r }: Row<typeof sections>): Section {
  return r;
}
export function toReminder({ userId: _u, ...r }: Row<typeof reminders>): Reminder {
  return r;
}
