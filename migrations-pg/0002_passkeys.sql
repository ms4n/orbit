-- Passkeys (WebAuthn): sign in with Face ID, Touch ID or a device PIN.
-- Same conventions as 0001: ISO-8601 UTC text timestamps, 0/1 flags,
-- COLLATE "C" text.

-- One row per passkey. A passkey belongs to exactly one allowlisted account,
-- by its lowercased email (not user_id: the owner's id is fixed while
-- OWNER_EMAIL can change, and the passkey was made for an email).
CREATE TABLE passkeys (
  id text COLLATE "C" PRIMARY KEY,
  account_email text COLLATE "C" NOT NULL,
  credential_id text COLLATE "C" NOT NULL UNIQUE,         -- base64url
  public_key text COLLATE "C" NOT NULL,                   -- COSE key, base64url
  counter bigint NOT NULL DEFAULT 0,                      -- WebAuthn signature counter (uint32)
  transports text COLLATE "C" NOT NULL DEFAULT '',        -- comma separated, e.g. "internal,hybrid"
  device_type text COLLATE "C" NOT NULL,                  -- singleDevice | multiDevice
  backed_up integer NOT NULL DEFAULT 0,
  name text COLLATE "C" NOT NULL,
  -- The Google profile at the time the passkey was made, so a passkey
  -- sign-in shows the same name and picture.
  account_name text COLLATE "C",
  account_picture text COLLATE "C",
  created_at text COLLATE "C" NOT NULL,
  last_used_at text COLLATE "C"
);
CREATE INDEX idx_passkeys_account ON passkeys (account_email, created_at);

-- Outstanding WebAuthn challenges: single use (deleted when checked),
-- 5 minutes, bound to the flow and, for register, to the account. The
-- browser holds only the row id, in an HttpOnly SameSite=Strict cookie.
CREATE TABLE webauthn_challenges (
  id text COLLATE "C" PRIMARY KEY,
  flow text COLLATE "C" NOT NULL CHECK (flow IN ('login', 'register')),
  challenge text COLLATE "C" NOT NULL,
  account_email text COLLATE "C",
  expires_at text COLLATE "C" NOT NULL,
  created_at text COLLATE "C" NOT NULL
);
CREATE INDEX idx_webauthn_challenges_expires ON webauthn_challenges (expires_at);
