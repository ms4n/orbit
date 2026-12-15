import { Hono } from "hono";
import { compress } from "hono/compress";
import { sql } from "drizzle-orm";
import { serveStatic } from "@hono/node-server/serve-static";
import type { AppBindings, Env } from "./env";
import { authRoutes } from "./routes/auth";
import { apiRoutes } from "./routes/api";
import { mcpRoutes } from "./routes/mcp";
import { assistantRoutes } from "./routes/assistant";
import { attachmentRoutes } from "./routes/attachments";
import { reportRoutes } from "./routes/reports";
import { reportWritingRoutes } from "./routes/report-writing";
import { publicRoutes } from "./routes/public";
import { passkeyRoutes } from "./routes/passkeys";
import { ogRoutes } from "./routes/og";
import { serveShell } from "./og/shell";
import { docsRoutes } from "./routes/docs";
import { TOKEN_SCOPES } from "./scopes";
import { ProjectService } from "./services/project-service";
import { AccountDb } from "./db/account-db";
import { accountsWithDueReminders } from "./db/system";
import { requestBodyLimit, stripNul } from "./middleware/request-limits";

/** Paths the server answers itself; everything else is the web app. */
const SERVER_PATHS = /^\/(api|auth|mcp|og|\.well-known)(\/|$)/;

/** Hashed Vite output: never changes under the same name. */
const IMMUTABLE = "public, max-age=31536000, immutable";
/** Must be re-checked on every load, or a new release never reaches the browser. */
const REVALIDATE = "no-cache";
const NO_CACHE_FILES = /^\/(index\.html|sw\.js|registerSW\.js|workbox-[^/]+\.js|manifest\.webmanifest)$/;

export function createApp(options: { staticDir?: string } = {}) {
  const app = new Hono<AppBindings>();

  // Static files and JSON both; skips small bodies, images and anything already encoded.
  app.use("*", compress());
  // Before any route reads a body: size caps, then NUL characters.
  app.use("*", requestBodyLimit);
  app.use("*", stripNul);

  app.get("/api/health", (c) => c.json({ status: "ok", service: "orbit-worker", version: "2.0" }));

  /** For the container HEALTHCHECK and load balancers: the process is up and the database answers. */
  app.get("/healthz", async (c) => {
    try {
      await c.env.DB.execute(sql`select 1`);
      return c.json({ status: "ok" }, 200, { "Cache-Control": "no-store" });
    } catch (err) {
      const reason = (err as { code?: string }).code ?? (err instanceof Error ? err.message : String(err));
      console.error("[healthz] database check failed:", reason);
      return c.json({ status: "error", error: "database unavailable" }, 503, { "Cache-Control": "no-store" });
    }
  });

  // OAuth 2.1 Protected Resource Metadata for remote MCP clients (Claude Desktop / ChatGPT)
  app.get("/.well-known/oauth-protected-resource", (c) =>
    c.json({
      resource: `${c.env.APP_URL}/mcp`,
      authorization_servers: [c.env.APP_URL],
      scopes_supported: [...TOKEN_SCOPES],
    })
  );

  app.get("/.well-known/oauth-authorization-server", (c) =>
    c.json({
      issuer: c.env.APP_URL,
      authorization_endpoint: `${c.env.APP_URL}/auth/google`,
      token_endpoint: `${c.env.APP_URL}/auth/token`,
      response_types_supported: ["code"],
      code_challenge_methods_supported: ["S256"],
    })
  );

  app.route("/auth", authRoutes);
  // Registered before /api/v1 so it answers first (it parses multipart, unlike the JSON API).
  app.route("/api/v1/assistant", assistantRoutes);
  app.route("/api/v1/attachments", attachmentRoutes);
  // Public API docs, the OpenAPI spec and /llms.txt; before reportRoutes, whose auth covers /api/v1/reports/*.
  app.route("/", docsRoutes);
  // Smart report writing: signed-in session only, so before reportRoutes, which also takes API tokens.
  app.route("/api/v1/reports", reportWritingRoutes);
  // Also takes API tokens, not just the session, so it can't sit behind /api/v1's requireAuth.
  app.route("/api/v1/reports", reportRoutes);
  // Session only, outside /api/v1's idempotency cache (options must never be replayed).
  app.route("/api/v1/passkeys", passkeyRoutes);
  app.route("/api/v1", apiRoutes);
  // No sign-in: the public reports notice board.
  app.route("/api/public", publicRoutes);
  app.route("/mcp", mcpRoutes);
  // Link preview images for shared report links.
  app.route("/og", ogRoutes(options.staticDir));

  // Unknown server routes stay JSON 404s; they never fall through to the app shell.
  app.all("*", async (c, next) => (SERVER_PATHS.test(c.req.path) ? c.json({ error: "Not found" }, 404) : next()));

  if (options.staticDir) {
    const root = options.staticDir;
    const cacheHeaders = (path: string, c: { header: (name: string, value: string) => void; req: { path: string } }) => {
      const url = c.req.path;
      if (url.startsWith("/assets/")) c.header("Cache-Control", IMMUTABLE);
      else if (NO_CACHE_FILES.test(url) || path.endsWith("index.html")) c.header("Cache-Control", REVALIDATE);
      else c.header("Cache-Control", "public, max-age=0, must-revalidate");
    };
    // The shell for "/" and client-side routes, with link preview tags for the URL.
    app.get("*", serveShell(root));
    app.use("*", serveStatic({ root, onFound: cacheHeaders }));
    // Single-page app: any other GET is a client-side route, answered with the shell.
    app.get("*", serveStatic({ root, path: "index.html", onFound: (_path, c) => c.header("Cache-Control", REVALIDATE) }));
  }

  app.all("*", (c) => c.text("Orbit API running. Start apps/web for the frontend.", 404));

  return app;
}

/**
 * The 5-minute job (the Cloudflare cron before): per account, sends due
 * reminders to that account's push subscriptions only.
 */
export async function runScheduled(env: Env): Promise<void> {
  const now = new Date().toISOString();
  for (const accountId of await accountsWithDueReminders(env.DB, now)) {
    try {
      await new ProjectService(new AccountDb(env.DB, accountId)).processDueReminders(now);
    } catch (err) {
      console.error("[Orbit Cron] reminders failed for an account", err instanceof Error ? err.message : err);
    }
  }
}
