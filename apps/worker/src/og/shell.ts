import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Context, Next } from "hono";
import type { AppBindings } from "../env";
import { injectMeta, metaFor } from "./meta";

/**
 * The app shell (index.html) with link preview tags for the URL asked for.
 * Answers GET for "/", "/index.html" and any path without a file extension
 * (client-side routes); files go on to the static handler. Never cached by
 * the browser, so a new release always reaches it.
 */
export function serveShell(root: string) {
  const file = join(root, "index.html");
  let cached: { mtimeMs: number; html: string } | null = null;

  async function shell(): Promise<string | null> {
    try {
      const { mtimeMs } = await stat(file);
      if (!cached || cached.mtimeMs !== mtimeMs) cached = { mtimeMs, html: await readFile(file, "utf8") };
      return cached.html;
    } catch {
      return null;
    }
  }

  return async (c: Context<AppBindings>, next: Next) => {
    const path = c.req.path;
    if (path !== "/" && path !== "/index.html" && /\.[A-Za-z0-9]+$/.test(path)) return next();
    const html = await shell();
    if (html === null) return next();
    const meta = await metaFor(c.env.DB, c.env.APP_URL, path, c.req.query());
    return c.html(injectMeta(html, meta), 200, { "Cache-Control": "no-cache" });
  };
}
