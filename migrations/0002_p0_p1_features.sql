-- Orbit Phase 2, 3 & 4 Migration (P0 & P1 Features)
-- Additive-only migration: zero destructive table rebuilds.

-- 1. Project Sections (Phase 2)
CREATE TABLE IF NOT EXISTS sections (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sections_project ON sections (project_id, sort_order);

-- 2. Recurrence idempotency key on tasks (Phase 2)
ALTER TABLE tasks ADD COLUMN recurrence_instance_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_recurrence_key ON tasks (recurrence_instance_key);

-- 3. Saved Smart Views with versioned JSON Filter AST (Phase 3)
CREATE TABLE IF NOT EXISTS saved_views (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT,
  color TEXT NOT NULL DEFAULT '#3B6EF8',
  filter_ast TEXT NOT NULL,                  -- JSON FilterGroup (version: 1)
  pinned INTEGER NOT NULL DEFAULT 1,         -- 1 = pinned in sidebar
  sort_order TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 4. Revocable Hashed Bearer API Tokens for MCP (Phase 3)
CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,           -- SHA-256 hex digest
  token_prefix TEXT NOT NULL,                -- Display prefix e.g. 'orb_a1b2'
  scopes TEXT NOT NULL DEFAULT 'tasks:read tasks:write projects:read projects:write',
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

-- 5. Activity Log for AI / MCP / Manual Audit Trail (Phase 3)
CREATE TABLE IF NOT EXISTS activity_log (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,                 -- 'task' | 'project' | 'label' | 'view'
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,                      -- 'create' | 'update' | 'complete' | 'reopen' | 'delete' | 'restore'
  source TEXT NOT NULL DEFAULT 'manual',     -- 'manual' | 'mcp' | 'api'
  summary TEXT NOT NULL,
  diff_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log (created_at);

-- 6. Idempotency Keys for Offline Queue (Phase 4)
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 7. Web Push Subscriptions & Reminders (Phase 4)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  remind_at TEXT NOT NULL,                   -- UTC ISO-8601 timestamp
  sent_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders (sent_at, remind_at);
