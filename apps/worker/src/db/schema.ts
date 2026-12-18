import { bigint, index, integer, jsonb, pgTable, primaryKey, text, unique } from "drizzle-orm/pg-core";

/**
 * Postgres tables (the DDL is migrations-pg/; this file only types queries).
 * Timestamps are ISO-8601 UTC text and flags are 0/1 integers, as they were
 * on D1, and every text column uses COLLATE "C" (byte order, like SQLite), so
 * fractional sort_order keys and ISO strings compare the same way.
 *
 * Every table here holds one account's data and carries `user_id` (see
 * src/accounts.ts for the id). It is NOT NULL with no default in this schema,
 * so an insert that forgets it doesn't compile; reads and writes go through
 * AccountDb (src/db/account-db.ts), which adds it to every query.
 */
const userId = () => text("user_id").notNull();

export const projects = pgTable("projects", {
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

export const sections = pgTable(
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

/** One per task, for sorting and filtering . */
export const categories = pgTable(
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

export const tasks = pgTable(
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

export const labels = pgTable(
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

export const taskLabels = pgTable(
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

/**
 * Extra Markdown tabs on a task, after its notes (migrations-pg/0005).
 * Titles are unique per task ignoring case (a unique index on lower(title)).
 */
export const taskPages = pgTable(
  "task_pages",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    taskSortIdx: index("idx_task_pages_user_task").on(table.userId, table.taskId, table.sortOrder),
  })
);

export const savedViews = pgTable("saved_views", {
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

export const apiTokens = pgTable("api_tokens", {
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

export const activityLog = pgTable("activity_log", {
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

export const idempotencyKeys = pgTable(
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

export const pushSubscriptions = pgTable(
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

export const reminders = pgTable("reminders", {
  id: text("id").primaryKey(),
  userId: userId(),
  taskId: text("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" }),
  remindAt: text("remind_at").notNull(),
  sentAt: text("sent_at"),
  createdAt: text("created_at").notNull(),
});

/*
 * Bug reports and feature requests (see migrations-pg/0001_baseline.sql). The one
 * exception to the rule above: a single board shared by every allowlisted
 * user, so no user_id. AccountDb can't take these tables (its type needs
 * userId); ReportService reaches them through the shared Drizzle handle.
 */

export const reportProjects = pgTable("report_projects", {
  id: text("id").primaryKey(),
  /** Unique ignoring ASCII case (a unique index on lower(name) in the migration). */
  name: text("name").notNull(),
  color: text("color").notNull().default("#8E8E93"),
  isPublic: integer("is_public").notNull().default(0),
  /** Optional owning team; null means shared/unassigned across teams. */
  teamId: text("team_id").references(() => reportTeams.id, { onDelete: "set null" }),
  sortOrder: text("sort_order").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const reports = pgTable(
  "reports",
  {
    id: text("id").primaryKey(),
    number: integer("number").notNull().unique(),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    status: text("status").notNull().default("new"),
    priority: text("priority"),
    projectId: text("project_id").references(() => reportProjects.id, { onDelete: "set null" }),
    reporter: text("reporter"),
    source: text("source"),
    hiddenFromPublic: integer("hidden_from_public").notNull().default(0),
    needsInfo: integer("needs_info").notNull().default(0),
    target: text("target"),
    embedding: jsonb("embedding").$type<number[]>(),
    embeddingModel: text("embedding_model"),
    /** The readme page (a report_pages id, ON DELETE SET NULL); null: the body. */
    pinnedPageId: text("pinned_page_id"),
    sortOrder: text("sort_order").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    statusChangedAt: text("status_changed_at").notNull(),
  },
  (table) => ({
    typeStatusIdx: index("idx_reports_type_status").on(table.type, table.status, table.sortOrder),
    projectIdx: index("idx_reports_project").on(table.projectId),
  })
);

export const reportOwners = pgTable(
  "report_owners",
  {
    reportId: text("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.reportId, table.email] }),
    emailIdx: index("idx_report_owners_email").on(table.email),
  })
);

/** A report's projects, in order: the lowest position is its primary one (mirrored in reports.project_id). */
export const reportProjectLinks = pgTable(
  "report_project_links",
  {
    reportId: text("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => reportProjects.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.reportId, table.projectId] }),
    projectIdx: index("idx_report_project_links_project").on(table.projectId),
  })
);

/** Groups of people who handle work & reports. Only super admins change them. */
export const reportTeams = pgTable("report_teams", {
  id: text("id").primaryKey(),
  /** Unique ignoring ASCII case (a unique index on lower(name) in the migration). */
  name: text("name").notNull(),
  /** URL-safe unique slug (a unique index on lower(slug) in the migration). */
  slug: text("slug").notNull(),
  color: text("color").notNull().default("#8E8E93"),
  /** 'engineering' (bugs + features), 'general' (work items), or 'all'. */
  boardMode: text("board_mode").notNull().default("general"),
  /** 1 when non-hidden items in this team are visible cross-team and on /board. */
  isPublic: integer("is_public").notNull().default(0),
  sortOrder: text("sort_order").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const reportTeamMembers = pgTable(
  "report_team_members",
  {
    teamId: text("team_id")
      .notNull()
      .references(() => reportTeams.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull().default("member"),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.teamId, table.email] }),
    emailIdx: index("idx_report_team_members_email").on(table.email),
  })
);

export const reportTeamLinks = pgTable(
  "report_team_links",
  {
    reportId: text("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => reportTeams.id, { onDelete: "cascade" }),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.reportId, table.teamId] }),
    teamIdx: index("idx_report_team_links_team").on(table.teamId),
  })
);

/** Key/value: webhook_url, webhook_secret, last_report_number. */
export const reportSettings = pgTable("report_settings", {
  key: text("key").primaryKey(),
  value: text("value"),
});

/** Extra markdown tabs on a report. Private unless a signed-in person makes one public. */
export const reportPages = pgTable(
  "report_pages",
  {
    id: text("id").primaryKey(),
    reportId: text("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    isPublic: integer("is_public").notNull().default(0),
    sortOrder: text("sort_order").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    reportIdx: index("idx_report_pages_report").on(table.reportId, table.sortOrder),
  })
);

/**
 * Flat per-tab comments on a report (migrations-pg/0006_report_comments.sql).
 * pageId is null for the Overview tab, or a report_pages id for an extra tab.
 * authorEmail is set for signed-in Orbit users and null for open public comments.
 */
export const reportComments = pgTable(
  "report_comments",
  {
    id: text("id").primaryKey(),
    reportId: text("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    pageId: text("page_id").references(() => reportPages.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorName: text("author_name"),
    authorEmail: text("author_email"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    reportPageIdx: index("idx_report_comments_report_page").on(table.reportId, table.pageId, table.createdAt, table.id),
  })
);

/** Every status a report has been in, with when: the report's timeline (oldest first). */
export const reportStatusEvents = pgTable(
  "report_status_events",
  {
    id: text("id").primaryKey(),
    reportId: text("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    at: text("at").notNull(),
    /** Write order: the tiebreaker for events with the same `at`. */
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
  },
  (table) => ({
    reportAtIdx: index("idx_report_status_events_report").on(table.reportId, table.at, table.seq),
  })
);

/*
 * Passkeys (migrations-pg/0002_passkeys.sql). Keyed by the account's
 * lowercased email rather than user_id: a passkey is made for one email.
 * Reached through PasskeyService, never AccountDb.
 */

export const passkeys = pgTable(
  "passkeys",
  {
    id: text("id").primaryKey(),
    accountEmail: text("account_email").notNull(),
    /** base64url */
    credentialId: text("credential_id").notNull().unique(),
    /** COSE public key, base64url */
    publicKey: text("public_key").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull().default(0),
    /** Comma separated. */
    transports: text("transports").notNull().default(""),
    deviceType: text("device_type").notNull(),
    backedUp: integer("backed_up").notNull().default(0),
    name: text("name").notNull(),
    accountName: text("account_name"),
    accountPicture: text("account_picture"),
    createdAt: text("created_at").notNull(),
    lastUsedAt: text("last_used_at"),
  },
  (table) => ({
    accountIdx: index("idx_passkeys_account").on(table.accountEmail, table.createdAt),
  })
);

/** Outstanding WebAuthn challenges: single use, 5 minutes. */
export const webauthnChallenges = pgTable(
  "webauthn_challenges",
  {
    id: text("id").primaryKey(),
    flow: text("flow").notNull(),
    challenge: text("challenge").notNull(),
    accountEmail: text("account_email"),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    expiresIdx: index("idx_webauthn_challenges_expires").on(table.expiresAt),
  })
);

/** One-use, proof-bound sign-in codes for the native GPUI desktop client (migrations-pg/0004_desktop_login.sql). */
export const desktopLoginCodes = pgTable(
  "desktop_login_codes",
  {
    codeHash: text("code_hash").primaryKey(),
    challenge: text("challenge").notNull(),
    profile: text("profile").notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
  },
  (table) => ({
    expiresIdx: index("idx_desktop_login_expiry").on(table.expiresAt),
  })
);

/** Daily use of the in-app AI features (migrations-pg/0007_ai_usage.sql; see middleware/ai-limit.ts). */
export const aiUsage = pgTable(
  "ai_usage",
  {
    accountId: text("account_id").notNull(),
    feature: text("feature").notNull(),
    day: text("day").notNull(),
    count: integer("count").notNull().default(0),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.accountId, table.feature, table.day] }),
  })
);
