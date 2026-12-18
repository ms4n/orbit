import { HTTPException } from "hono/http-exception";
import { Hono, type Context } from "hono";
import { createMiddleware } from "hono/factory";
import { checkAiLimit } from "../middleware/ai-limit";
import { zValidator } from "@hono/zod-validator";
import { z, type ZodError } from "zod";
import {
  createReportCommentSchema,
  createReportPageSchema,
  createReportProjectSchema,
  createReportSchema,
  createReportTeamSchema,
  updateReportCommentSchema,
  updateReportPageSchema,
  updateReportProjectSchema,
  updateReportSchema,
  updateReportSettingsSchema,
  updateReportTeamSchema,
  type ReportsPayload,
} from "@orbit/shared";
import type { AppBindings, AppVariables, Env } from "../env";
import { OWNER_ACCOUNT_ID, emailForAccountId, isAllowedAccount, isDevBypass, isSuperAdminAccount } from "../accounts";
import type { VisibilityViewer } from "../services/report-visibility";
import { requireAuth } from "../middleware/auth";
import { idempotencyMiddleware } from "../middleware/idempotency";
import { AccountDb } from "../db/account-db";
import { findTokenAccount } from "../db/system";
import { parseScopes } from "../scopes";
import { ProjectService, sha256Hex } from "../services/project-service";
import { HttpError } from "../services/task-service";
import { PRIVATE_FILE_PATH, ReportService, zodMessage } from "../services/report-service";
import { sendReportEvents } from "../services/report-webhook";
import { safeFileName } from "./attachments";
import type { FileStore } from "../storage";

/** Who is calling the reports API, resolved once per request by reportAuth. */
export interface ReportActor {
  /** createdBy and the webhook actor: the user's email, or "api:<token name>". */
  name: string;
  /** Friendly display name for comments, if known. */
  displayName: string | null;
  /** Lowercased Orbit user email for signed-in sessions; null for API tokens. */
  email: string | null;
  /** Signed in as the owner or a super admin in a browser: may manage teams, publish projects/teams, or see settings. */
  isOwnerSession: boolean;
  /** Resolved visibility identity (super admins see all teams; members see own team + cross-team public only). */
  viewer: VisibilityViewer;
  /** Default `source` for reports it creates. */
  defaultSource: "orbit" | "api";
}

type ReportBindings = { Bindings: Env; Variables: AppVariables & { actor: ReportActor } };

export const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024;
/** Shown inline (all safe: no SVG, it can carry script). Any other type is accepted but only served as a download. */
export const FILE_TYPES: Record<string, { label: string; matches: (b: Uint8Array) => boolean }> = {
  "image/png": { label: "PNG", matches: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  "image/jpeg": { label: "JPEG", matches: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  "image/gif": { label: "GIF", matches: (b) => ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a" },
  "image/webp": { label: "WebP", matches: (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP" },
  "application/pdf": { label: "PDF", matches: (b) => ascii(b, 0, 5) === "%PDF-" },
};

function startsWith(bytes: Uint8Array, prefix: number[]): boolean {
  return prefix.every((v, i) => bytes[i] === v);
}

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, to));
}

const fileJsonSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  contentType: z.string().trim().min(1).max(100),
  /** Plain base64, or a data: URL. */
  dataBase64: z.string().min(1),
});

/** Validation errors as { error: "field: problem" }, which the web app and AI callers can show as is. */
function onInvalid(result: { success: boolean; error?: ZodError }, c: Context) {
  if (!result.success && result.error) return c.json({ error: zodMessage(result.error) }, 400);
}

/**
 * Either a browser session (any allowlisted user, through requireAuth) or
 * `Authorization: Bearer <api token>`. A token must belong to an account
 * that is still allowlisted and carry reports:read for GET, reports:write
 * for anything else.
 */
