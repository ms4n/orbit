import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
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
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sortOrder: text("sort_order").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    projectSortIdx: index("idx_sections_project").on(table.projectId, table.sortOrder),
  })
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").notNull().default("open"),
    priority: integer("priority").notNull().default(3),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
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
    activeScheduleIdx: index("idx_tasks_active_schedule").on(
      table.deletedAt,
      table.status,
      table.scheduledDate
    ),
    projectIdx: index("idx_tasks_project").on(table.deletedAt, table.projectId, table.status),
    deadlineIdx: index("idx_tasks_deadline").on(table.deletedAt, table.status, table.deadline),
  })
);

export const labels = sqliteTable("labels", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  color: text("color").notNull().default("#5E6676"),
  createdAt: text("created_at").notNull(),
});

export const taskLabels = sqliteTable(
  "task_labels",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    labelId: text("label_id")
      .notNull()
      .references(() => labels.id, { onDelete: "cascade" }),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.taskId, table.labelId] }),
  })
);

export const savedViews = sqliteTable("saved_views", {
  id: text("id").primaryKey(),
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
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  action: text("action").notNull(),
  source: text("source").notNull().default("manual"),
  summary: text("summary").notNull(),
  diffJson: text("diff_json"),
  createdAt: text("created_at").notNull(),
});

export const idempotencyKeys = sqliteTable("idempotency_keys", {
  key: text("key").primaryKey(),
  method: text("method").notNull(),
  path: text("path").notNull(),
  statusCode: integer("status_code").notNull(),
  responseJson: text("response_json").notNull(),
  createdAt: text("created_at").notNull(),
});

export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: text("id").primaryKey(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  userAgent: text("user_agent"),
  createdAt: text("created_at").notNull(),
});

export const reminders = sqliteTable("reminders", {
  id: text("id").primaryKey(),
  taskId: text("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" }),
  remindAt: text("remind_at").notNull(),
  sentAt: text("sent_at"),
  createdAt: text("created_at").notNull(),
});
