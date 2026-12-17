import {
  REPORT_PRIORITIES,
  REPORT_STATUSES,
  REPORT_TYPES,
  createReportCommentSchema,
  createReportPageSchema,
  createReportSchema,
  updateReportPageSchema,
  updateReportSchema,
  type Report,
  type ReportProject,
} from "@orbit/shared";
import type { Env } from "../env";
import { ReportService, type ReportEventDraft } from "../services/report-service";
import { sendReportEvents } from "../services/report-webhook";
import type { AssistantAction, ToolExecutor, ToolResult, ToolSpec } from "./types";

/** Bodies sent to the model are cut to about this many characters in total. */
export const REPORT_BODY_BUDGET = 15_000;
/** Recent reports listed in the system prompt. */
export const RECENT_REPORTS = 80;

const REF = { type: "string", description: "Report id, or its number (\"24\" or \"#24\")" };

/**
 * Bug reports and feature requests: one board shared by every signed-in user.
 * The assistant can read, file and edit them, but never publish: there is no
 * isPublic or hiddenFromPublic here, and reports it files start private.
 */
export const REPORT_TOOLS: ToolSpec[] = [
  {
    name: "find_reports",
    description:
      "Search or filter bug reports and feature requests by keywords, number, status, owner, project, needsInfo flag, or completion/update date.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "Optional keywords or report number (#24)" },
        type: { type: "string", enum: [...REPORT_TYPES] },
        status: { type: "string", enum: [...REPORT_STATUSES] },
        needsInfo: { type: "boolean", description: "Filter reports waiting on reporter info" },
        owner: { type: "string", description: "Owner email (\"my reports\" is the user's own email)" },
        project: { type: "string", description: "Report project name" },
        completedSince: { type: "string", description: "ISO date (YYYY-MM-DD) to list reports moved to done since then" },
        updatedSince: { type: "string", description: "ISO date (YYYY-MM-DD) to list reports updated since then" },
      },
    },
  },
  {
    name: "find_similar_reports",
    description:
      "Check for semantically similar or duplicate existing bug reports and feature requests before creating a new one.",
    parameters: {
      type: "object",
      required: ["query"],
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "Short summary of the bug or feature to check" },
        type: { type: "string", enum: [...REPORT_TYPES] },
        project: { type: "string", description: "Optional report project name" },
      },
    },
  },
  {
    name: "get_report",
    description:
      "Read one report in full: title, status, priority, project, owners, needsInfo, target, timeline (when it entered each stage), overview body and every tab.",
    parameters: { type: "object", required: ["ref"], additionalProperties: false, properties: { ref: REF } },
  },
  {
    name: "create_report",
    description: "File a new bug report or feature request. It starts private (not on the public board).",
    parameters: {
      type: "object",
      required: ["type", "title"],
      additionalProperties: false,
      properties: {
        type: { type: "string", enum: [...REPORT_TYPES] },
        title: { type: "string", description: "Short title in sentence case" },
        body: { type: "string", description: "Overview in clean markdown" },
        project: { type: "string", description: "Existing report project name" },
        priority: { type: "string", enum: [...REPORT_PRIORITIES] },
        reporter: { type: "string", description: "Who reported it, if mentioned" },
        needsInfo: { type: "boolean", description: "True if waiting on more details from the reporter" },
        target: { type: "string", description: "Optional target window (e.g. This week, Next week, This month, Later)" },
      },
    },
  },
  {
    name: "update_report",
    description:
      "Change a report. Only send what changes. body with bodyMode \"append\" adds to the end of the overview; \"replace\" rewrites it, only when the user asks.",
    parameters: {
      type: "object",
      required: ["ref"],
      additionalProperties: false,
      properties: {
        ref: REF,
        title: { type: "string" },
        body: { type: "string", description: "Markdown for the overview (main page)" },
        bodyMode: { type: "string", enum: ["append", "replace"], description: "Default append" },
        status: { type: "string", enum: [...REPORT_STATUSES] },
        priority: { type: ["string", "null"], enum: [...REPORT_PRIORITIES, null] },
        project: {
          type: ["string", "null"],
          description: "Report project name: replaces the primary project and keeps the others. null removes the primary project.",
        },
        needsInfo: { type: "boolean", description: "True if waiting on more details from the reporter, false to clear" },
        target: {
          type: ["string", "null"],
          description: "Target pickup window (e.g. This week, Next week, This month, Later), or null to clear",
        },
        pinnedPage: {
          type: "string",
          description: "Tab to show first: a page id or exact tab title, or \"overview\" for the main page",
        },
        owners: {
          type: "array",
          items: { type: "string" },
          description: "Emails of the people who own it; replaces the list ([] clears it)",
        },
        private: { type: "boolean", enum: [true], description: "true takes it off the public board. It can't be made public here" },
      },
    },
  },
  {
    name: "add_report_comment",
    description:
      "Add a comment to a report's Overview or a specific markdown tab. Prefer this over add_report_page for status updates, small discussions, follow-ups, or attaching screenshots.",
    parameters: {
      type: "object",
      required: ["ref", "body"],
      additionalProperties: false,
      properties: {
        ref: REF,
        page: {
          type: "string",
          description: "Optional tab id or exact tab title to comment on; omit or use \"overview\" for the main Overview tab",
        },
        body: { type: "string", description: "Comment text in clean markdown (may include attached image markdown)" },
      },
    },
  },
  {
    name: "add_report_page",
    description:
      "Add a new markdown document tab to a report (for detailed specs, fix notes, or proof). For quick updates or discussion, use add_report_comment instead.",
    parameters: {
      type: "object",
      required: ["ref", "title", "body"],
      additionalProperties: false,
      properties: {
        ref: REF,
        title: { type: "string", description: "Tab name, at most 60 characters" },
        body: { type: "string", description: "Markdown" },
      },
    },
  },
  {
    name: "update_report_page",
    description:
      "Change an existing tab. mode \"append\" adds to the end (default); \"replace\" rewrites it, only when the user asks.",
    parameters: {
      type: "object",
      required: ["ref", "page"],
      additionalProperties: false,
      properties: {
        ref: REF,
        page: { type: "string", description: "Tab id or exact tab title" },
        body: { type: "string", description: "Markdown" },
        mode: { type: "string", enum: ["append", "replace"] },
        title: { type: "string", description: "New tab name, only if the user asks to rename it" },
        private: { type: "boolean", enum: [true], description: "true hides the tab from the public board. It can't be made public here" },
      },
    },
  },
];

