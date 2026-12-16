import { createMiddleware } from "hono/factory";
import type { Context } from "hono";
import type { AppBindings } from "../env";
import { MAX_AUDIO_BYTES, MAX_COMMAND_BYTES } from "../routes/assistant";
import { MAX_ATTACHMENT_BYTES } from "../routes/attachments";
import { MAX_PUBLIC_COMMENT_IMAGE_BYTES } from "../routes/public";
import { MAX_SCREENSHOT_BYTES } from "../routes/reports";

const KB = 1024;
const MB = 1024 * KB;
/** Room for multipart boundaries and the other form fields. */
const FORM_OVERHEAD = 64 * KB;

/**
 * Largest request body per route. Most JSON is small; report bodies and pages
 * (up to 100,000 characters, more bytes once escaped) and MCP calls carrying
 * them, and task tabs, get 1 MB, a workspace import 10 MB, uploads their file limit.
 * This is the only body limit: hono/body-limit on a route would read the
 * stream a second time and fail ("ReadableStream is locked").
 */
export function bodyLimitFor(method: string, path: string): number {
  if (method === "POST" && path === "/api/v1/attachments") return MAX_ATTACHMENT_BYTES + FORM_OVERHEAD;
  // Screenshots also come as base64 JSON: a third bigger than the file.
  if (method === "POST" && path === "/api/v1/reports/files") return Math.ceil((MAX_SCREENSHOT_BYTES * 4) / 3) + FORM_OVERHEAD;
  if (method === "POST" && /^\/api\/public\/reports\/\d+\/files$/.test(path)) return MAX_PUBLIC_COMMENT_IMAGE_BYTES + FORM_OVERHEAD;
  if (method === "POST" && (path === "/api/v1/assistant/voice" || path === "/api/v1/reports/transcribe")) {
    return MAX_AUDIO_BYTES + FORM_OVERHEAD;
  }
  // Raw notes to tidy up: 20,000 characters at most.
  if (method === "POST" && path === "/api/v1/reports/compose") return 64 * KB;
  if (method === "POST" && path === "/api/v1/import") return 10 * MB;
  // A typed command with a pasted team update (20,000 characters at most).
  if (method === "POST" && path === "/api/v1/assistant/command") return MAX_COMMAND_BYTES;
  // A WebAuthn response is a few KB; anything far bigger is not one.
  if (path.startsWith("/auth/passkey") || path.startsWith("/api/v1/passkeys")) return 64 * KB;
  if (path === "/mcp" || path.startsWith("/api/v1/reports")) return MB;
  // Task tabs: up to 50,000 characters, more bytes once escaped.
  if (/^\/api\/v1\/tasks\/[^/]+\/pages(\/[^/]+)?$/.test(path)) return MB;
  return 256 * KB;
}

class BodyTooLarge extends Error {}

const tooLarge = (max: number) => ({ error: `That's too much to send at once (limit ${Math.floor(max / KB)} KB). Trim it and try again.` });

/**
 * Caps request bodies, whether or not they declare a Content-Length: a
 * chunked body is counted as it is read and cut off past the limit, and the
 * answer is then 413 whatever the route made of the failed read.
 */
export const requestBodyLimit = createMiddleware<AppBindings>(async (c, next) => {
  if (c.req.method === "GET" || c.req.method === "HEAD" || c.req.method === "OPTIONS") return next();
  const max = bodyLimitFor(c.req.method, c.req.path);
  const declared = c.req.header("Content-Length");
  if (declared !== undefined && Number(declared) > max) return c.json(tooLarge(max), 413);

  const body = c.req.raw.body;
  if (!body) return next();
  let size = 0;
  let over = false;
  const reader = body.getReader();
  const counted = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) return controller.close();
      size += value.byteLength;
      if (size > max) {
        over = true;
        controller.error(new BodyTooLarge());
        await reader.cancel().catch(() => {});
        return;
      }
      controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  c.req.raw = new Request(c.req.raw, { body: counted, duplex: "half" } as RequestInit);
  await next();
  if (over) c.res = c.json(tooLarge(max), 413);
});

const NUL_IN_BODY = "The request contains a NUL character.";

class NulInKey extends Error {}

/**
 * JSON.parse that drops U+0000 from every string value (Postgres text can't
 * hold it; SQLite could). A key with one is refused: throws NulInKey.
 */
export function parseJsonWithoutNul(text: string): unknown {
  return JSON.parse(text, (key, value) => {
    if (key.includes("\u0000")) throw new NulInKey();
    return typeof value === "string" ? value.replaceAll("\u0000", "") : value;
  });
}

/**
 * Cleans NUL characters out of a JSON body before any route parses it.
 * Routes parse with c.req.json(), which ignores Content-Type, so besides
 * JSON this covers text/plain and no Content-Type when the body looks like
 * JSON. Returns the response to answer with instead, if any.
 */
async function cleanJsonBody(c: Context<AppBindings>): Promise<Response | undefined> {
  const type = (c.req.header("Content-Type") ?? "").toLowerCase();
  const declaredJson = type.includes("json");
  if (!declaredJson && type !== "" && !type.startsWith("text/plain")) return;
  let text: string;
  try {
    text = await c.req.text();
  } catch (err) {
    if (err instanceof BodyTooLarge || (err instanceof Error && err.cause instanceof BodyTooLarge)) {
      return c.json(tooLarge(bodyLimitFor(c.req.method, c.req.path)), 413);
    }
    throw err;
  }
  // In JSON a NUL can only appear escaped, as \u0000.
  if (!text.includes("\\u0000")) return;
  if (!declaredJson && !/^\s*[[{]/.test(text)) return;
  let cleaned: string;
  try {
    cleaned = JSON.stringify(parseJsonWithoutNul(text));
  } catch (err) {
    // Not valid JSON: the route answers its usual 400.
    if (err instanceof SyntaxError) return;
    // A NUL in a key, or anything else (nesting too deep): never let the NUL through.
    return c.json({ error: NUL_IN_BODY }, 400);
  }
  // Later c.req.json() / c.req.text() calls read this instead of the raw body.
  // (Hono keeps promises in bodyCache, though its type says string.)
  (c.req.bodyCache as Record<string, unknown>).text = Promise.resolve(cleaned);
}

/**
 * NUL characters: refused in the URL (a path or query value with %00 would
 * only fail later, in the database), stripped from JSON bodies. Runs after
 * requestBodyLimit, so the read is capped.
 *
 * Runs before sign-in, so it never buffers the big bodies (routes over 1 MB:
 * the workspace import and uploads). Uploads can't carry a NUL into a text
 * column (files are bytes, base64 has none, file names are sanitized); the
 * import cleans its body itself, after sign-in, with stripNulFromBody.
 */
export const stripNul = createMiddleware<AppBindings>(async (c, next) => {
  if (/%00/i.test(c.req.url)) return c.json({ error: "The URL contains a NUL character." }, 400);
  if (c.req.method === "GET" || c.req.method === "HEAD" || c.req.method === "OPTIONS") return next();
  if (bodyLimitFor(c.req.method, c.req.path) > MB) return next();
  return (await cleanJsonBody(c)) ?? next();
});

/** stripNul's body cleaning, for a route over 1 MB that takes JSON; put it after requireAuth. */
export const stripNulFromBody = createMiddleware<AppBindings>(async (c, next) => (await cleanJsonBody(c)) ?? next());
