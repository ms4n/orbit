import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import type { AppBindings } from "../env";

/**
 * Public developer docs for the reports API, read from the repo's docs/
 * folder: the two markdown guides, the OpenAPI spec and /llms.txt. No sign-in.
 *
 * docs/ sits at the repo root: three levels up from apps/worker/dist/server.js
 * (the bundle, and /app/docs in the Docker image), four from
 * apps/worker/src/routes/docs.ts (tsx in dev). DOCS_DIR overrides both.
 */
const DOC_DIRS = [
  process.env.DOCS_DIR,
  fileURLToPath(new URL("../../../docs/", import.meta.url)),
  fileURLToPath(new URL("../../../../docs/", import.meta.url)),
].filter((d): d is string => Boolean(d));

const MARKDOWN_DOCS = new Set(["reports-api.md", "reports-writing-guide.md"]);
const SPEC = "reports-openapi.json";
const CACHE = "public, max-age=3600";

const cache = new Map<string, string>();

async function readDoc(name: string): Promise<string | null> {
  const hit = cache.get(name);
  if (hit !== undefined) return hit;
  for (const dir of DOC_DIRS) {
    try {
      const text = await readFile(`${dir.replace(/\/?$/, "/")}${name}`, "utf8");
      cache.set(name, text);
      return text;
    } catch {
      // Try the next location.
    }
  }
  return null;
}

export const docsRoutes = new Hono<AppBindings>();

docsRoutes.get("/api/v1/reports/openapi.json", async (c) => {
  const spec = await readDoc(SPEC);
  if (spec === null) return c.json({ error: "Not found" }, 404);
  return c.body(spec, 200, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": CACHE,
    "Access-Control-Allow-Origin": "*",
  });
});

docsRoutes.get("/docs/:name", async (c) => {
  const name = c.req.param("name");
  const text = MARKDOWN_DOCS.has(name) ? await readDoc(name) : null;
  if (text === null) return c.json({ error: "Not found" }, 404);
  return c.body(text, 200, {
    "Content-Type": "text/markdown; charset=utf-8",
    "Cache-Control": CACHE,
    "X-Content-Type-Options": "nosniff",
  });
});

docsRoutes.get("/llms.txt", (c) => {
  const base = c.env.APP_URL.replace(/\/+$/, "");
  const text = [
    "# Orbit",
    "",
    "> Orbit's bug report and feature request API: create and maintain reports from your own services and AI agents with a reports-scoped service key (Bearer token).",
    "",
    "## Docs",
    "",
    `- [Reports API](${base}/docs/reports-api.md): endpoints, auth, errors, webhooks, MCP and recipes`,
    `- [Writing guide](${base}/docs/reports-writing-guide.md): how to title and write bug reports, feature requests and tabs`,
    `- [OpenAPI 3.1 spec](${base}/api/v1/reports/openapi.json): machine-readable contract for the REST API`,
    "",
    "## Optional",
    "",
    `- [MCP endpoint](${base}/mcp): JSON-RPC tools such as submit_bug_report and add_report_page (same service key)`,
    "",
  ].join("\n");
  return c.body(text, 200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": CACHE });
});
