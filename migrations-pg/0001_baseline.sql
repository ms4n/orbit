-- Orbit on Postgres: the whole schema as it stood after the D1 (SQLite)
-- migrations 0001-0006 (kept in /migrations for reference), plus
-- report_status_events.
--
-- Kept as on D1 so the services barely changed:
-- - timestamps are ISO-8601 UTC text, dates 'YYYY-MM-DD' text;
-- - flags are 0/1 integers;
-- - every text column is COLLATE "C": byte order, like SQLite's default
--   BINARY collation, so fractional sort_order keys and ISO strings sort
--   exactly as before, and ILIKE / lower() fold ASCII only, like SQLite.
-- Foreign keys are DEFERRABLE (still checked per statement by default) so a
-- bulk copy can load self-referencing rows (tasks.parent_task_id) in any order.
--
-- user_id DEFAULT 'owner' on the tables that gained the column in place
-- mirrors D1; the app always writes it explicitly.

-- Projects
CREATE TABLE projects (
  id text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL DEFAULT 'owner',
  name text COLLATE "C" NOT NULL,
  color text COLLATE "C" NOT NULL DEFAULT '#3B6EF8',
  icon text COLLATE "C",
  sort_order text COLLATE "C" NOT NULL,
  archived_at text COLLATE "C",
  created_at text COLLATE "C" NOT NULL,
  updated_at text COLLATE "C" NOT NULL
);
CREATE INDEX idx_projects_user ON projects (user_id, sort_order);

-- Sections
CREATE TABLE sections (
  id text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL DEFAULT 'owner',
  project_id text COLLATE "C" NOT NULL REFERENCES projects (id) ON DELETE CASCADE DEFERRABLE,
  name text COLLATE "C" NOT NULL,
  sort_order text COLLATE "C" NOT NULL,
  created_at text COLLATE "C" NOT NULL
);
CREATE INDEX idx_sections_user_project ON sections (user_id, project_id, sort_order);
CREATE INDEX idx_sections_project ON sections (project_id);

-- Categories: one per task, for sorting and filtering
CREATE TABLE categories (
  id text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL,
  name text COLLATE "C" NOT NULL,
  color text COLLATE "C" NOT NULL DEFAULT '#8E8E93',
  sort_order text COLLATE "C" NOT NULL,
  created_at text COLLATE "C" NOT NULL,
  updated_at text COLLATE "C" NOT NULL,
  UNIQUE (user_id, name)
);

-- Tasks
CREATE TABLE tasks (
  id text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL DEFAULT 'owner',
  title text COLLATE "C" NOT NULL,
  description text COLLATE "C",
  status text COLLATE "C" NOT NULL DEFAULT 'open',        -- 'open' | 'waiting' | 'completed' | 'cancelled'
  priority integer NOT NULL DEFAULT 3,                    -- 1 (Urgent) to 4 (Low)
  project_id text COLLATE "C" REFERENCES projects (id) ON DELETE SET NULL DEFERRABLE,
  category_id text COLLATE "C" REFERENCES categories (id) ON DELETE SET NULL DEFERRABLE,
  section_id text COLLATE "C",
  parent_task_id text COLLATE "C" REFERENCES tasks (id) ON DELETE CASCADE DEFERRABLE,
  scheduled_date text COLLATE "C",                        -- local 'YYYY-MM-DD'
  scheduled_time text COLLATE "C",                        -- 'HH:MM'
  deadline text COLLATE "C",                              -- 'YYYY-MM-DD'
  estimated_minutes integer,
  external_url text COLLATE "C",
  recurrence_rule text COLLATE "C",                       -- JSON
  recurrence_instance_key text COLLATE "C",
  sort_order text COLLATE "C" NOT NULL,                   -- fractional index
  source text COLLATE "C" NOT NULL DEFAULT 'manual',      -- 'manual' | 'mcp' | 'api'
  version integer NOT NULL DEFAULT 1,                     -- optimistic concurrency
  created_at text COLLATE "C" NOT NULL,
  updated_at text COLLATE "C" NOT NULL,
  completed_at text COLLATE "C",
  deleted_at text COLLATE "C"                             -- soft delete
);
CREATE INDEX idx_tasks_user_schedule ON tasks (user_id, deleted_at, status, scheduled_date);
CREATE INDEX idx_tasks_user_project ON tasks (user_id, deleted_at, project_id, status);
CREATE INDEX idx_tasks_user_deadline ON tasks (user_id, deleted_at, status, deadline);
CREATE UNIQUE INDEX idx_tasks_user_recurrence_key ON tasks (user_id, recurrence_instance_key);
CREATE INDEX idx_tasks_user_category ON tasks (user_id, category_id);
-- Single-column indexes behind each foreign key, so ON DELETE CASCADE / SET NULL
-- finds the referencing rows without scanning the table.
CREATE INDEX idx_tasks_parent ON tasks (parent_task_id);
CREATE INDEX idx_tasks_category ON tasks (category_id);
CREATE INDEX idx_tasks_project ON tasks (project_id);

