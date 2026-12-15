import {
  REPORT_PRIORITIES,
  REPORT_STATUSES,
  REPORT_TYPES,
  createReportPageSchema,
  createReportSchema,
  updateReportPageSchema,
  updateReportSchema,
  type ReportProject,
} from "@orbit/shared";
import type { Env } from "../env";
import { ReportService, type ReportEventDraft, type TimelinedReport } from "../services/report-service";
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
    description: "Search bug reports and feature requests by words in the title, body or tabs, or by number.",
    parameters: {
      type: "object",
      required: ["query"],
      additionalProperties: false,
      properties: {
        query: { type: "string" },
        type: { type: "string", enum: [...REPORT_TYPES] },
      },
    },
  },
  {
    name: "get_report",
    description: "Read one report in full: title, status, priority, project, overview body and every tab.",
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
        project: { type: ["string", "null"], description: "Report project name, or null for none" },
        pinnedPage: {
          type: "string",
          description: "Tab to show first: a page id or exact tab title, or \"overview\" for the main page",
        },
      },
    },
  },
  {
    name: "add_report_page",
    description: "Add a new tab to a report, for example \"Team update, 16 Dec\" or \"Fix notes\".",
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
      required: ["ref", "page", "body"],
      additionalProperties: false,
      properties: {
        ref: REF,
        page: { type: "string", description: "Tab id or exact tab title" },
        body: { type: "string", description: "Markdown" },
        mode: { type: "string", enum: ["append", "replace"] },
        title: { type: "string", description: "New tab name, only if the user asks to rename it" },
      },
    },
  },
];

export const REPORT_TOOL_NAMES = new Set(REPORT_TOOLS.map((t) => t.name));

/** One line per report for the prompt and search results. */
export function compactReport(r: TimelinedReport, projects: ReportProject[]) {
  return {
    id: r.id,
    number: r.number,
    type: r.type,
    title: r.title,
    status: r.status,
    project: projects.find((p) => p.id === r.projectId)?.name ?? null,
  };
}

/**
 * A report in full for the model. Bodies (overview first, then tabs) share
 * `budget` characters; anything past it is cut with a note saying so.
 */
export function fullReport(r: TimelinedReport, projects: ReportProject[], budget = REPORT_BODY_BUDGET) {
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
    pinnedPage: r.pinnedPageId ? (r.pages.find((p) => p.id === r.pinnedPageId)?.title ?? null) : "overview",
    body: take(r.body),
    pages: r.pages.map((p) => ({ id: p.id, title: p.title, body: take(p.body) })),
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

export type ReportToolEnv = Pick<Env, "DB" | "OWNER_EMAIL" | "ALLOWED_EMAILS" | "DEV_BYPASS_AUTH" | "APP_URL">;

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
  notify: (events: ReportEventDraft[]) => void = (events) => sendReportEvents(env as Env, events, actor)
) {
  const svc = new ReportService(env);
  let projects: ReportProject[] | null = null;
  const listProjects = async () => (projects ??= await svc.listProjects());

  const execute: ToolExecutor = async ({ name, args }) => {
    try {
      switch (name) {
        case "find_reports": {
          const query = str(args.query)?.toLowerCase();
          if (!query) return fail("query is required");
          const type = str(args.type);
          const [all, projs] = await Promise.all([svc.list(type ? { type } : {}), listProjects()]);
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
        case "get_report": {
          const ref = str(args.ref);
          if (!ref) return fail("ref is required");
          return { ok: true, output: fullReport(await svc.get(ref), await listProjects()) };
        }
        case "create_report": {
          const parsed = createReportSchema.safeParse({
            type: args.type,
            title: str(args.title),
            body: typeof args.body === "string" ? args.body.trim() : "",
            project: str(args.project) ?? null,
            priority: str(args.priority) ?? null,
            // Never published by the assistant: a person decides that in the app.
            hiddenFromPublic: true,
          });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const { report, events } = await svc.create(parsed.data, { actor, source: "assistant" });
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
          if (args.pinnedPage !== undefined) {
            const pin = str(args.pinnedPage);
            patch.pinnedPageId = !pin || pin.toLowerCase() === "overview" ? null : pin;
          }
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateReportSchema.safeParse(patch);
          if (!parsed.success) return zodFail(parsed.error.issues);
          // Only the fields above: never hiddenFromPublic, owners or sortOrder.
          const { report, events } = await svc.update(current.id, parsed.data, { byPerson: false });
          notify(events);
          actions.push({ type: "report_updated", reportId: report.id, number: report.number, title: report.title });
          return { ok: true, output: compactReport(report, await listProjects()) };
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
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateReportPageSchema.safeParse(patch);
          if (!parsed.success) return zodFail(parsed.error.issues);
          // isPublic is never passed: the assistant can't publish a tab.
          const { page: updated, report, events } = await svc.updatePage(
            current.id,
            page.id,
            { title: parsed.data.title, body: parsed.data.body },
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
