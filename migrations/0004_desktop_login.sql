-- Only a proof-bound, one-use sign-in code bridges Google and the desktop.
-- Desktop profiles aren't written until Google verifies an allowed address.
CREATE TABLE IF NOT EXISTS desktop_login_codes (
  code_hash TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  profile TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS desktop_login_expiry ON desktop_login_codes(expires_at);