const reportAuth = createMiddleware<ReportBindings>(async (c, next) => {
  const header = c.req.header("Authorization") ?? "";
  if (header.startsWith("Bearer ")) {
    const token = header.slice(7).trim();
    const found = token ? await findTokenAccount(c.env.DB, await sha256Hex(token)) : null;
    if (!found || !isAllowedAccount(c.env, emailForAccountId(c.env, found.accountId))) {
      return c.json({ error: "Invalid or revoked API token" }, 401);
    }
    const needed = c.req.method === "GET" || c.req.method === "HEAD" ? "reports:read" : "reports:write";
    if (!parseScopes(found.scopes).has(needed)) {
      return c.json({ error: `This API token doesn't have the ${needed} scope. Create a token that includes it.` }, 403);
    }
    const tokenEmail = emailForAccountId(c.env, found.accountId);
    const db = new AccountDb(c.env.DB, found.accountId);
    await new ProjectService(db).markTokenUsed(found.tokenId);
    c.set("actor", {
      name: `api:${found.name}`,
      displayName: found.name,
      email: null,
      isOwnerSession: false,
      viewer: { email: tokenEmail, isSuperAdmin: isSuperAdminAccount(c.env, found.accountId) },
      defaultSource: "api",
    });
    // X-Idempotency-Key works for service keys too, so a retried create
    // can't file the same report twice. Keys are kept per token, apart from
    // the account's browser sessions and its other tokens.
    const ctx = c as unknown as Context<AppBindings>;
    ctx.set("db", db);
    ctx.set("apiTokenId", found.tokenId);
    ctx.set("apiTokenAccountId", found.accountId);
    return idempotencyMiddleware(ctx, next);
  }

  // requireAuth and the idempotency replay are written for the main API's
  // bindings; ours only add `actor`, so the same context works for both.
  // requireAuth also refuses cookie-signed changes from other origins.
  const ctx = c as unknown as Context<AppBindings>;
  return requireAuth(ctx, async () => {
    const user = c.get("user");
    const isSuperAdmin = isSuperAdminAccount(c.env, c.get("accountId"));
    c.set("actor", {
      name: user.email,
      displayName: user.name?.trim() || user.email.split("@")[0] || null,
      email: user.email,
      isOwnerSession: isSuperAdmin,
      viewer: { email: user.email, isSuperAdmin },
      defaultSource: "orbit",
    });
    // A replay answers without calling next: its response must reach the caller.
    const replayed = await idempotencyMiddleware(ctx, next);
    if (replayed instanceof Response) c.res = replayed;
  });
});

/**
 * Create, plus optional tabs made in the same step: `pages` (at most 10,
 * titles unique ignoring case, always private) and `pinnedPage` (one of their
 * titles, or "overview", the default). Kept here until packages/shared has it.
 */
export const createReportWithPagesSchema = createReportSchema
  .extend({
    pages: z
      .array(z.object({ title: z.string().trim().min(1).max(60), body: z.string().max(100_000).default("") }))
      .max(10)
      .optional(),
    pinnedPage: z.string().trim().min(1).max(60).optional(),
  })
  .superRefine((input, ctx) => {
    const titles = (input.pages ?? []).map((p) => p.title.toLowerCase());
    titles.forEach((t, i) => {
      if (titles.indexOf(t) !== i) {
        ctx.addIssue({ code: "custom", path: ["pages", i, "title"], message: `"${input.pages![i]!.title}" is used twice; tab titles must be unique` });
      }
    });
    const pin = input.pinnedPage?.toLowerCase();
    if (pin && pin !== "overview" && !titles.includes(pin)) {
      const names = (input.pages ?? []).map((p) => `"${p.title}"`).join(", ");
      ctx.addIssue({
        code: "custom",
        path: ["pinnedPage"],
        message: `must be "overview" or the title of one of the pages${names ? ` (${names})` : " (none were sent)"}`,
      });
    }
  });

function requireOwnerSession(c: Context<ReportBindings>) {
  if (!c.get("actor").isOwnerSession) {
    throw new HttpError(403, "Only the owner account, signed in to Orbit, can do this.");
  }
}

/** requireOwnerSession before anything else (body validation included), so others always get the 403. */
const ownerOnly = createMiddleware<ReportBindings>(async (c, next) => {
  requireOwnerSession(c);
  await next();
});

