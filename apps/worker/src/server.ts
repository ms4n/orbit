import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createApp, runScheduled } from "./app";
import { loadConfig } from "./config";
import { createDb, createPool } from "./db/client";
import type { Env } from "./env";
import { S3FileStore } from "./storage";
import { backgroundCount, drainBackground } from "./runtime/background";
import { bindWebSocketApp, closeAllWebSockets, injectWebSocket } from "./runtime/ws";

/**
 * Node entry: `node dist/server.js` (or `tsx src/server.ts` in dev).
 * Serves the API and the built web app on one port, runs the 5-minute
 * reminder job in-process, and shuts down cleanly on SIGTERM.
 */

const CRON_INTERVAL_MS = 5 * 60 * 1000;
const SHUTDOWN_TIMEOUT_MS = 25_000;

// apps/worker/{src,dist}/server.* -> apps/web/dist
const defaultStaticDir = fileURLToPath(new URL("../../web/dist", import.meta.url));
const config = loadConfig(process.env, { staticDir: defaultStaticDir });

const pool = createPool(config.databaseUrl);
const env: Env = {
  ...config.settings,
  DB: createDb(pool),
  FILES: config.s3Bucket
    ? new S3FileStore(config.s3Bucket, { region: config.awsRegion, endpoint: config.s3Endpoint })
    : undefined,
};

const app = createApp({ staticDir: config.staticDir });

// Every request sees the same env; node's own bindings (incoming/outgoing)
// are kept on the object, since the WebSocket helper reads them from c.env.
const withEnv = <T extends object>(nodeBindings: T | undefined) => Object.assign(nodeBindings ?? {}, env);
bindWebSocketApp((input, init, bindings, ctx) => app.request(input, init, withEnv(bindings as object), ctx));

const server = serve(
  {
    fetch: (request, bindings) => app.fetch(request, withEnv(bindings)),
    port: config.port,
    hostname: config.host,
  },
  (info) => {
    console.log(`[orbit] listening on http://${info.address}:${info.port} (static: ${config.staticDir})`);
    if (!env.FILES) console.log("[orbit] S3_BUCKET not set: attachments and screenshots answer 501");
  }
) as Server;
injectWebSocket(server);

// Cron: every 5 minutes on the wall-clock boundary (as */5 did), never two at once.
let cronRun: Promise<void> | null = null;
function tick() {
  if (cronRun) {
    console.warn("[Orbit Cron] previous run still going; skipping this one");
    return;
  }
  cronRun = runScheduled(env)
    .catch((err) => console.error("[Orbit Cron] run failed", err instanceof Error ? err.message : err))
    .finally(() => {
      cronRun = null;
    });
}
let cronInterval: NodeJS.Timeout | undefined;
const cronStart = setTimeout(() => {
  tick();
  cronInterval = setInterval(tick, CRON_INTERVAL_MS);
}, CRON_INTERVAL_MS - (Date.now() % CRON_INTERVAL_MS));

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[orbit] ${signal}: shutting down`);
  const deadline = Date.now() + SHUTDOWN_TIMEOUT_MS;
  const left = () => Math.max(0, deadline - Date.now());

  clearTimeout(cronStart);
  clearInterval(cronInterval);

  // Stop accepting; in-flight requests finish, idle keep-alive sockets go now.
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeIdleConnections();
  const sockets = closeAllWebSockets();
  if (sockets > 0) console.log(`[orbit] closed ${sockets} live WebSocket(s)`);
  const timedOut = await Promise.race([closed.then(() => false), sleep(left()).then(() => true)]);
  if (timedOut) {
    console.warn("[orbit] requests still open at the deadline; closing them");
    server.closeAllConnections();
  }

  if (cronRun) await Promise.race([cronRun, sleep(left())]);
  if (backgroundCount() > 0) console.log(`[orbit] waiting for ${backgroundCount()} background task(s)`);
  if (!(await drainBackground(left()))) console.warn("[orbit] background tasks still running at the deadline");

  await pool.end().catch((err) => console.error("[orbit] closing the pool failed", err.message));
  console.log("[orbit] bye");
  process.exit(0);
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms).unref());
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