-- Labels (name unique per account)
CREATE TABLE labels (
  id text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL,
  name text COLLATE "C" NOT NULL,
  color text COLLATE "C" NOT NULL DEFAULT '#5E6676',
  created_at text COLLATE "C" NOT NULL,
  UNIQUE (user_id, name)
);

CREATE TABLE task_labels (
  task_id text COLLATE "C" NOT NULL REFERENCES tasks (id) ON DELETE CASCADE DEFERRABLE,
  label_id text COLLATE "C" NOT NULL REFERENCES labels (id) ON DELETE CASCADE DEFERRABLE,
  user_id text COLLATE "C" NOT NULL,
  PRIMARY KEY (task_id, label_id)
);
CREATE INDEX idx_task_labels_user_task ON task_labels (user_id, task_id);
CREATE INDEX idx_task_labels_label ON task_labels (label_id);

-- Saved smart views
CREATE TABLE saved_views (
  id text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL DEFAULT 'owner',
  name text COLLATE "C" NOT NULL,
  icon text COLLATE "C",
  color text COLLATE "C" NOT NULL DEFAULT '#3B6EF8',
  filter_ast text COLLATE "C" NOT NULL,                   -- JSON FilterGroup
  pinned integer NOT NULL DEFAULT 1,
  sort_order text COLLATE "C" NOT NULL,
  created_at text COLLATE "C" NOT NULL,
  updated_at text COLLATE "C" NOT NULL
);
CREATE INDEX idx_saved_views_user ON saved_views (user_id, sort_order);

-- Hashed bearer API tokens (MCP, reports API)
CREATE TABLE api_tokens (
  id text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL DEFAULT 'owner',
  name text COLLATE "C" NOT NULL,
  token_hash text COLLATE "C" NOT NULL UNIQUE,            -- SHA-256 hex
  token_prefix text COLLATE "C" NOT NULL,
  scopes text COLLATE "C" NOT NULL DEFAULT 'tasks:read tasks:write projects:read projects:write',
  last_used_at text COLLATE "C",
  revoked_at text COLLATE "C",
  created_at text COLLATE "C" NOT NULL
);
CREATE INDEX idx_api_tokens_user ON api_tokens (user_id);

-- Activity log
CREATE TABLE activity_log (
  id text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL DEFAULT 'owner',
  entity_type text COLLATE "C" NOT NULL,
  entity_id text COLLATE "C" NOT NULL,
  action text COLLATE "C" NOT NULL,
  source text COLLATE "C" NOT NULL DEFAULT 'manual',
  summary text COLLATE "C" NOT NULL,
  diff_json text COLLATE "C",
  created_at text COLLATE "C" NOT NULL
);
CREATE INDEX idx_activity_user_created ON activity_log (user_id, created_at);

