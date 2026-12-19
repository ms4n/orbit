import { Hono } from "hono";
import type { AppBindings } from "../env";
import { OWNER_ACCOUNT_ID } from "../accounts";
import { requireAuth } from "../middleware/auth";

/** Files attached to notes, stored in the file store (S3) as FILES. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/** Types safe to show inline; everything else downloads. SVG is excluded (it can carry script). */
const INLINE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "application/pdf",
  "text/plain",
]);

export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  const cleaned = base.replace(/[^\w.\- ()]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 120);
  return cleaned || "file";
}

/**
 * Storage key for an attachment: under the account's own prefix, so the same URL
 * finds nothing when another account asks for it.
 */
function objectKey(accountId: string, id: string, name: string): string {
  return `accounts/${encodeURIComponent(accountId)}/${id}/${name}`;
}

export const attachmentRoutes = new Hono<AppBindings>();

attachmentRoutes.use("*", requireAuth);

/** Multipart upload with `file`; returns the URL to put in the note. */
attachmentRoutes.post("/", async (c) => {
  const bucket = c.env.FILES;
  if (!bucket) return c.json({ error: "Attachments need file storage (set S3_BUCKET)." }, 501);

  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) return c.json({ error: "No file received." }, 400);
  if (file.size > MAX_ATTACHMENT_BYTES) return c.json({ error: "Files can be up to 25 MB." }, 413);

  const name = safeFileName(file.name);
  const contentType = file.type || "application/octet-stream";
  const id = crypto.randomUUID();
  await bucket.put(objectKey(c.get("accountId"), id, name), new Uint8Array(await file.arrayBuffer()), {
    contentType,
    metadata: { name, uploadedAt: new Date().toISOString() },
  });

  return c.json(
    {
      url: `/api/v1/attachments/${id}/${encodeURIComponent(name)}`,
      name,
      size: file.size,
      contentType,
    },
    201
  );
});

attachmentRoutes.get("/:id/:name", async (c) => {
  const bucket = c.env.FILES;
  if (!bucket) return c.json({ error: "Attachments are not configured." }, 501);

  const id = c.req.param("id");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return c.json({ error: "Not found" }, 404);
  const name = safeFileName(decodeURIComponent(c.req.param("name")));
  const accountId = c.get("accountId");
  // Files uploaded before multi-account sit at "<id>/<name>"; they were the owner's.
  const object =
    (await bucket.get(objectKey(accountId, id, name))) ??
    (accountId === OWNER_ACCOUNT_ID ? await bucket.get(`${id}/${name}`) : null);
  if (!object) return c.json({ error: "Not found" }, 404);

  const contentType = object.contentType ?? "application/octet-stream";
  const inline = INLINE_TYPES.has(contentType);
  const headers = new Headers({
    "Content-Type": contentType,
    "Content-Length": String(object.size),
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/"/g, "")}"`,
    "Cache-Control": "private, max-age=86400",
    // The same URL answers differently per signed-in account.
    Vary: "Cookie, X-Orbit-Session",
    "X-Content-Type-Options": "nosniff",
    // Files are user content served from the app's origin: never let them run script.
    "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
  });
  if (object.etag) headers.set("ETag", object.etag);
  return new Response(object.body, { headers });
});
