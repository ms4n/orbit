# Orbit

Orbit is a personal task manager with a native Rust desktop client built on Zed's GPUI. The React PWA and the Tauri wrapper remain available. All three clients use the same Cloudflare Worker API.

## Native desktop

Use Node 24, pnpm 9 and current stable Rust. From the repository root run

```sh
pnpm install --frozen-lockfile
pnpm dev:native
```

The launcher migrates a local D1 database, starts the Worker on loopback port 8787 and opens Orbit with two test accounts. Quitting the window stops the Worker. Tasks and attachments persist locally between launches. Use **N** for quick capture, **Cmd/Ctrl K** for search and **?** for shortcuts. Click a task to edit its notes. The editor saves Markdown including checklists, headings and tables.

- On macOS install the Xcode command line tools. See [building Orbit.app](apps/desktop-gpui/MACOS.md) for packaging and signing.
- On Linux use a Vulkan-capable desktop and install the [native dependencies](apps/desktop-gpui/README.md).
- For an existing workspace, see [hosted login, attachments and assistant configuration](apps/desktop-gpui/AUTH.md). Hosted sign-in requires the updated Worker and migration 0004.

## Repository Layout

```text
orbit/
├── apps/
│   ├── web/         # React 19 + Vite PWA + Orbit Design System (components/ui)
│   ├── worker/      # Hono API + Drizzle D1 + OAuth + /mcp Streamable HTTP + Cron
│   ├── desktop-gpui/ # Native GPUI desktop client
│   └── desktop/     # Tauri v2 macOS wrapper
├── packages/
│   └── shared/      # Zod schemas, Quick Capture parser, Recurrence, Filter AST, Linear URL parser
├── migrations/
│   ├── 0001_init.sql
│   ├── 0002_p0_p1_features.sql
│   ├── 0003_multi_account.sql
│   └── 0004_desktop_login.sql
└── wrangler.jsonc
```

## Web development

1. Install dependencies:
   ```bash
   pnpm install
   ```
2. Copy `.dev.vars.example` to `.dev.vars` and fill in your Google OAuth credentials and `OWNER_EMAIL` (or set `DEV_BYPASS_AUTH=true` for offline local UI testing).
3. Apply all D1 migrations locally:
   ```bash
   pnpm db:migrate:local
   ```
4. Run unit tests & start dev servers:
   ```bash
   pnpm test
   pnpm dev
   ```

## Connecting Claude Code / Cursor via MCP (`/mcp`)

1. Open Orbit → **Settings** → **MCP & Tokens** and generate a revocable Bearer API token (`orb_...`).
2. Point your MCP client at `https://<your-orbit-domain>/mcp` (Streamable HTTP) with header `Authorization: Bearer <token>`.
3. All 12 core tools (`create_task`, `list_tasks`, `get_daily_agenda`, `update_task`, `complete_task`, `reschedule_task`, `search_tasks`, `delete_task`, `list_projects`, `create_project`, `list_labels`, `run_view`) execute through the same `TaskService` / `ProjectService` and log to `activity_log` with `source: "mcp"`.

## macOS Desktop App (Tauri v2)

```bash
pnpm --filter @orbit/desktop dev
```

## Deploy to Cloudflare (Single-Origin Free Tier)

1. Create your D1 database (`npx wrangler d1 create orbit-db`) and paste its `database_id` into `wrangler.jsonc`.
2. Apply remote migrations (`pnpm db:migrate:remote`).
3. Set secrets (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, and optional `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` for Web Push).
4. Run `pnpm deploy`.