-- Idempotency keys for the offline queue (per account)
CREATE TABLE idempotency_keys (
  user_id text COLLATE "C" NOT NULL,
  key text COLLATE "C" NOT NULL,
  method text COLLATE "C" NOT NULL,
  path text COLLATE "C" NOT NULL,
  status_code integer NOT NULL,
  response_json text COLLATE "C" NOT NULL,
  created_at text COLLATE "C" NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- Web push subscriptions and reminders
CREATE TABLE push_subscriptions (
  id text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL,
  endpoint text COLLATE "C" NOT NULL,
  p256dh text COLLATE "C" NOT NULL,
  auth text COLLATE "C" NOT NULL,
  user_agent text COLLATE "C",
  created_at text COLLATE "C" NOT NULL,
  UNIQUE (user_id, endpoint)
);

CREATE TABLE reminders (
  id text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL DEFAULT 'owner',
  task_id text COLLATE "C" NOT NULL REFERENCES tasks (id) ON DELETE CASCADE DEFERRABLE,
  remind_at text COLLATE "C" NOT NULL,                    -- UTC ISO-8601
  sent_at text COLLATE "C",
  created_at text COLLATE "C" NOT NULL
);
CREATE INDEX idx_reminders_due ON reminders (sent_at, remind_at);
CREATE INDEX idx_reminders_user ON reminders (user_id, sent_at, remind_at);
CREATE INDEX idx_reminders_task ON reminders (task_id);

-- Bug reports and feature requests: ONE board shared by every allowlisted
-- user, so no user_id.

CREATE TABLE report_projects (
  id text COLLATE "C" PRIMARY KEY,
  name text COLLATE "C" NOT NULL,
  color text COLLATE "C" NOT NULL DEFAULT '#8E8E93',
  is_public integer NOT NULL DEFAULT 0,
  sort_order text COLLATE "C" NOT NULL,
  created_at text COLLATE "C" NOT NULL,
  updated_at text COLLATE "C" NOT NULL
);
-- "Orbit" and "orbit" are the same project (was COLLATE NOCASE UNIQUE on D1).
CREATE UNIQUE INDEX idx_report_projects_name ON report_projects (lower(name));

CREATE TABLE reports (
  id text COLLATE "C" PRIMARY KEY,
  -- Shown as #12. Allocated from report_settings.last_report_number, so a
  -- deleted report's number is never handed out again.
  number integer NOT NULL UNIQUE,
  type text COLLATE "C" NOT NULL,
  title text COLLATE "C" NOT NULL,
  body text COLLATE "C" NOT NULL DEFAULT '',
  status text COLLATE "C" NOT NULL DEFAULT 'new',
  priority text COLLATE "C",
  project_id text COLLATE "C" REFERENCES report_projects (id) ON DELETE SET NULL DEFERRABLE,
  reporter text COLLATE "C",
  source text COLLATE "C",
  hidden_from_public integer NOT NULL DEFAULT 0,
  -- The page shown first, as the report's readme; null: the body (Overview).
  -- Its foreign key is added after report_pages, below.
  pinned_page_id text COLLATE "C",
  sort_order text COLLATE "C" NOT NULL,
  created_by text COLLATE "C" NOT NULL,
  created_at text COLLATE "C" NOT NULL,
  updated_at text COLLATE "C" NOT NULL,
  status_changed_at text COLLATE "C" NOT NULL
);
CREATE INDEX idx_reports_type_status ON reports (type, status, sort_order);
CREATE INDEX idx_reports_project ON reports (project_id);

CREATE TABLE report_owners (
  report_id text COLLATE "C" NOT NULL REFERENCES reports (id) ON DELETE CASCADE DEFERRABLE,
  email text COLLATE "C" NOT NULL,
  PRIMARY KEY (report_id, email)
);
CREATE INDEX idx_report_owners_email ON report_owners (email);

-- Key/value: webhook_url, webhook_secret, last_report_number.
CREATE TABLE report_settings (
  key text COLLATE "C" PRIMARY KEY,
  value text COLLATE "C"
);
INSERT INTO report_settings (key, value) VALUES ('last_report_number', '0');

-- Extra markdown tabs on a report. Private unless a signed-in person makes
-- one public (it then shows on the public board with its report).
CREATE TABLE report_pages (
  id text COLLATE "C" PRIMARY KEY,
  report_id text COLLATE "C" NOT NULL REFERENCES reports (id) ON DELETE CASCADE DEFERRABLE,
  title text COLLATE "C" NOT NULL,
  body text COLLATE "C" NOT NULL DEFAULT '',
  is_public integer NOT NULL DEFAULT 0,
  sort_order text COLLATE "C" NOT NULL,
  created_by text COLLATE "C" NOT NULL,
  created_at text COLLATE "C" NOT NULL,
  updated_at text COLLATE "C" NOT NULL
);
CREATE INDEX idx_report_pages_report ON report_pages (report_id, sort_order);

-- Deleting the pinned page puts the Overview back as the readme.
ALTER TABLE reports ADD CONSTRAINT reports_pinned_page_id_fkey
  FOREIGN KEY (pinned_page_id) REFERENCES report_pages (id) ON DELETE SET NULL DEFERRABLE;
CREATE INDEX idx_reports_pinned_page ON reports (pinned_page_id);

-- A report's timeline: one row each time it enters a status (new on create,
-- then every change, moves back included). seq orders events that share a
-- timestamp in the order they were written.
CREATE TABLE report_status_events (
  id text COLLATE "C" PRIMARY KEY,
  report_id text COLLATE "C" NOT NULL REFERENCES reports (id) ON DELETE CASCADE DEFERRABLE,
  status text COLLATE "C" NOT NULL,
  at text COLLATE "C" NOT NULL,                           -- UTC ISO-8601
  seq bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX idx_report_status_events_report ON report_status_events (report_id, at, seq);
