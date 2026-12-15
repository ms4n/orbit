-- Categories: one per task, for sorting and filtering (AI suggests and assigns
-- them; the user can rename, add and delete). Deleting a category leaves its
-- tasks uncategorized.

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#8E8E93',
  sort_order TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, name)
);

ALTER TABLE tasks ADD COLUMN category_id TEXT REFERENCES categories(id) ON DELETE SET NULL;

CREATE INDEX idx_tasks_user_category ON tasks (user_id, category_id);
