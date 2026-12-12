# Connecting Orbit Desktop

The desktop client uses the Orbit Worker directly. The default server is the HTTPS origin in this checkout's [Wrangler configuration](../../wrangler.jsonc). Set `ORBIT_URL` to use another HTTPS origin or a local HTTP server. Each origin gets a separate local session, cache and pending change log.

## Local development

Use Node 24 and pnpm 9. Run these commands from the repository root. The [local Worker script](local-worker.sh) applies migrations to an isolated development database, enables a local attachment bucket and starts the Worker on loopback. It keeps a random local session secret under the ignored `.wrangler` directory.

```sh
pnpm install --frozen-lockfile
./apps/desktop-gpui/local-worker.sh
```

In another terminal, from the same root, run the desktop client.

```sh
ORBIT_URL=http://localhost:8787 cargo run --manifest-path apps/desktop-gpui/Cargo.toml
```

The Worker signs in a local owner and a second test account automatically. While bypass is enabled, a new bootstrap signs in again after sign-out. For real Google sign-in, disable bypass and configure the Worker as described below. Keep production credentials off the client.

## Hosted Worker

- Apply all D1 migrations through [0004_desktop_login.sql](../../migrations/0004_desktop_login.sql) on the target database before releasing the matching Worker. The migration adds a short-lived desktop login code table and an expiry index. The web session format is unchanged.
- Configure the existing `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `OWNER_EMAIL` and optional `ALLOWED_EMAILS` on the Worker. Set `APP_URL` to its public HTTPS origin and register `<APP_URL>/auth/callback` with Google. The native app uses the same Google callback as the website.
- The optional R2 binding `FILES` enables notes attachments. It is commented out in the default configuration. The assistant also requires a configured provider and server-side API key. Live voice transcription uses the Worker's OpenAI relay.

## Sign-in and local storage

Sign in or add an account from Orbit Desktop. The app opens the system browser and listens on a randomly assigned IPv4 loopback port for up to five minutes. After Google verifies the account, the Worker redirects to the local listener with a one-time code and state. Redemption requires the matching SHA-256 verifier within 90 seconds. A single conditional SQL delete consumes the code. The browser's existing Orbit accounts stay independent of the app.

The app stores its signed session cookie and snapshots in user-local application data under `native/<server digest>/`. On Unix this directory is mode 0700 and files are mode 0600. These files are local JSON, without an additional encryption layer. Signing out removes the corresponding cached workspace. Unsent task changes and editor drafts stay scoped to their original account for recovery after sign-in. The assistant retains up to ten unsent clips per account and removes clips older than seven days when checking the queue. Successful delivery or Discard removes the local recording.

Each task mutation is saved before transmission with its own idempotency key. A refresh replays pending changes in order for the active account. A conflicting write pauses replay until the user chooses to use the server's version or overwrite with the local edit. Other API operations such as project creation require a live connection.

## Verification

```sh
pnpm --filter @orbit/worker typecheck
pnpm --filter @orbit/shared exec vitest run --root ../../apps/worker tests/
cargo test --manifest-path apps/desktop-gpui/Cargo.toml data::
```

The Worker tests use in-memory SQLite and a simulated Google exchange. The native client tests use temporary user data and a loopback HTTP server. No Google credentials are needed.