export const REPORT_TOOL_NAMES = new Set(REPORT_TOOLS.map((t) => t.name));

/** One line per report for the prompt and search results. */
export function compactReport(r: Report, projects: ReportProject[]) {
  return {
    id: r.id,
    number: r.number,
    type: r.type,
    title: r.title,
    status: r.status,
    needsInfo: Boolean(r.needsInfo),
    target: r.target ?? null,
    project: projects.find((p) => p.id === r.projectId)?.name ?? null,
  };
}

/**
 * A report in full for the model. Bodies (overview first, then tabs) share
 * `budget` characters; anything past it is cut with a note saying so.
 */
export function fullReport(r: Report, projects: ReportProject[], budget = REPORT_BODY_BUDGET) {
  let left = budget;
  let cut = false;
  const take = (text: string) => {
    if (text.length <= left) {
      left -= text.length;
      return text;
    }
    cut = true;
    const part = text.slice(0, Math.max(0, left));
    left = 0;
    return `${part}\n[cut here: the rest is not shown]`;
  };
  const out = {
    ...compactReport(r, projects),
    priority: r.priority,
    owners: r.owners,
    hiddenFromPublic: r.hiddenFromPublic,
    createdAt: r.createdAt,
    timeline: r.timeline ?? [],
    pinnedPage: r.pinnedPageId ? (r.pages.find((p) => p.id === r.pinnedPageId)?.title ?? null) : "overview",
    body: take(r.body),
    pages: r.pages.map((p) => ({ id: p.id, title: p.title, isPublic: Boolean(p.isPublic), body: take(p.body) })),
    note: undefined as string | undefined,
  };
  if (cut) {
    out.note = `bodies were cut to ${budget} characters in total; never use "replace" on a cut body or tab, append instead`;
  }
  return out;
}

