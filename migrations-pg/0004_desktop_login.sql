-- Only a proof-bound, one-use sign-in code bridges Google and the native desktop app.
-- Desktop profiles aren't written until Google verifies an allowed address.
CREATE TABLE IF NOT EXISTS desktop_login_codes (
  code_hash TEXT COLLATE "C" PRIMARY KEY,
  challenge TEXT COLLATE "C" NOT NULL,
  profile TEXT COLLATE "C" NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_desktop_login_expiry ON desktop_login_codes(expires_at);
