# Orbit

Airy, pre-Liquid Glass macOS-inspired Personal Task OS built on React 19 + Vite (PWA), Tailwind CSS v4, Radix UI, a Hono server on Node with Postgres (Drizzle ORM) and S3 for files, a Tauri v2 macOS desktop wrapper, and a native Rust GPUI desktop client (`apps/desktop-gpui`). It ran on Cloudflare Workers (D1, R2) until the Postgres port; see "Moving off Cloudflare" below.

## Repository Layout

```text
orbit/
├── apps/
│   ├── web/          # React 19 + Vite PWA + Orbit Design System (components/ui)
│   ├── worker/       # Hono API on Node: Postgres (Drizzle), OAuth, /mcp, reminder cron, S3 files
│   ├── desktop/      # Tauri v2 macOS wrapper (native vibrancy + Option+Space)
│   └── desktop-gpui/ # Native Rust GPUI desktop client (separate from Tauri)
├── packages/
│   └── shared/       # Zod schemas, Quick Capture parser, Recurrence, Filter AST, Linear URL parser
├── migrations-pg/    # Postgres migrations (pnpm db:migrate)
├── migrations/       # The old D1 (SQLite) migrations, kept for reference only
├── scripts/          # d1-to-pg.ts (one-time data copy), dev-postgres.sh
├── legacy/cloudflare # wrangler config kept only to export the old D1 database
├── Dockerfile
└── docker-compose.example.yml
```

## Web development

1. Install dependencies: `pnpm install`
2. Start a local Postgres: `pnpm dev:db` (Homebrew `postgresql@16`; it prints the `DATABASE_URL`). Docker works too: `docker run -d -p 5433:5432 -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=orbit postgres:16`.
3. Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `APP_URL=http://localhost:8787`, `OWNER_EMAIL`, `SESSION_SECRET` and your Google OAuth credentials (or `DEV_BYPASS_AUTH=true` for offline UI testing). An existing `.dev.vars` is still read; `.env` wins.
4. Create the schema: `pnpm db:migrate`
5. Run tests and the dev servers: `pnpm test`, then `pnpm dev` (API on :8787, Vite on :5173 proxying `/api`, `/auth`, `/mcp` and `/.well-known` to it).

Other scripts: `pnpm typecheck`, `pnpm build` (shared, web, then the server bundle in `apps/worker/dist`), `pnpm start` (the built server, which also serves `apps/web/dist`).

## Native Desktop App (GPUI)

- Lives in `apps/desktop-gpui/` (separate from the Tauri wrapper in `apps/desktop/`).
- Defaults to `https://orbit.liwip.com` (override with `ORBIT_API_URL`).
- On macOS, see [`apps/desktop-gpui/MACOS.md`](apps/desktop-gpui/MACOS.md); on Linux, see [`apps/desktop-gpui/README.md`](apps/desktop-gpui/README.md).
- Hosted sign-in uses `/auth/desktop` and Postgres migration `migrations-pg/0004_desktop_login.sql` (see [`apps/desktop-gpui/AUTH.md`](apps/desktop-gpui/AUTH.md)).

## Connecting Claude Code / Cursor via MCP (`/mcp`)

1. Open Orbit → **Settings** → **MCP & Tokens** and generate a revocable Bearer API token (`orb_...`).
2. Point your MCP client at `https://<your-orbit-domain>/mcp` (Streamable HTTP) with header `Authorization: Bearer <token>`.
3. All 12 core tools (`create_task`, `list_tasks`, `get_daily_agenda`, `update_task`, `complete_task`, `reschedule_task`, `search_tasks`, `delete_task`, `list_projects`, `create_project`, `list_labels`, `run_view`) execute through the same `TaskService` / `ProjectService` and log to `activity_log` with `source: "mcp"`.
4. Task tabs: `get_task` returns one task with its tabs in full; `add_task_page` and `update_task_page` add and change a tab.

## Task tabs (extra Markdown pages after a task's notes)

A task's `description` is its first tab, shown as "Notes". Up to 20 more tabs per task, each `{ id, title, body, sortOrder, createdAt, updatedAt }`; titles are 1 to 60 characters and unique per task, ignoring ASCII case.

