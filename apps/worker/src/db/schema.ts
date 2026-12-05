import { index, integer, primaryKey, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";

/**
 * Every table here holds one account's data and carries `user_id` (see
 * src/accounts.ts for the id). It is NOT NULL with no default in this schema,
 * so an insert that forgets it doesn't compile; reads and writes go through
 * AccountDb (src/db/account-db.ts), which adds it to every query.
 */
const userId = () => text("user_id").notNull();

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  userId: userId(),
  name: text("name").notNull(),
  color: text("color").notNull().default("#3B6EF8"),
  icon: text("icon"),
  sortOrder: text("sort_order").notNull(),
  archivedAt: text("archived_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sections = sqliteTable(
  "sections",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sortOrder: text("sort_order").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    projectSortIdx: index("idx_sections_user_project").on(table.userId, table.projectId, table.sortOrder),
  })
);

/** One per task, for sorting and filtering (see migrations/0004_categories.sql). */
export const categories = sqliteTable(
  "categories",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    name: text("name").notNull(),
    color: text("color").notNull().default("#8E8E93"),
    sortOrder: text("sort_order").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    namePerAccount: unique().on(table.userId, table.name),
  })
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").notNull().default("open"),
    priority: integer("priority").notNull().default(3),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "set null" }),
    sectionId: text("section_id"),
    parentTaskId: text("parent_task_id"),
    scheduledDate: text("scheduled_date"),
    scheduledTime: text("scheduled_time"),
    deadline: text("deadline"),
    estimatedMinutes: integer("estimated_minutes"),
    externalUrl: text("external_url"),
    recurrenceRule: text("recurrence_rule"),
    recurrenceInstanceKey: text("recurrence_instance_key"),
    sortOrder: text("sort_order").notNull(),
    source: text("source").notNull().default("manual"),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    completedAt: text("completed_at"),
    deletedAt: text("deleted_at"),
  },
  (table) => ({
    activeScheduleIdx: index("idx_tasks_user_schedule").on(
      table.userId,
      table.deletedAt,
      table.status,
      table.scheduledDate
    ),
    projectIdx: index("idx_tasks_user_project").on(table.userId, table.deletedAt, table.projectId, table.status),
    deadlineIdx: index("idx_tasks_user_deadline").on(table.userId, table.deletedAt, table.status, table.deadline),
  })
);

export const labels = sqliteTable(
  "labels",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    name: text("name").notNull(),
    color: text("color").notNull().default("#5E6676"),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    namePerAccount: unique().on(table.userId, table.name),
  })
);

export const taskLabels = sqliteTable(
  "task_labels",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    labelId: text("label_id")
      .notNull()
      .references(() => labels.id, { onDelete: "cascade" }),
    userId: userId(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.taskId, table.labelId] }),
  })
);

export const savedViews = sqliteTable("saved_views", {
  id: text("id").primaryKey(),
  userId: userId(),
  name: text("name").notNull(),
  icon: text("icon"),
  color: text("color").notNull().default("#3B6EF8"),
  filterAst: text("filter_ast").notNull(),
  pinned: integer("pinned").notNull().default(1),
  sortOrder: text("sort_order").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const apiTokens = sqliteTable("api_tokens", {
  id: text("id").primaryKey(),
  userId: userId(),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  tokenPrefix: text("token_prefix").notNull(),
  scopes: text("scopes").notNull(),
  lastUsedAt: text("last_used_at"),
  revokedAt: text("revoked_at"),
  createdAt: text("created_at").notNull(),
});

export const activityLog = sqliteTable("activity_log", {
  id: text("id").primaryKey(),
  userId: userId(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  action: text("action").notNull(),
  source: text("source").notNull().default("manual"),
  summary: text("summary").notNull(),
  diffJson: text("diff_json"),
  createdAt: text("created_at").notNull(),
});

export const idempotencyKeys = sqliteTable(
  "idempotency_keys",
  {
    userId: userId(),
    key: text("key").notNull(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    statusCode: integer("status_code").notNull(),
    responseJson: text("response_json").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.key] }),
  })
);

export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    endpointPerAccount: unique().on(table.userId, table.endpoint),
  })
);

export const reminders = sqliteTable("reminders", {
  id: text("id").primaryKey(),
  userId: userId(),
  taskId: text("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" }),
  remindAt: text("remind_at").notNull(),
  sentAt: text("sent_at"),
  createdAt: text("created_at").notNull(),
});
