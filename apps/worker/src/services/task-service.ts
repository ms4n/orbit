import { asc, desc, eq, ilike, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import {
  addDays,
  computeNextOccurrence,
  getLocalToday,
  parseRecurrenceRule,
  type BootstrapPayload,
  MAX_TASK_PAGES,
  type BulkUpdateTasksInput,
  type Category,
  type CreateTaskInput,
  type CreateTaskPageInput,
  type FilterGroup,
  type Label,
  type Project,
  type Reminder,
  type SavedView,
  type Section,
  type Task,
  type TaskDetail,
  type TaskPage,
  type TaskPageSummary,
  type TaskPriority,
  type TaskSource,
  type TaskStatus,
  type UpdateTaskInput,
  type UpdateTaskPageInput,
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
  taskPages,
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
    const [activeTaskRows, projectRows, sectionRows, labelRows, joinRows, viewRows, reminderRows, categoryRows, pageRows] =
      await this.db.transaction(async (tx) => {
        const active = await tx
          .select(tasks, isNull(tasks.deletedAt), ne(tasks.status, "completed"), ne(tasks.status, "cancelled"))
          .orderBy(asc(tasks.sortOrder));
        return [
            active,
            await tx.select(projects, isNull(projects.archivedAt)).orderBy(asc(projects.sortOrder)),
            await tx.select(sections).orderBy(asc(sections.sortOrder)),
            await tx.select(labels).orderBy(asc(labels.name)),
            await tx.select(taskLabels),
            await tx.select(savedViews).orderBy(asc(savedViews.sortOrder)),
            await tx.select(reminders, isNull(reminders.sentAt)),
            await tx.select(categories).orderBy(asc(categories.sortOrder)),
            // Titles only: a list never carries tab text (up to 20 x 50,000 characters a task).
            await tx.selectFieldsIn(
              taskPages,
              PAGE_SUMMARY_FIELDS,
              taskPages.taskId,
              active.map((t) => t.id)
            ),
          ] as const;
      }, READ_SNAPSHOT);

    const pagesByTask = groupPages(pageRows);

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
      pages: pagesByTask.get(row.id) ?? [],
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

  /** One task with its tabs in full (their text too): GET /tasks/:id, MCP and the assistant's get_task. */
  async getTaskDetail(id: string): Promise<TaskDetail | null> {
    const task = await this.getTaskById(id);
    if (!task) return null;
    const rows = await this.db.select(taskPages, eq(taskPages.taskId, id));
    return { ...task, pages: groupPages(rows).get(id) ?? [] };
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
        const inserted = await tx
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
          .onConflictDoNothing()
          .returning({ id: tasks.id });
        // The next copy keeps the tabs, as it keeps the notes.
        if (inserted.length > 0) {
          await this.copyPagesTo(newId, await tx.select(taskPages, eq(taskPages.taskId, existing.id)), tx);
        }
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

  // Pages: extra Markdown tabs after a task's notes. Each change locks the
  // task row, so the tab limit and title check can't race, and touches the
  // task's updatedAt, so other devices see the task changed. The version is
  // left alone: a tab autosave must not make the next edit of the task's own
  // fields a conflict (tab text is last-write-wins, like the notes).

  /**
   * Locks this account's task row (not in Trash) for the rest of `tx`, sets
   * its updatedAt, and returns it. 404 when there is no such task.
   */
  private async touchTaskForPages(tx: AccountDb, taskId: string, now: string) {
    const [row] = await tx.select(tasks, eq(tasks.id, taskId), isNull(tasks.deletedAt)).limit(1).for("update");
    if (!row) throw new HttpError(404, "Task not found");
    await tx.update(tasks, { updatedAt: now }, eq(tasks.id, taskId));
    return row;
  }

  private async assertTitleFree(tx: AccountDb, taskId: string, title: string, exceptPageId?: string) {
    const [clash] = await tx
      .select(
        taskPages,
        eq(taskPages.taskId, taskId),
        sql`lower(${taskPages.title}) = lower(${title})`,
        exceptPageId ? ne(taskPages.id, exceptPageId) : undefined
      )
      .limit(1);
    if (clash) throw new HttpError(400, `This task already has a tab named "${clash.title}".`);
  }

  async addPage(taskId: string, input: CreateTaskPageInput, source: TaskSource = "manual"): Promise<TaskPage> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const task = await this.db.transaction(async (tx) => {
      const row = await this.touchTaskForPages(tx, taskId, now);
      const pages = await tx.select(taskPages, eq(taskPages.taskId, taskId));
      if (pages.length >= MAX_TASK_PAGES) throw new HttpError(400, `A task can have at most ${MAX_TASK_PAGES} tabs.`);
      await this.assertTitleFree(tx, taskId, input.title);
      await tx
        .insert(taskPages, {
          id,
          taskId,
          title: input.title,
          body: input.body ?? "",
          // After the last tab.
          sortOrder: Math.min(Math.max(-1, ...pages.map((p) => p.sortOrder)) + 1, 2_147_483_647),
          createdAt: now,
          updatedAt: now,
        })
        .catch(duplicateTitleAs400);
      return row;
    });
    await this.logActivity("task", taskId, "page_add", source, `Added tab "${input.title}" to "${task.title}"`);
    return this.loadPage(taskId, id);
  }

  async updatePage(
    taskId: string,
    pageId: string,
    input: UpdateTaskPageInput,
    source: TaskSource = "manual"
  ): Promise<TaskPage> {
    const now = new Date().toISOString();
    // Only the fields sent change.
    const set: Partial<typeof taskPages.$inferInsert> = { updatedAt: now };
    if (input.title !== undefined) set.title = input.title;
    if (input.body !== undefined) set.body = input.body;
    if (input.sortOrder !== undefined) set.sortOrder = input.sortOrder;
    const task = await this.db.transaction(async (tx) => {
      const row = await this.touchTaskForPages(tx, taskId, now);
      const [page] = await tx.select(taskPages, eq(taskPages.id, pageId), eq(taskPages.taskId, taskId)).limit(1);
      if (!page) throw new HttpError(404, "Tab not found");
      if (input.title !== undefined) await this.assertTitleFree(tx, taskId, input.title, pageId);
      await tx
        .update(taskPages, set, eq(taskPages.id, pageId), eq(taskPages.taskId, taskId))
        .catch(duplicateTitleAs400);
      return row;
    });
    await this.logActivity("task", taskId, "page_update", source, `Updated a tab of "${task.title}"`, {
      pageId,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
    });
    return this.loadPage(taskId, pageId);
  }

  async deletePage(taskId: string, pageId: string, source: TaskSource = "manual"): Promise<void> {
    const now = new Date().toISOString();
    const { task, page } = await this.db.transaction(async (tx) => {
      const row = await this.touchTaskForPages(tx, taskId, now);
      const [found] = await tx.select(taskPages, eq(taskPages.id, pageId), eq(taskPages.taskId, taskId)).limit(1);
      if (!found) throw new HttpError(404, "Tab not found");
      await tx.delete(taskPages, eq(taskPages.id, pageId), eq(taskPages.taskId, taskId));
      return { task: row, page: found };
    });
    await this.logActivity("task", taskId, "page_delete", source, `Deleted tab "${page.title}" from "${task.title}"`);
  }

  /** A page of a task by id, or by exact title ignoring case (for MCP and the assistant). */
  async findPage(taskId: string, ref: string): Promise<TaskPageSummary> {
    const task = await this.getTaskById(taskId);
    if (!task) throw new HttpError(404, "Task not found");
    const r = ref.trim();
    const page = task.pages.find((p) => p.id === r) ?? task.pages.find((p) => foldTitle(p.title) === foldTitle(r));
    if (!page) throw new HttpError(404, `The task has no tab "${r}".`);
    return page;
  }

  /**
   * Copies tabs onto a task (import, the next copy of a recurring task),
   * skipping titles it already has and anything past the limit.
   */
  async copyPagesTo(taskId: string, pages: { title: string; body?: string }[], tx: AccountDb = this.db) {
    if (pages.length === 0) return;
    const now = new Date().toISOString();
    const seen = new Set<string>();
    const rows: Omit<typeof taskPages.$inferInsert, "userId">[] = [];
    for (const p of pages) {
      const title = p.title.trim();
      const key = foldTitle(title);
      if (!title || seen.has(key) || rows.length >= MAX_TASK_PAGES) continue;
      seen.add(key);
      rows.push({
        id: crypto.randomUUID(),
        taskId,
        title,
        body: p.body ?? "",
        sortOrder: rows.length,
        createdAt: now,
        updatedAt: now,
      });
    }
    if (rows.length > 0) await tx.insert(taskPages, rows).onConflictDoNothing();
  }

  private async loadPage(taskId: string, pageId: string): Promise<TaskPage> {
    const [row] = await this.db.select(taskPages, eq(taskPages.id, pageId), eq(taskPages.taskId, taskId)).limit(1);
    if (!row) throw new HttpError(404, "Tab not found");
    return toTaskPage(row);
  }

  private async hydrateTaskLabels(rows: Array<typeof tasks.$inferSelect>): Promise<Task[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const joins = await this.db.selectIn(taskLabels, taskLabels.taskId, ids);
    const pagesByTask = groupPages(await this.db.selectFieldsIn(taskPages, PAGE_SUMMARY_FIELDS, taskPages.taskId, ids));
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

    return rows.map((r) => ({ ...toTask(r), labels: map.get(r.id) ?? [], pages: pagesByTask.get(r.id) ?? [] }));
  }
}

/**
 * Tab titles compare like the unique index on (task_id, lower(title)): on
 * COLLATE "C" text, Postgres lower() folds ASCII letters only, so "Über" and
 * "über" are different titles. JS toLowerCase() would fold both; this doesn't.
 */
export function foldTitle(title: string): string {
  return title.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** The unique index on (task_id, lower(title)) caught a clash the check missed: a 400, not a 500. */
function duplicateTitleAs400(err: unknown): never {
  const code = (err as { code?: string; cause?: { code?: string } })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
  if (code === "23505") throw new HttpError(400, "This task already has a tab with that name.");
  throw err;
}

/*
 * Row -> API shape. user_id stays on the server: the client never needs it.
 */
type Row<T extends { $inferSelect: unknown }> = T["$inferSelect"];

export function toTask({ userId: _u, ...r }: Row<typeof tasks>): Omit<Task, "labels" | "pages"> {
  return {
    ...r,
    status: r.status as TaskStatus,
    priority: r.priority as TaskPriority,
    source: r.source as TaskSource,
  };
}
export function toTaskPage({ userId: _u, taskId: _t, ...r }: Row<typeof taskPages>): TaskPage {
  return r;
}

/** What task lists carry per tab: everything but the text. */
const PAGE_SUMMARY_FIELDS = {
  id: taskPages.id,
  taskId: taskPages.taskId,
  title: taskPages.title,
  sortOrder: taskPages.sortOrder,
  createdAt: taskPages.createdAt,
  updatedAt: taskPages.updatedAt,
};

type PageRowLike = { id: string; taskId: string; title: string; sortOrder: number; createdAt: string; updatedAt: string; body?: string };

/**
 * Pages by task id, each list by sortOrder then createdAt (then id, so ties
 * are stable). Full rows give TaskPage (with body), summary rows TaskPageSummary.
 */
function groupPages<R extends PageRowLike>(
  rows: R[]
): Map<string, R extends { body: string } ? TaskPage[] : TaskPageSummary[]> {
  const sorted = [...rows].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
  const map = new Map<string, (TaskPage | TaskPageSummary)[]>();
  for (const { taskId, ...page } of sorted) {
    const { userId: _u, ...clean } = page as typeof page & { userId?: string };
    const list = map.get(taskId) ?? [];
    list.push(clean);
    map.set(taskId, list);
  }
  return map as Map<string, R extends { body: string } ? TaskPage[] : TaskPageSummary[]>;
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
