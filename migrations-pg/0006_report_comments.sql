-- Flat per-tab comment thread on reports (Overview has page_id IS NULL;
-- extra markdown tabs use page_id = report_pages.id).
-- Comments can be posted by signed-in Orbit users (author_email set) or
-- friction-free on open public reports (author_name and author_email NULL).
CREATE TABLE report_comments (
  id text COLLATE "C" PRIMARY KEY,
  report_id text COLLATE "C" NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
  page_id text COLLATE "C" REFERENCES report_pages (id) ON DELETE CASCADE,
  body text COLLATE "C" NOT NULL,
  author_name text COLLATE "C",
  author_email text COLLATE "C",
  created_at text COLLATE "C" NOT NULL,
  updated_at text COLLATE "C" NOT NULL
);

CREATE INDEX idx_report_comments_report_page
  ON report_comments (report_id, page_id, created_at, id);
