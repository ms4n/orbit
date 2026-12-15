-- Extra Markdown tabs on a task, after its notes (tasks.description, shown
-- as "Notes"). Same conventions as 0001: ISO-8601 UTC text timestamps,
-- COLLATE "C" text, user_id on every row (AccountDb scopes each query).
-- Numbered 0005: 0004 is taken on another branch.
CREATE TABLE task_pages (
  id text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL,
  task_id text COLLATE "C" NOT NULL REFERENCES tasks (id) ON DELETE CASCADE DEFERRABLE,
  title text COLLATE "C" NOT NULL,
  body text COLLATE "C" NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  created_at text COLLATE "C" NOT NULL,
  updated_at text COLLATE "C" NOT NULL
);
CREATE INDEX idx_task_pages_user_task ON task_pages (user_id, task_id, sort_order);
-- Tab titles are unique per task, ignoring case.
CREATE UNIQUE INDEX idx_task_pages_task_title ON task_pages (task_id, lower(title));
