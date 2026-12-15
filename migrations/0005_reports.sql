-- Bug reports and feature requests: ONE board shared by every allowlisted
-- user, so unlike every other table these carry no user_id. Reports in a
-- public project also show (masked) on the public notice board.

CREATE TABLE report_projects (
  id TEXT PRIMARY KEY,
  -- NOCASE: "Orbit" and "orbit" are the same project (AIs pick it by name).
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  color TEXT NOT NULL DEFAULT '#8E8E93',
  is_public INTEGER NOT NULL DEFAULT 0,
  sort_order TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  -- Shown as #12. Allocated from report_settings.last_report_number, so a
  -- deleted report's number is never handed out again.
  number INTEGER NOT NULL UNIQUE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  priority TEXT,
  project_id TEXT REFERENCES report_projects(id) ON DELETE SET NULL,
  reporter TEXT,
  source TEXT,
  hidden_from_public INTEGER NOT NULL DEFAULT 0,
  sort_order TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status_changed_at TEXT NOT NULL
);

CREATE INDEX idx_reports_type_status ON reports (type, status, sort_order);
CREATE INDEX idx_reports_project ON reports (project_id);

CREATE TABLE report_owners (
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  PRIMARY KEY (report_id, email)
);

CREATE INDEX idx_report_owners_email ON report_owners (email);

-- Key/value: webhook_url, webhook_secret, last_report_number.
CREATE TABLE report_settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

INSERT INTO report_settings (key, value) VALUES ('last_report_number', '0');
