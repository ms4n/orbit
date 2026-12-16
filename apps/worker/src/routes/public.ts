import { Hono } from "hono";
import type { AppBindings } from "../env";
import { ReportService } from "../services/report-service";
import { serveReportFile } from "./reports";

/**
 * No sign-in: the public notice board. Only reports in a public project and
 * not hidden from it, with no owners, reporter, source, ids or emails.
 */
export const publicRoutes = new Hono<AppBindings>();

publicRoutes.onError((err, c) => {
  console.error("[Orbit Public Error]", err);
  return c.json({ error: "Internal Server Error" }, 500);
});

publicRoutes.get("/reports", async (c) => {
  const board = await new ReportService(c.env).publicBoard();
  // Never cached: a report switched public or private shows (or disappears) on the next load.
  return c.json(board, 200, { "Cache-Control": "no-store" });
});

/** A screenshot, only while a report on the public board links to it. */
publicRoutes.get("/report-files/:id/:name", async (c) => {
  const id = c.req.param("id");
  if (!c.env.FILES || !/^[0-9a-f-]{36}$/i.test(id)) return c.json({ error: "Not found" }, 404);
  if (!(await new ReportService(c.env).isPublicFile(id))) return c.json({ error: "Not found" }, 404);
  // Revalidated every time (ETag), so a file stops loading as soon as its report goes private.
  return serveReportFile(c.env.FILES, id, c.req.param("name"), "no-cache");
});
