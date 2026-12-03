import { Hono } from "hono";
import type { AppBindings } from "../env";
import { requireAuth } from "../middleware/auth";

/** Files attached to notes, stored in the R2 bucket bound as FILES. */
const MAX_FILE_BYTES = 25 * 1024 * 1024;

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

function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  const cleaned = base.replace(/[^\w.\- ()]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 120);
  return cleaned || "file";
}

export const attachmentRoutes = new Hono<AppBindings>();

attachmentRoutes.use("*", requireAuth);

/** Multipart upload with `file`; returns the URL to put in the note. */
attachmentRoutes.post("/", async (c) => {
  const bucket = c.env.FILES;
  if (!bucket) return c.json({ error: "Attachments need an R2 bucket bound as FILES." }, 501);

  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) return c.json({ error: "No file received." }, 400);
  if (file.size > MAX_FILE_BYTES) return c.json({ error: "Files can be up to 25 MB." }, 413);

  const name = safeFileName(file.name);
  const contentType = file.type || "application/octet-stream";
  const id = crypto.randomUUID();
  await bucket.put(`${id}/${name}`, file.stream(), {
    httpMetadata: { contentType },
    customMetadata: { name, uploadedAt: new Date().toISOString() },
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
  const object = await bucket.get(`${id}/${name}`);
  if (!object) return c.json({ error: "Not found" }, 404);

  const contentType = object.httpMetadata?.contentType ?? "application/octet-stream";
  const inline = INLINE_TYPES.has(contentType);
  const headers = new Headers({
    "Content-Type": contentType,
    "Content-Length": String(object.size),
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/"/g, "")}"`,
    "Cache-Control": "private, max-age=86400",
    "X-Content-Type-Options": "nosniff",
    // Files are user content served from the app's origin: never let them run script.
    "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
  });
  if (object.httpEtag) headers.set("ETag", object.httpEtag);
  return new Response(object.body, { headers });
});