/** Joins an addition onto existing markdown with a blank line between. */
export function appendMarkdown(current: string, addition: string): string {
  const base = current.replace(/\s+$/, "");
  const add = addition.replace(/^\s+/, "");
  return base ? `${base}\n\n${add}` : add;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const fail = (message: string): ToolResult => ({ ok: false, output: { error: message } });
const zodFail = (issues: { path: PropertyKey[]; message: string }[]) =>
  fail(issues.map((i) => `${i.path.map(String).join(".")}: ${i.message}`).join("; "));

export type ReportToolEnv = Pick<Env, "DB" | "OWNER_EMAIL" | "ALLOWED_EMAILS" | "DEV_BYPASS_AUTH" | "APP_URL"> & {
  OPENAI_API_KEY?: string;
};

/**
 * Runs the report tools through ReportService, like the reports API does for
 * a token caller (byPerson false): it can't un-hide a report or make a tab
 * public, and `actor` ("assistant:<email>") is recorded and sent to webhooks.
 */
export function createReportToolExecutor(
  env: ReportToolEnv,
  actor: string,
  actions: AssistantAction[],
  /** Sends webhook events; swapped out by tests. */
  notify: (events: ReportEventDraft[]) => void = (events) => sendReportEvents(env as Env, events, actor),
  /** Optional Orbit user info for attributing comments cleanly. */
  actorUser?: { name?: string | null; email?: string | null }
) {
  const svc = new ReportService(env);
  let projects: ReportProject[] | null = null;
  const listProjects = async () => (projects ??= await svc.listProjects());

  const execute: ToolExecutor = async ({ name, args }) => {
    try {
      switch (name) {
        case "find_reports": {
          const query = str(args.query)?.toLowerCase();
          const type = str(args.type);
          const status = str(args.status);
          const needsInfo = typeof args.needsInfo === "boolean" ? args.needsInfo : undefined;
          const completedSince = str(args.completedSince);
          const updatedSince = str(args.updatedSince);
          const owner = str(args.owner);
          const project = str(args.project);
          if (!query && !type && !status && needsInfo === undefined && !completedSince && !updatedSince && !owner && !project) {
            return fail("query or at least one filter is required");
          }
          const [all, projs] = await Promise.all([
            svc.list({ type, status, needsInfo, completedSince, updatedSince, owner, project }),
            listProjects(),
          ]);
          if (!query) {
            return { ok: true, output: all.slice(0, 20).map((r) => compactReport(r, projs)) };
          }
          const number = query.replace(/^#/, "");
          const words = query.split(/\s+/).filter(Boolean);
          const scored = all
            .map((r) => {
              if (String(r.number) === number) return { r, score: 100 };
              const title = r.title.toLowerCase();
              const rest = [r.body, ...r.pages.flatMap((p) => [p.title, p.body])].join("\n").toLowerCase();
              const score = words.reduce((s, w) => s + (title.includes(w) ? 3 : 0) + (rest.includes(w) ? 1 : 0), 0);
              return { r, score };
            })
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score || b.r.updatedAt.localeCompare(a.r.updatedAt));
          return { ok: true, output: scored.slice(0, 15).map(({ r }) => compactReport(r, projs)) };
        }
        case "find_similar_reports": {
          const query = str(args.query);
          if (!query) return fail("query is required");
          const [matches, projs] = await Promise.all([
            svc.findSimilar({
              query,
              type: str(args.type),
              project: str(args.project),
              limit: 5,
            }),
            listProjects(),
          ]);
          return {
            ok: true,
            output: matches.map((m) => ({
              ...compactReport(m.report, projs),
              score: m.score,
              matchType: m.matchType,
              updatedAt: m.report.updatedAt,
              publicUrl: m.publicUrl,
            })),
          };
        }
        case "get_report": {
          const ref = str(args.ref);
          if (!ref) return fail("ref is required");
          const [report, projs, comments] = await Promise.all([svc.get(ref), listProjects(), svc.listComments(ref)]);
          return {
            ok: true,
            output: {
              ...fullReport(report, projs),
              comments: comments.slice(-30).map((c) => ({
                id: c.id,
                pageId: c.pageId,
                authorName: c.authorName,
                body: c.body.slice(0, 1000),
                createdAt: c.createdAt,
              })),
            },
          };
        }
        case "create_report": {
          const parsed = createReportSchema.safeParse({
            type: args.type,
            title: str(args.title),
            body: typeof args.body === "string" ? args.body.trim() : "",
            project: str(args.project) ?? null,
            priority: str(args.priority) ?? null,
            reporter: str(args.reporter) ?? null,
            needsInfo: typeof args.needsInfo === "boolean" ? args.needsInfo : undefined,
            target: str(args.target) ?? null,
            // Never published by the assistant: a person decides that in the app.
            hiddenFromPublic: true,
          });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const { report, events } = await svc.create(parsed.data, { actor, source: "assistant", byPerson: true });
          notify(events);
          actions.push({ type: "report_created", reportId: report.id, number: report.number, title: report.title });
          return { ok: true, output: compactReport(report, await listProjects()) };
        }
        case "update_report": {
          const ref = str(args.ref);
          if (!ref) return fail("ref is required");
          const current = await svc.get(ref);
          const patch: Record<string, unknown> = {};
          if (args.title !== undefined) patch.title = str(args.title);
          if (typeof args.body === "string" && args.body.trim()) {
            patch.body = args.bodyMode === "replace" ? args.body.trim() : appendMarkdown(current.body, args.body);
          }
          if (args.status !== undefined) patch.status = args.status;
          if (args.priority !== undefined) patch.priority = args.priority;
          if (args.project !== undefined) patch.project = args.project === null ? null : str(args.project);
          if (typeof args.needsInfo === "boolean") patch.needsInfo = args.needsInfo;
          if (args.target !== undefined) patch.target = args.target === null ? null : str(args.target) ?? null;
          if (args.pinnedPage !== undefined) {
            const pin = str(args.pinnedPage);
            patch.pinnedPageId = !pin || pin.toLowerCase() === "overview" ? null : pin;
          }
          if (Array.isArray(args.owners)) patch.owners = args.owners.map((e) => String(e).trim());
          // Private only: a person publishes in the app (ReportService refuses it for byPerson false too).
          if (args.private === false) return fail("The assistant can't make a report public. The user can switch it to public in the report.");
          if (args.private === true) patch.hiddenFromPublic = true;
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateReportSchema.safeParse(patch);
          if (!parsed.success) return zodFail(parsed.error.issues);
          // Only the fields above: hiddenFromPublic only ever true, never sortOrder.
          // Signed-in user via voice/command assistant may set target/needsInfo.
          const { report, events } = await svc.update(current.id, parsed.data, { byPerson: false, allowTarget: true });
          notify(events);
          actions.push({ type: "report_updated", reportId: report.id, number: report.number, title: report.title });
          return { ok: true, output: compactReport(report, await listProjects()) };
        }
        case "add_report_comment": {
          const ref = str(args.ref);
          if (!ref) return fail("ref is required");
          const parsed = createReportCommentSchema.safeParse({
            pageId: str(args.page) ?? null,
            body: typeof args.body === "string" ? args.body.trim() : "",
          });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const fallbackEmail = actor.startsWith("assistant:") ? actor.slice("assistant:".length) : null;
          const email = actorUser?.email ?? fallbackEmail;
          const name = actorUser?.name?.trim() || (email ? email.split("@")[0] ?? null : null);
          const { comment, report, events } = await svc.addComment(ref, parsed.data, { name, email });
          notify(events);
          actions.push({
            type: "report_comment_added",
            reportId: report.id,
            number: report.number,
            pageId: comment.pageId,
            commentId: comment.id,
            title: report.title,
          });
          return {
            ok: true,
            output: { reportNumber: report.number, comment: { id: comment.id, pageId: comment.pageId } },
          };
        }
        case "add_report_page": {
          const ref = str(args.ref);
          if (!ref) return fail("ref is required");
          const parsed = createReportPageSchema.safeParse({
            title: str(args.title),
            body: typeof args.body === "string" ? args.body.trim() : "",
          });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const { page, report, events } = await svc.addPage(ref, parsed.data, actor);
          notify(events);
          actions.push({
            type: "report_page_added",
            reportId: report.id,
            number: report.number,
            pageId: page.id,
            title: page.title,
          });
          return { ok: true, output: { reportNumber: report.number, page: { id: page.id, title: page.title } } };
        }
        case "update_report_page": {
          const ref = str(args.ref);
          const pageRef = str(args.page);
          if (!ref || !pageRef) return fail("ref and page are required");
          const current = await svc.get(ref);
          const page =
            current.pages.find((p) => p.id === pageRef) ??
            current.pages.find((p) => p.title.toLowerCase() === pageRef.toLowerCase());
          if (!page) {
            const titles = current.pages.map((p) => `"${p.title}"`).join(", ");
            return fail(`Report #${current.number} has no tab "${pageRef}".${titles ? ` Its tabs: ${titles}.` : " It has no tabs."}`);
          }
          const body = typeof args.body === "string" ? args.body : "";
          const patch: Record<string, unknown> = {};
          if (body.trim()) patch.body = args.mode === "replace" ? body.trim() : appendMarkdown(page.body, body);
          if (args.title !== undefined) patch.title = str(args.title);
          if (args.private === false) return fail("The assistant can't make a tab public. The user can switch it on in the report.");
          if (args.private === true) patch.isPublic = false;
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateReportPageSchema.safeParse(patch);
          if (!parsed.success) return zodFail(parsed.error.issues);
          // isPublic is only ever false here: the assistant can't publish a tab (byPerson false refuses true anyway).
          const { page: updated, report, events } = await svc.updatePage(
            current.id,
            page.id,
            {
              title: parsed.data.title,
              body: parsed.data.body,
              ...(parsed.data.isPublic === false ? { isPublic: false } : {}),
            },
            { byPerson: false }
          );
          notify(events);
          actions.push({
            type: "report_page_updated",
            reportId: report.id,
            number: report.number,
            pageId: updated.id,
            title: updated.title,
          });
          return { ok: true, output: { reportNumber: report.number, page: { id: updated.id, title: updated.title } } };
        }
        default:
          return fail(`Unknown tool: ${name}`);
      }
    } catch (err) {
      return fail(err instanceof Error ? err.message : "Tool failed");
    }
  };

  return { execute };
}
