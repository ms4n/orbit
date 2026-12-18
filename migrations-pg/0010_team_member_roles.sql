-- Team lead / team admin roles per team membership.
-- One member can belong to one or more teams; each membership has role 'member' or 'lead'.
-- Team leads can manage their own team (edit team, add/remove members, assign leads).
-- Super admins manage all teams, create/delete teams, and toggle public/private visibility.

ALTER TABLE report_team_members
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'report_team_members_role_check'
  ) THEN
    ALTER TABLE report_team_members
      ADD CONSTRAINT report_team_members_role_check CHECK (role IN ('member', 'lead'));
  END IF;
END $$;
