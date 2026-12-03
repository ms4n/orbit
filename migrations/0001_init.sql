-- Orbit Phase 1 Database Schema (Cloudflare D1 / SQLite)
-- Includes forward-compatible nullable/defaulted columns for Phase 2 & 3.

-- 1. Projects
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#3B6EF8',
  icon TEXT,
  sort_order TEXT NOT NULL,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 2. Tasks (Phase 1 active fields + Phase 2/3 ready columns)
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'open',        -- 'open' | 'waiting' | 'completed' | 'cancelled'
  priority INTEGER NOT NULL DEFAULT 3,        -- 1 (Urgent) to 4 (Low)
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  section_id TEXT,                            -- Activated in Phase 2
  parent_task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE, -- Activated in Phase 2
  scheduled_date TEXT,                        -- Local ISO date 'YYYY-MM-DD' (timezone-safe)
  scheduled_time TEXT,                        -- Optional 'HH:MM'
  deadline TEXT,                              -- Hard deadline 'YYYY-MM-DD'
  estimated_minutes INTEGER,
  external_url TEXT,                          -- Linear issue URL or reference link
  recurrence_rule TEXT,                       -- JSON string, activated in Phase 2
  sort_order TEXT NOT NULL,                   -- Lexicographical fractional index
  source TEXT NOT NULL DEFAULT 'manual',      -- 'manual' | 'mcp' | 'api'
  version INTEGER NOT NULL DEFAULT 1,         -- Optimistic concurrency
  created_at TEXT NOT NULL,                   -- UTC ISO-8601
  updated_at TEXT NOT NULL,                   -- UTC ISO-8601
  completed_at TEXT,
  deleted_at TEXT                             -- Soft delete
);

CREATE INDEX IF NOT EXISTS idx_tasks_active_schedule ON tasks (deleted_at, status, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks (deleted_at, project_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_deadline ON tasks (deleted_at, status, deadline);

-- 3. Labels
CREATE TABLE IF NOT EXISTS labels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT '#5E6676',
  created_at TEXT NOT NULL
);

-- 4. Task-Label Join
CREATE TABLE IF NOT EXISTS task_labels (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, label_id)
);
