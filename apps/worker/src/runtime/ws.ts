import { createNodeWebSocket } from "@hono/node-ws";
import type { Hono } from "hono";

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
