# Orbit — Personal Task OS (Full P0 & P1 Implementation, v2.0)

Airy, pre-Liquid Glass macOS-inspired Personal Task OS built on React 19 + Vite (PWA), Tailwind CSS v4, Radix UI, Hono on Cloudflare Workers, Cloudflare D1 (Drizzle ORM), and a Tauri v2 macOS desktop wrapper.

## Repository Layout

```text
orbit/
├── apps/
│   ├── web/         # React 19 + Vite PWA + Orbit Design System (components/ui)
│   ├── worker/      # Hono API + Drizzle D1 + OAuth + /mcp Streamable HTTP + Cron
│   └── desktop/     # Tauri v2 macOS wrapper (native vibrancy + Option+Space)
├── packages/
│   └── shared/      # Zod schemas, Quick Capture parser, Recurrence, Filter AST, Linear URL parser
├── migrations/
│   ├── 0001_init.sql
│   └── 0002_p0_p1_features.sql
└── wrangler.jsonc
```

## Quick Start (Local Development)

1. Install dependencies:
   ```bash
   pnpm install
   ```
2. Copy `.dev.vars.example` to `.dev.vars` and fill in your Google OAuth credentials and `OWNER_EMAIL` (or set `DEV_BYPASS_AUTH=true` for offline local UI testing).
3. Apply both D1 migrations locally:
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
