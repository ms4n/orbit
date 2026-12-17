/**
 * Live transcription relay with a fake upstream on 127.0.0.1 standing in for
 * OpenAI realtime, and the /live route's handshake checks. No database, no
 * network beyond localhost.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import type { AddressInfo } from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import { openLiveUpstream, relayLive } from "../src/assistant/live";
import { createApp } from "../src/app";
import type { Env } from "../src/env";
import { signSessionToken } from "../src/middleware/auth";
import { AiLimiter, memoryUsageStore, resetSharedAiLimiter } from "../src/middleware/ai-limit";

// AI limits count in memory here (fresh per file); ai-limit.test.ts covers the limits and the Postgres store.
resetSharedAiLimiter(new AiLimiter({ store: memoryUsageStore() }));

/** The browser's side of the relay: records what it is sent and how it is closed. */
class FakeClient extends EventEmitter {
  readyState: number = WebSocket.OPEN;
  sent: { type?: string; error?: { message?: string } }[] = [];
  closedWith: { code: number; reason: string } | null = null;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close(code: number, reason: string) {
    if (this.closedWith) return;
    this.closedWith = { code, reason };
    this.readyState = WebSocket.CLOSED;
    this.emit("close", code, Buffer.from(reason));
  }
}

const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

describe("live relay", () => {
  let server: WebSocketServer;
  let url = "";
  /** What the fake upstream does once a session.update arrives. */
  let behaviour: (ws: WebSocket) => void = () => {};

  before(async () => {
    server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(server, "listening");
    url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
    server.on("connection", (ws) => {
      ws.on("message", (data) => {
        const msg = JSON.parse(String(data)) as { type: string };
        if (msg.type === "session.update") behaviour(ws);
      });
    });
  });

  after(async () => {
    for (const ws of server.clients) ws.terminate();
    await new Promise((r) => server.close(r));
  });

  test("an error and close before the relay starts reach the browser at once", async () => {
    behaviour = (ws) => {
      ws.send(JSON.stringify({ type: "error", error: { message: "Unknown model", code: "bad_model" } }));
      ws.close(1011, "bye");
    };
    const upstream = await openLiveUpstream("test-key", { model: "m" }, url);
    await tick();
    assert.notEqual(upstream.readyState, WebSocket.OPEN);
    const client = new FakeClient();
    relayLive(client as unknown as WebSocket, upstream);
    assert.equal(client.sent[0]?.type, "error");
    assert.equal(client.sent[0]?.error?.message, "Unknown model");
    assert.equal(client.closedWith?.code, 4002);
    assert.match(client.closedWith!.reason, /before start/);
  });

  test("an upstream that is no longer open closes the browser right away", async () => {
    behaviour = () => {};
    const upstream = await openLiveUpstream("test-key", { model: "m" }, url);
    upstream.terminate();
    const client = new FakeClient();
    relayLive(client as unknown as WebSocket, upstream);
    assert.equal(client.closedWith?.code, 4002);
    assert.equal(client.sent.at(-1)?.type, "error");
  });

  test("an open upstream relays both ways", async () => {
    const mine: unknown[] = [];
    behaviour = (ws) => {
      ws.send(JSON.stringify({ type: "session.updated" }));
      ws.on("message", (data) => {
        const msg = JSON.parse(String(data)) as { type: string };
        mine.push(msg);
        if (msg.type === "input_audio_buffer.commit") {
          ws.send(JSON.stringify({ type: "conversation.item.input_audio_transcription.completed", item_id: "i1", transcript: "hi" }));
        }
      });
    };
    const upstream = await openLiveUpstream("test-key", { model: "m" }, url);
    await tick();
    const client = new FakeClient();
    relayLive(client as unknown as WebSocket, upstream);
    // The ack that came before the relay started is passed on.
    assert.equal(client.sent[0]?.type, "session.updated");
    client.emit("message", Buffer.from(JSON.stringify({ type: "input_audio_buffer.append", audio: "AAAA", extra: 1 })), false);
    client.emit("message", Buffer.from(JSON.stringify({ type: "session.update" })), false);
    client.emit("message", Buffer.from(JSON.stringify({ type: "input_audio_buffer.commit" })), false);
    await tick();
    // Only audio buffer events, rebuilt: no session.update from the browser, no extra fields.
    assert.deepEqual(mine, [{ type: "input_audio_buffer.append", audio: "AAAA" }, { type: "input_audio_buffer.commit" }]);
    assert.equal(client.sent.at(-1)?.type, "conversation.item.input_audio_transcription.completed");
    assert.equal(client.closedWith, null);
    client.close(1000, "done");
    await tick();
    assert.equal(upstream.readyState, WebSocket.CLOSED);
  });
});

describe("live route handshake", () => {
  const app = createApp();
  const ORIGIN = "https://orbit.test";
  const env = {
    DB: {} as Env["DB"],
    APP_URL: ORIGIN,
    OWNER_EMAIL: "live-owner@example.com",
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    SESSION_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
  } satisfies Env;

  async function live(headers: Record<string, string>, nodeBindings: Record<string, unknown>) {
    const cookie = await signSessionToken({ accounts: [{ email: env.OWNER_EMAIL }], active: env.OWNER_EMAIL }, env.SESSION_SECRET);
    return app.request(
      "/api/v1/assistant/live",
      { headers: { Origin: ORIGIN, Cookie: `orbit_session=${cookie}`, ...headers } },
      { ...env, ...nodeBindings }
    );
  }

  test("a plain HTTP request with Upgrade: websocket gets 426 and opens nothing", async () => {
    // A normal Node request has a ServerResponse; no API key, so opening upstream would be a 503.
    const plain = await live({ Upgrade: "websocket", Connection: "Upgrade" }, { incoming: {}, outgoing: {} });
    assert.equal(plain.status, 426);
    assert.equal(plain.headers.get("Upgrade"), "websocket");
    const noConnection = await live({ Upgrade: "websocket", Connection: "keep-alive" }, { incoming: {} });
    assert.equal(noConnection.status, 426);
    const noNode = await live({ Upgrade: "websocket", Connection: "Upgrade" }, {});
    assert.equal(noNode.status, 426);
  });

  test("a real upgrade gets past the check", async () => {
    // Through Node's upgrade path (no ServerResponse): next stop is the missing API key.
    const res = await live({ Upgrade: "websocket", Connection: "keep-alive, Upgrade" }, { incoming: {}, outgoing: undefined });
    assert.equal(res.status, 503);
  });
});
