-- Teams and multiple projects per report.
--
-- A report is about one or more projects (report_project_links, in order: the
-- lowest position is its primary project) and is handled by zero or more teams
-- (report_team_links). Projects and teams are independent of each other.
-- reports.project_id stays, always the primary project, for older clients.
-- Numbered 0008: 0006 is taken on another branch.

CREATE TABLE report_project_links (
  report_id text COLLATE "C" NOT NULL REFERENCES reports (id) ON DELETE CASCADE DEFERRABLE,
  project_id text COLLATE "C" NOT NULL REFERENCES report_projects (id) ON DELETE CASCADE DEFERRABLE,
  position integer NOT NULL DEFAULT 0,
  PRIMARY KEY (report_id, project_id)
);
CREATE INDEX idx_report_project_links_project ON report_project_links (project_id);

-- Every report keeps the project it had, as its primary one.
INSERT INTO report_project_links (report_id, project_id, position)
SELECT id, project_id, 0 FROM reports WHERE project_id IS NOT NULL;

-- Only the owner account changes teams and their members (the route checks).
CREATE TABLE report_teams (
  id text COLLATE "C" PRIMARY KEY,
  name text COLLATE "C" NOT NULL,
  color text COLLATE "C" NOT NULL DEFAULT '#8E8E93',
  sort_order text COLLATE "C" NOT NULL,
  created_at text COLLATE "C" NOT NULL,
  updated_at text COLLATE "C" NOT NULL
);
-- "Design" and "design" are the same team, as with projects.
CREATE UNIQUE INDEX idx_report_teams_name ON report_teams (lower(name));

CREATE TABLE report_team_members (
  team_id text COLLATE "C" NOT NULL REFERENCES report_teams (id) ON DELETE CASCADE DEFERRABLE,
  email text COLLATE "C" NOT NULL,
  PRIMARY KEY (team_id, email)
);
CREATE INDEX idx_report_team_members_email ON report_team_members (email);

CREATE TABLE report_team_links (
  report_id text COLLATE "C" NOT NULL REFERENCES reports (id) ON DELETE CASCADE DEFERRABLE,
  team_id text COLLATE "C" NOT NULL REFERENCES report_teams (id) ON DELETE CASCADE DEFERRABLE,
  PRIMARY KEY (report_id, team_id)
);
CREATE INDEX idx_report_team_links_team ON report_team_links (team_id);