/** Serves a stored screenshot with the same safe headers as note attachments. */
export async function serveReportFile(bucket: FileStore, id: string, rawName: string, cacheControl: string): Promise<Response> {
  const notFound = () => Response.json({ error: "Not found" }, { status: 404 });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return notFound();
  let name: string;
  try {
    name = safeFileName(decodeURIComponent(rawName));
  } catch {
    return notFound();
  }
  const object = await bucket.get(`reports/${id}/${name}`);
  if (!object) return notFound();
  const contentType = object.contentType ?? "application/octet-stream";
  const inline = contentType in FILE_TYPES;
  const headers = new Headers({
    "Content-Type": contentType,
    "Content-Length": String(object.size),
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/"/g, "")}"`,
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
    // User content served from the app's origin: never let it run script.
    "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
  });
  if (object.etag) headers.set("ETag", object.etag);
  return new Response(object.body, { headers });
}

function base64ToBytes(data: string): Uint8Array {
  const plain = data.replace(/^data:[^,]*;base64,/, "").replace(/\s+/g, "");
  const binary = atob(plain);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export const reportRoutes = new Hono<ReportBindings>();

reportRoutes.use("*", reportAuth);

reportRoutes.onError((err, c) => {
  // Hono's validator throws this for a body that isn't valid JSON.
  if (err instanceof HTTPException && err.status === 400) {
    return c.json({ error: "The request body isn't valid JSON." }, 400);
  }
  if (err instanceof HttpError) {
    return c.json({ error: err.message }, err.status as 400 | 403 | 404 | 409 | 413 | 415 | 500);
  }
  console.error("[Orbit Reports Error]", err);
  return c.json({ error: "Internal Server Error" }, 500);
});

// Fixed paths first: "/:ref" below would otherwise take them.

reportRoutes.get("/users", (c) => c.json({ users: new ReportService(c.env).users() }));

reportRoutes.get("/settings", async (c) => {
  requireOwnerSession(c);
  return c.json(await new ReportService(c.env).getSettings());
});

/**
 * The contract only takes https webhook URLs. Local dev (DEV_BYPASS_AUTH)
 * also takes http://localhost and http://127.0.0.1, to test against a local listener.
 */
const devSettingsSchema = updateReportSettingsSchema.extend({
  webhookUrl: z
    .string()
    .trim()
    .url()
    .max(2048)
    .regex(/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$))/, "Must start with https://")
    .nullable()
    .optional(),
});

reportRoutes.patch("/settings", async (c) => {
  requireOwnerSession(c);
  const schema = isDevBypass(c.env) ? devSettingsSchema : updateReportSettingsSchema;
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: zodMessage(parsed.error) }, 400);
  return c.json(await new ReportService(c.env).updateSettings(parsed.data));
});

// Projects

reportRoutes.get("/projects", async (c) =>
  c.json({ projects: await new ReportService(c.env).listProjects(c.get("actor").viewer) })
);

reportRoutes.post("/projects", zValidator("json", createReportProjectSchema, onInvalid), async (c) => {
  const input = c.req.valid("json");
  // Publishing a project puts its reports on the open web: super admin session only, never by token.
  if (input.isPublic) requireOwnerSession(c);
  return c.json({ project: await new ReportService(c.env).createProject(input, c.get("actor").viewer) }, 201);
});

reportRoutes.patch("/projects/:id", zValidator("json", updateReportProjectSchema, onInvalid), async (c) => {
  const svc = new ReportService(c.env);
  const id = c.req.param("id") ?? "";
  const input = c.req.valid("json");
  if (input.isPublic !== undefined && input.isPublic !== (await svc.getProject(id)).isPublic) {
    requireOwnerSession(c);
  }
  return c.json({ project: await svc.updateProject(id, input, c.get("actor").viewer) });
});

reportRoutes.delete("/projects/:id", async (c) => {
  await new ReportService(c.env).deleteProject(c.req.param("id"), c.get("actor").viewer);
  return c.body(null, 204);
});

// Teams: members see their own teams and public teams; super admins see and manage all teams.

reportRoutes.get("/teams", async (c) =>
  c.json({ teams: await new ReportService(c.env).listTeams(c.get("actor").viewer) })
);

reportRoutes.post("/teams", ownerOnly, zValidator("json", createReportTeamSchema, onInvalid), async (c) => {
  return c.json({ team: await new ReportService(c.env).createTeam(c.req.valid("json")) }, 201);
});

reportRoutes.patch("/teams/:id", zValidator("json", updateReportTeamSchema, onInvalid), async (c) => {
  const svc = new ReportService(c.env);
  const id = c.req.param("id") ?? "";
  const input = c.req.valid("json");
  const actor = c.get("actor");
  if (input.isPublic !== undefined && !actor.isOwnerSession) {
    const current = await svc.getTeam(id);
    if (input.isPublic !== current.isPublic) requireOwnerSession(c);
  }
  return c.json({ team: await svc.updateTeam(id, input, actor.viewer) });
});

reportRoutes.delete("/teams/:id", ownerOnly, async (c) => {
  await new ReportService(c.env).deleteTeam(c.req.param("id"));
  return c.body(null, 204);
});

// Screenshots

/** Multipart `file`, or JSON { filename, contentType, dataBase64 } (easier for an AI). */
reportRoutes.post("/files", async (c) => {
  const bucket = c.env.FILES;
  if (!bucket) return c.json({ error: "Screenshots need file storage (set S3_BUCKET)." }, 501);

  // Refuse oversized bodies before reading them (base64 is a third bigger, plus form overhead).
  const declared = Number(c.req.header("Content-Length") ?? 0);
  if (declared > Math.ceil((MAX_SCREENSHOT_BYTES * 4) / 3) + 64 * 1024) return c.json({ error: "Files can be up to 10 MB." }, 413);

  let name: string;
  let contentType: string;
  let bytes: Uint8Array;
  if ((c.req.header("Content-Type") ?? "").includes("application/json")) {
    const parsed = fileJsonSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: zodMessage(parsed.error) }, 400);
    try {
      bytes = base64ToBytes(parsed.data.dataBase64);
    } catch {
      return c.json({ error: "dataBase64: not valid base64" }, 400);
    }
    name = parsed.data.filename;
    contentType = parsed.data.contentType;
  } else {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return c.json({ error: "No file received (send multipart field `file`)." }, 400);
    if (file.size > MAX_SCREENSHOT_BYTES) return c.json({ error: "Files can be up to 10 MB." }, 413);
    bytes = new Uint8Array(await file.arrayBuffer());
    name = file.name;
    contentType = file.type;
  }

  contentType = contentType.split(";")[0]!.trim().toLowerCase().replace("image/jpg", "image/jpeg");
  // Any other well-formed type (Excel, Word, CSV, zip, SVG...) is stored as declared and always
  // served as a download (serveReportFile), never inline, so its content can't run in the page.
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(contentType)) contentType = "application/octet-stream";
  const kind = FILE_TYPES[contentType];
  if (bytes.length === 0) return c.json({ error: "The file is empty." }, 400);
  if (bytes.length > MAX_SCREENSHOT_BYTES) return c.json({ error: "Files can be up to 10 MB." }, 413);
  // Inline types are shown in the page, so the declared type has to be true.
  if (kind && !kind.matches(bytes)) return c.json({ error: `The file's content isn't a ${kind.label} file.` }, 415);

  const safeName = safeFileName(name);
  const id = crypto.randomUUID();
  await bucket.put(`reports/${id}/${safeName}`, bytes, {
    contentType,
    metadata: { name: safeName, uploadedBy: c.get("actor").name, uploadedAt: new Date().toISOString() },
  });
  // Parentheses encoded too, so the URL can't end a markdown link early.
  const url = `${PRIVATE_FILE_PATH}${id}/${encodeURIComponent(safeName).replace(/\(/g, "%28").replace(/\)/g, "%29")}`;
  const markdown = contentType.startsWith("image/") ? `![${safeName}](${url})` : `[${safeName}](${url})`;
  return c.json({ url, name: safeName, contentType, markdown }, 201);
});

reportRoutes.get("/files/:id/:name", async (c) => {
  if (!c.env.FILES) return c.json({ error: "Screenshots are not configured." }, 501);
  return serveReportFile(c.env.FILES, c.req.param("id"), c.req.param("name"), "private, max-age=86400");
});

// Reports

function parseOptionalBool(raw: string | undefined, field: string): boolean | undefined {
  if (raw === undefined || raw === "") return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  throw new HttpError(400, `${field}: expected true or false.`);
}

reportRoutes.get("/similar", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  if (q.length < 2 || q.length > 500) {
    return c.json({ error: "q: must be between 2 and 500 characters." }, 400);
  }
  const rawLimit = c.req.query("limit");
  const limit = rawLimit !== undefined && rawLimit !== "" ? Number(rawLimit) : 5;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) {
    return c.json({ error: "limit: must be an integer between 1 and 10." }, 400);
  }
  // Embeds the query with OpenAI: per-person (or per-token) limits.
  const limited = await checkAiLimit(c as unknown as Context<AppBindings>, "similar");
  if (limited) return limited;
  const matches = await new ReportService(c.env).findSimilar(
    {
      query: q,
      type: c.req.query("type") || undefined,
      project: c.req.query("project") || undefined,
      limit,
    },
    { viewer: c.get("actor").viewer }
  );
  return c.json({ matches });
});

reportRoutes.get("/", async (c) => {
  const svc = new ReportService(c.env);
  const viewer = c.get("actor").viewer;
  const q = c.req.query();
  const payload: ReportsPayload = {
    reports: await svc.list(
      {
        type: q.type,
        status: q.status,
        project: q.project,
        team: q.team,
        owner: q.owner,
        q: q.q,
        reporter: q.reporter,
        needsInfo: parseOptionalBool(q.needsInfo, "needsInfo"),
        updatedSince: q.updatedSince,
        completedSince: q.completedSince,
      },
      viewer
    ),
    projects: await svc.listProjects(viewer),
    teams: await svc.listTeams(viewer),
    users: svc.users(),
    viewer: await svc.viewerInfo(viewer),
  };
  return c.json(payload);
});

reportRoutes.post("/", zValidator("json", createReportWithPagesSchema, onInvalid), async (c) => {
  const actor = c.get("actor");
  const input = c.req.valid("json");
  // A person filing in the app starts private unless they chose otherwise;
  // API tokens and MCP keep the old default (shown at once in a public project).
  if (actor.defaultSource === "orbit" && input.hiddenFromPublic === undefined) input.hiddenFromPublic = true;
  const { report, events } = await new ReportService(c.env).create(input, {
    actor: actor.name,
    source: actor.defaultSource,
    byPerson: actor.defaultSource === "orbit",
    viewer: actor.viewer,
  });
  sendReportEvents(c.env, events, actor.name);
  return c.json({ report }, 201);
});

reportRoutes.get("/:ref", async (c) =>
  c.json({ report: await new ReportService(c.env).get(c.req.param("ref"), c.get("actor").viewer) })
);

reportRoutes.patch("/:ref", zValidator("json", updateReportSchema, onInvalid), async (c) => {
  const actor = c.get("actor");
  const { report, events } = await new ReportService(c.env).update(c.req.param("ref") ?? "", c.req.valid("json"), {
    byPerson: actor.defaultSource === "orbit",
    viewer: actor.viewer,
  });
  sendReportEvents(c.env, events, actor.name);
  return c.json({ report });
});

reportRoutes.delete("/:ref", async (c) => {
  const actor = c.get("actor");
  const { events } = await new ReportService(c.env).remove(c.req.param("ref"), actor.viewer);
  sendReportEvents(c.env, events, actor.name);
  return c.body(null, 204);
});

// Pages: extra markdown tabs after the main body (fix notes, proof). Never public.

reportRoutes.post("/:ref/pages", zValidator("json", createReportPageSchema, onInvalid), async (c) => {
  const actor = c.get("actor");
  const { page, events } = await new ReportService(c.env).addPage(
    c.req.param("ref") ?? "",
    c.req.valid("json"),
    actor.name,
    actor.viewer
  );
  sendReportEvents(c.env, events, actor.name);
  return c.json({ page }, 201);
});

reportRoutes.patch("/:ref/pages/:pageId", zValidator("json", updateReportPageSchema, onInvalid), async (c) => {
  const actor = c.get("actor");
  const svc = new ReportService(c.env);
  // Making a page public is a person's call: tokens get 403 (making one private is fine).
  const { page, events } = await svc.updatePage(c.req.param("ref") ?? "", c.req.param("pageId") ?? "", c.req.valid("json"), {
    byPerson: actor.defaultSource === "orbit",
    viewer: actor.viewer,
  });
  sendReportEvents(c.env, events, actor.name);
  return c.json({ page });
});

reportRoutes.delete("/:ref/pages/:pageId", async (c) => {
  const actor = c.get("actor");
  const { events } = await new ReportService(c.env).deletePage(c.req.param("ref"), c.req.param("pageId"), actor.viewer);
  sendReportEvents(c.env, events, actor.name);
  return c.body(null, 204);
});

// Comments: flat per-tab threads (Overview has pageId null; extra tabs use their page id)

reportRoutes.get("/:ref/comments", async (c) => {
  const comments = await new ReportService(c.env).listComments(
    c.req.param("ref"),
    c.req.query("pageId") || undefined,
    c.get("actor").viewer
  );
  return c.json({ comments });
});

reportRoutes.post("/:ref/comments", zValidator("json", createReportCommentSchema, onInvalid), async (c) => {
  const actor = c.get("actor");
  const { comment, events } = await new ReportService(c.env).addComment(
    c.req.param("ref") ?? "",
    c.req.valid("json"),
    {
      name: actor.displayName,
      email: actor.email,
    },
    actor.viewer
  );
  sendReportEvents(c.env, events, actor.name);
  return c.json({ comment }, 201);
});

reportRoutes.patch("/:ref/comments/:commentId", zValidator("json", updateReportCommentSchema, onInvalid), async (c) => {
  const actor = c.get("actor");
  const { comment, events } = await new ReportService(c.env).updateComment(
    c.req.param("ref") ?? "",
    c.req.param("commentId") ?? "",
    c.req.valid("json").body,
    actor.viewer
  );
  sendReportEvents(c.env, events, actor.name);
  return c.json({ comment });
});

reportRoutes.delete("/:ref/comments/:commentId", async (c) => {
  const actor = c.get("actor");
  const { events } = await new ReportService(c.env).deleteComment(c.req.param("ref"), c.req.param("commentId"), actor.viewer);
  sendReportEvents(c.env, events, actor.name);
  return c.body(null, 204);
});
