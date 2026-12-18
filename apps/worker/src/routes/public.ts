import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { createReportCommentSchema } from "@orbit/shared";
import type { AppBindings } from "../env";
import { isAllowedEmail } from "../accounts";
import { readSession } from "../middleware/auth";
import { HttpError } from "../services/task-service";
import { PRIVATE_FILE_PATH, ReportService, zodMessage } from "../services/report-service";
import { safeFileName } from "./attachments";
import { FILE_TYPES, serveReportFile } from "./reports";

export const MAX_PUBLIC_COMMENT_FILE_BYTES = 10 * 1024 * 1024;

/** Lightweight sliding-window limiter for open public comment/image posts. */
const WINDOW_MS = 10 * 60 * 1000;
const hits = new Map<string, number[]>();

function checkPublicRate(key: string, max: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 2000) {
    for (const [k, list] of hits) {
      if (list.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
    }
  }
  return true;
}

function clientIp(c: Context<AppBindings>): string {
  const fwd = c.req.header("X-Forwarded-For")?.split(",")[0]?.trim();
  return fwd || c.req.header("CF-Connecting-IP") || c.req.header("X-Real-IP") || "local";
}

function parseNumber(raw: string): number {
  const n = Number(raw);
  if (!/^\d{1,9}$/.test(raw) || !Number.isInteger(n) || n < 1) {
    throw new HttpError(404, "Report not found.");
  }
  return n;
}

/** Optional session lookup: signed-in Orbit users posting on /r/<n> get their team name automatically. */
async function optionalSessionActor(c: Context<AppBindings>): Promise<{ name: string | null; email: string | null } | undefined> {
  const session = await readSession(c).catch(() => null);
  if (!session) return undefined;
  const active = session.accounts.find((a) => a.email === session.active);
  if (!active || !isAllowedEmail(c.env, active.email)) return undefined;
  return { name: active.name?.trim() || active.email.split("@")[0] || null, email: active.email };
}

/**
 * No sign-in: the public notice board and open per-tab comments.
 * Only reports in a public project and not hidden from it, with no owners,
 * reporter, source, ids or emails exposed.
 */
export const publicRoutes = new Hono<AppBindings>();

publicRoutes.onError((err, c) => {
  if (err instanceof HTTPException && err.status === 400) {
    return c.json({ error: "The request body isn't valid JSON." }, 400);
  }
  if (err instanceof HttpError) {
    return c.json({ error: err.message }, err.status as 400 | 403 | 404 | 409 | 413 | 415 | 429 | 500);
  }
  console.error("[Orbit Public Error]", err);
  return c.json({ error: "Internal Server Error" }, 500);
});

publicRoutes.get("/reports", async (c) => {
  const board = await new ReportService(c.env).publicBoard(c.req.query("team") || undefined);
  // Never cached: a report switched public or private shows (or disappears) on the next load.
  return c.json(board, 200, { "Cache-Control": "no-store" });
});

/** Flat comments on a public report's Overview or public tab. */
publicRoutes.get("/reports/:number/comments", async (c) => {
  const number = parseNumber(c.req.param("number"));
  const pageId = c.req.query("pageId") || undefined;
  const comments = await new ReportService(c.env).publicComments(number, pageId);
  return c.json({ comments }, 200, { "Cache-Control": "no-store" });
});

/** Open friction-free comment post on a public report's Overview or public tab (no name required). */
publicRoutes.post("/reports/:number/comments", async (c) => {
  const number = parseNumber(c.req.param("number"));
  if (!checkPublicRate(`comment:${clientIp(c)}`, 30)) {
    return c.json({ error: "Too many comments right now. Try again in a few minutes." }, 429);
  }
  const parsed = createReportCommentSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: zodMessage(parsed.error) }, 400);
  const actor = await optionalSessionActor(c);
  const comment = await new ReportService(c.env).addPublicComment(number, parsed.data, actor);
  return c.json({ comment }, 201);
});

/** Open file upload for pasting/attaching files into a public comment (any file type up to 10 MB; inline types magic-byte checked). */
publicRoutes.post("/reports/:number/files", async (c) => {
  const number = parseNumber(c.req.param("number"));
  const bucket = c.env.FILES;
  if (!bucket) return c.json({ error: "File uploads need file storage (set S3_BUCKET)." }, 501);
  if (!checkPublicRate(`file:${clientIp(c)}`, 20)) {
    return c.json({ error: "Too many uploads right now. Try again in a few minutes." }, 429);
  }
  if (!(await new ReportService(c.env).isPublicReportNumber(number))) {
    return c.json({ error: "Report not found." }, 404);
  }
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return c.json({ error: "No file received (send multipart field `file`)." }, 400);
  if (file.size === 0) return c.json({ error: "The file is empty." }, 400);
  if (file.size > MAX_PUBLIC_COMMENT_FILE_BYTES) return c.json({ error: "Files can be up to 10 MB." }, 413);

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length === 0) return c.json({ error: "The file is empty." }, 400);
  if (bytes.length > MAX_PUBLIC_COMMENT_FILE_BYTES) return c.json({ error: "Files can be up to 10 MB." }, 413);

  let contentType = (file.type || "application/octet-stream").split(";")[0]!.trim().toLowerCase().replace("image/jpg", "image/jpeg");
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(contentType)) {
    contentType = "application/octet-stream";
  }
  // Inline types (PNG, JPEG, GIF, WebP, PDF) must match their magic bytes; any other file type is served as a download.
  const kind = FILE_TYPES[contentType];
  if (kind && !kind.matches(bytes)) return c.json({ error: `The file's content isn't a ${kind.label} file.` }, 415);

  const safeName = safeFileName(file.name || "file");
  const id = crypto.randomUUID();
  await bucket.put(`reports/${id}/${safeName}`, bytes, {
    contentType,
    metadata: { name: safeName, uploadedBy: "public-comment", uploadedAt: new Date().toISOString() },
  });
  // Stored under the canonical private path so ReportPanel renders it natively and
  // public comments automatically rewrite + authorize it via isPublicFile().
  const url = `${PRIVATE_FILE_PATH}${id}/${encodeURIComponent(safeName).replace(/\(/g, "%28").replace(/\)/g, "%29")}`;
  const markdown = contentType.startsWith("image/") ? `![${safeName}](${url})` : `[📎 ${safeName}](${url})`;
  return c.json({ url, name: safeName, contentType, markdown }, 201);
});

/** A screenshot, only while a report on the public board, a public tab, or a public comment links to it. */
publicRoutes.get("/report-files/:id/:name", async (c) => {
  const id = c.req.param("id");
  if (!c.env.FILES || !/^[0-9a-f-]{36}$/i.test(id)) return c.json({ error: "Not found" }, 404);
  if (!(await new ReportService(c.env).isPublicFile(id))) return c.json({ error: "Not found" }, 404);
  // Revalidated every time (ETag), so a file stops loading as soon as its report goes private.
  return serveReportFile(c.env.FILES, id, c.req.param("name"), "no-cache");
});