- Every task in a list (bootstrap, `GET /api/v1/tasks`, search, views, create and update responses, MCP lists) carries `pages` as summaries: `{ id, title, sortOrder, createdAt, updatedAt }`, no `body`.
- `GET /api/v1/tasks/:id` answers `{ "task": TaskDetail }`: the task with `pages` in full, bodies included (MCP `get_task` too).
- `POST /api/v1/tasks/:id/pages` `{ title, body? }` answers 201 `{ "page" }`; `PATCH /api/v1/tasks/:id/pages/:pageId` `{ title?, body?, sortOrder? }` answers 200 `{ "page" }`; `DELETE` answers 204. Unknown task or tab: 404. Duplicate title or a 21st tab: 400.
- A tab change touches the task's `updatedAt` but not its `version`, so it never makes a later task edit a version conflict.

## Reports API (bug reports and feature requests)

Other services and AI agents can file and maintain reports with a reports-only service key (**Settings > Reports > API key**):

- Guide: [`docs/reports-api.md`](docs/reports-api.md), served at `/docs/reports-api.md`
- Writing rules for services and agents: [`docs/reports-writing-guide.md`](docs/reports-writing-guide.md), served at `/docs/reports-writing-guide.md`
- OpenAPI 3.1 spec: [`docs/reports-openapi.json`](docs/reports-openapi.json), served at `/api/v1/reports/openapi.json`; `/llms.txt` lists all three

## macOS Desktop App (Tauri v2)

```bash
pnpm --filter @orbit/desktop dev
```

## Running in production (Docker)

One container serves the API and the web app on one port:

```bash
docker build -t orbit .
docker run --rm --env-file /etc/orbit/orbit.env orbit node apps/worker/dist/migrate.js
docker run -d --env-file /etc/orbit/orbit.env -p 127.0.0.1:18094:8787 orbit
```

See `docker-compose.example.yml` and `.env.example` for every setting. Notes:

- `GET /healthz` checks the database (`select 1`); the image's HEALTHCHECK uses it.
- TLS to RDS: Node doesn't trust the RDS CA, so vendor the AWS RDS global bundle before building, check it, and set `DATABASE_SSL_CA=/app/deploy/rds-global-bundle.pem` (as in the compose example):
  ```bash
  curl -fsSo deploy/rds-global-bundle.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
  shasum -a 256 deploy/rds-global-bundle.pem   # record it in the commit that adds the file
  ```
  With `DATABASE_SSL_CA` set, connections use TLS and reject a server whose certificate doesn't chain to that bundle; any `sslmode`/`ssl*` parameter in `DATABASE_URL` is removed first (pg would let it override the CA check). The server, `migrate.js` and `pnpm db:copy-from-d1` all read it.
- Request bodies are capped (256 KB by default; 1 MB for reports and MCP, 10 MB for import, the file limit plus 64 KB for uploads and voice), with or without Content-Length.
- Files go to the S3 bucket in `S3_BUCKET` (region `AWS_REGION`) with credentials from the AWS default chain, i.e. the EC2 instance role. Without a bucket, uploads answer 501.
- The reminder job runs in-process every 5 minutes. Run one instance (or accept duplicate cron runs).
- SIGTERM stops accepting connections, lets in-flight requests and background work (webhooks, AI sorting) finish for up to 25 s, then closes the pool. Give the container `stop_grace_period: 30s`.
- Put a TLS proxy in front and set `APP_URL` to the public https address (cookies are `Secure` when it is https).

## Moving off Cloudflare (one time)

1. `npx wrangler@4 d1 export orbit-db --remote --config legacy/cloudflare/wrangler.jsonc --output dump.sql`
2. `DATABASE_URL=... pnpm db:migrate`
3. `DATABASE_URL=... pnpm db:copy-from-d1 dump.sql` (or a `.sqlite` file). It loads every table in one transaction, backfills the report timelines, prints source and target row counts and rolls back on any mismatch. `--replace` empties a non-empty target first.
4. Copy the R2 objects (if R2 was ever enabled) to the S3 bucket with the same keys (`accounts/<id>/...`, `reports/<id>/...`, and old `<id>/<name>` attachment keys).

