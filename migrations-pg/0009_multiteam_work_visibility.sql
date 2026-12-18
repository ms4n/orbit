-- Orbit 2.0 multi-team workspaces, universal work items, and cross-team visibility.
--
-- Teams gain:
--   - slug: stable URL-friendly identifier for persistent team views & /board?team=<slug>
--   - board_mode: 'engineering' (bugs + features), 'general' (work items), or 'all'
--   - is_public: when 1, non-hidden team items are visible cross-team and on /board
--
-- Projects gain an optional team_id linking a project to a owning team (nullable for
-- shared / cross-team projects).

ALTER TABLE report_teams ADD COLUMN slug text COLLATE "C";

WITH base AS (
  SELECT
    id,
    COALESCE(
      NULLIF(
        regexp_replace(
          regexp_replace(lower(trim(name)), '[^a-z0-9]+', '-', 'g'),
          '^-+|-+$',
          '',
          'g'
        ),
        ''
      ),
      'team'
    ) AS raw_slug,
    sort_order,
    created_at
  FROM report_teams
),
numbered AS (
  SELECT
    id,
    CASE
      WHEN row_number() OVER (PARTITION BY raw_slug ORDER BY sort_order, created_at, id) = 1
        THEN left(raw_slug, 64)
      ELSE left(raw_slug, 56) || '-' || row_number() OVER (PARTITION BY raw_slug ORDER BY sort_order, created_at, id)
    END AS final_slug
  FROM base
)
UPDATE report_teams t
SET slug = n.final_slug
FROM numbered n
WHERE t.id = n.id;

ALTER TABLE report_teams ALTER COLUMN slug SET NOT NULL;
CREATE UNIQUE INDEX idx_report_teams_slug ON report_teams (lower(slug));

ALTER TABLE report_teams
  ADD COLUMN board_mode text COLLATE "C" NOT NULL DEFAULT 'general'
  CHECK (board_mode IN ('engineering', 'general', 'all'));

ALTER TABLE report_teams
  ADD COLUMN is_public integer NOT NULL DEFAULT 0;

ALTER TABLE report_projects
  ADD COLUMN team_id text COLLATE "C" REFERENCES report_teams (id) ON DELETE SET NULL DEFERRABLE;

CREATE INDEX idx_report_projects_team ON report_projects (team_id);
