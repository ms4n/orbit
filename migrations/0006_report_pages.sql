-- Extra markdown tabs on a report, after its main body: fix notes, proof,
-- test results. Never shown on the public board.

CREATE TABLE report_pages (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  sort_order TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_report_pages_report ON report_pages (report_id, sort_order);
