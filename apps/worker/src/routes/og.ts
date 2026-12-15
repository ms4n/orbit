import { Hono } from "hono";
import type { AppBindings } from "../env";
import { genericImage, reportImage } from "../og/image";
import { findPublicReport } from "../og/public-report";

/**
 * Link preview images. /og/r/<number>.png is the report's card while it is on
 * In the Works, else the generic one (missing and private look the same).
 */
export function ogRoutes(staticDir: string | undefined) {
  const routes = new Hono<AppBindings>();
  const png = (body: Buffer) =>
    new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });

  routes.onError((err, c) => {
    console.error("[og] render failed", err instanceof Error ? err.message : err);
    return c.json({ error: "Internal Server Error" }, 500);
  });

  routes.get("/site.png", async () => png(await genericImage("site", staticDir)));
  routes.get("/board.png", async () => png(await genericImage("board", staticDir)));
  routes.get("/r/:file", async (c) => {
    const match = /^(\d{1,9})\.png$/.exec(c.req.param("file"));
    if (!match) return c.json({ error: "Not found" }, 404);
    const report = await findPublicReport(c.env.DB, Number(match[1]));
    return png(report ? await reportImage(report, staticDir) : await genericImage("board", staticDir));
  });

  return routes;
}
