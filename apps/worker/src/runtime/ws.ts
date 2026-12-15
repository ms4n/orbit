import { createNodeWebSocket } from "@hono/node-ws";
import type { Context, Hono } from "hono";
import { MAX_FRAME_BYTES } from "../assistant/live";

/**
 * WebSocket upgrades on Node (live transcription). An upgrade request goes
 * through the Hono app like any other (auth, origin checks), so the helper
 * needs the app; routes need the helper first, so it reaches the app through
 * `bindWebSocketApp`, called once the app is built (src/server.ts).
 */
type RequestFn = Hono["request"];
let requestFn: RequestFn | undefined;

export function bindWebSocketApp(fn: RequestFn): void {
  requestFn = fn;
}

const nodeWs = createNodeWebSocket({
  app: {
    request: ((...args: Parameters<RequestFn>) => {
      if (!requestFn) throw new Error("WebSocket app not bound");
      return requestFn(...args);
    }) as RequestFn,
  } as Hono,
});

// Live audio frames are small; refuse anything near ws's 100 MB default.
nodeWs.wss.options.maxPayload = MAX_FRAME_BYTES;

export const upgradeWebSocket = nodeWs.upgradeWebSocket;
export const injectWebSocket = nodeWs.injectWebSocket;

/** Closes every open WebSocket (shutdown): 1001, "going away". */
export function closeAllWebSockets(): number {
  let count = 0;
  for (const ws of nodeWs.wss.clients) {
    count++;
    try {
      ws.close(1001, "server shutting down");
    } catch {}
  }
  return count;
}

/**
 * True for a real WebSocket handshake reaching us through Node's 'upgrade'
 * event: Connection names "upgrade", and the request came in by the upgrade
 * path (injectWebSocket passes the IncomingMessage with no ServerResponse).
 * A plain HTTP request that only carries Upgrade: websocket is not one, and
 * upgradeWebSocket would wait on it forever.
 */
export function isNodeUpgrade(c: Context): boolean {
  const connection = (c.req.header("Connection") ?? "").toLowerCase().split(",").map((t) => t.trim());
  if (!connection.includes("upgrade")) return false;
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") return false;
  const env = c.env as { incoming?: unknown; outgoing?: unknown } | undefined;
  return !!env && "incoming" in env && !!env.incoming && env.outgoing === undefined;
}
