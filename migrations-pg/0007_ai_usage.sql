-- Daily use of the in-app AI features, per account (or "token:<id>" for an
-- API token, "*members" for all members together), per UTC day. Counted by
-- src/middleware/ai-limit.ts. Numbered 0007: 0006 is taken on another branch.
CREATE TABLE ai_usage (
  account_id text COLLATE "C" NOT NULL,
  feature text COLLATE "C" NOT NULL,
  day text COLLATE "C" NOT NULL,
  count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, feature, day)
);
