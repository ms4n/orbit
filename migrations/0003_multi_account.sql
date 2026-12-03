-- Orbit multi-account: every user-owned row belongs to exactly one account.
--
-- Account id: the owner (OWNER_EMAIL) is the fixed id 'owner'; any other
-- account is its lowercased email (see apps/worker/src/accounts.ts). Rows that
-- exist before this migration all belonged to the single owner, so they get
-- 'owner'.
--
-- Tables whose uniqueness must become per account (labels, idempotency_keys,
-- push_subscriptions) are rebuilt, because SQLite can't ALTER a constraint.
-- The rest gain the column in place. task_labels is rebuilt too: it must not
-- exist while labels is dropped, or the implicit DELETE in DROP TABLE would
-- cascade into it (D1 can't turn foreign keys off inside a migration).

PRAGMA defer_foreign_keys = true;

-- 1. Columns added in place. DEFAULT 'owner' backfills existing rows; the app
--    always writes user_id explicitly (the Drizzle schema has no default).
ALTER TABLE projects ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE sections ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE tasks ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE saved_views ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE api_tokens ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE activity_log ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE reminders ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';

-- 2. task_labels: keep the rows aside, drop the table (nothing references it).
CREATE TABLE _task_labels_backup AS SELECT task_id, label_id FROM task_labels;
DROP TABLE task_labels;

-- 3. labels: name unique per account instead of globally.
CREATE TABLE labels_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#5E6676',
  created_at TEXT NOT NULL,
  UNIQUE (user_id, name)
);
INSERT INTO labels_new (id, user_id, name, color, created_at)
  SELECT id, 'owner', name, color, created_at FROM labels;
DROP TABLE labels;
ALTER TABLE labels_new RENAME TO labels;

-- 4. task_labels back, now carrying the account.
CREATE TABLE task_labels (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (task_id, label_id)
);
INSERT INTO task_labels (task_id, label_id, user_id)
  SELECT b.task_id, b.label_id, 'owner' FROM _task_labels_backup b
  WHERE EXISTS (SELECT 1 FROM tasks t WHERE t.id = b.task_id)
    AND EXISTS (SELECT 1 FROM labels l WHERE l.id = b.label_id);
DROP TABLE _task_labels_backup;

-- 5. idempotency_keys: a key only replays for the account that stored it.
CREATE TABLE idempotency_keys_new (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
INSERT INTO idempotency_keys_new (user_id, key, method, path, status_code, response_json, created_at)
  SELECT 'owner', key, method, path, status_code, response_json, created_at FROM idempotency_keys;
DROP TABLE idempotency_keys;
ALTER TABLE idempotency_keys_new RENAME TO idempotency_keys;

-- 6. push_subscriptions: one browser can be subscribed for several accounts.
CREATE TABLE push_subscriptions_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, endpoint)
);
INSERT INTO push_subscriptions_new (id, user_id, endpoint, p256dh, auth, user_agent, created_at)
  SELECT id, 'owner', endpoint, p256dh, auth, user_agent, created_at FROM push_subscriptions;
DROP TABLE push_subscriptions;
ALTER TABLE push_subscriptions_new RENAME TO push_subscriptions;

-- 7. Indexes lead with the account. Old global ones are replaced.
DROP INDEX IF EXISTS idx_tasks_active_schedule;
DROP INDEX IF EXISTS idx_tasks_project;
DROP INDEX IF EXISTS idx_tasks_deadline;
DROP INDEX IF EXISTS idx_tasks_recurrence_key;
DROP INDEX IF EXISTS idx_sections_project;
DROP INDEX IF EXISTS idx_activity_created;

CREATE INDEX IF NOT EXISTS idx_tasks_user_schedule ON tasks (user_id, deleted_at, status, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_tasks_user_project ON tasks (user_id, deleted_at, project_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_user_deadline ON tasks (user_id, deleted_at, status, deadline);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_user_recurrence_key ON tasks (user_id, recurrence_instance_key);
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects (user_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_sections_user_project ON sections (user_id, project_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_task_labels_user_task ON task_labels (user_id, task_id);
CREATE INDEX IF NOT EXISTS idx_task_labels_label ON task_labels (label_id);
CREATE INDEX IF NOT EXISTS idx_saved_views_user ON saved_views (user_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens (user_id);
CREATE INDEX IF NOT EXISTS idx_activity_user_created ON activity_log (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_reminders_user ON reminders (user_id, sent_at, remind_at);
-- idx_reminders_due (sent_at, remind_at) stays: the cron scans every account's due reminders.
