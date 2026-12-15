import { Hono } from "hono";
import type { AppBindings, Env } from "./env";
import { authRoutes } from "./routes/auth";
import { apiRoutes } from "./routes/api";
import { mcpRoutes } from "./routes/mcp";
import { assistantRoutes } from "./routes/assistant";
import { attachmentRoutes } from "./routes/attachments";
import { reportRoutes } from "./routes/reports";
import { publicRoutes } from "./routes/public";
import { TOKEN_SCOPES } from "./scopes";
import { ProjectService } from "./services/project-service";
import { AccountDb } from "./db/account-db";
import { accountsWithDueReminders } from "./db/system";

const app = new Hono<AppBindings>();

app.get("/api/health", (c) => c.json({ status: "ok", service: "orbit-worker", version: "2.0" }));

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
// Also takes API tokens, not just the session, so it can't sit behind /api/v1's requireAuth.
app.route("/api/v1/reports", reportRoutes);
app.route("/api/v1", apiRoutes);
// No sign-in: the public reports notice board.
app.route("/api/public", publicRoutes);
app.route("/mcp", mcpRoutes);

app.all("*", async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text("Orbit API Worker running. Start apps/web for the frontend.", 404);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext) {
    // Per account: each one's reminders only go to that account's push subscriptions.
    const now = new Date().toISOString();
    for (const accountId of await accountsWithDueReminders(env.DB, now)) {
      try {
        await new ProjectService(new AccountDb(env.DB, accountId)).processDueReminders(now);
      } catch (err) {
        console.error("[Orbit Cron] reminders failed for an account", err instanceof Error ? err.message : err);
      }
    }
  },
};
