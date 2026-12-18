import {
  REPORT_PRIORITIES,
  REPORT_STATUSES,
  REPORT_TYPES,
  createReportCommentSchema,
  createReportPageSchema,
  createReportProjectSchema,
  createReportSchema,
  createReportTeamSchema,
  reportProjectIds,
  reportTeamIds,
  updateReportCommentSchema,
  updateReportPageSchema,
  updateReportProjectSchema,
  updateReportSchema,
  updateReportTeamSchema,
  type Report,
  type ReportProject,
  type ReportTeam,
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
 * The assistant acts for the signed-in user: new reports start private unless
 * the user explicitly asks to publish them; publishing a report project and
 * managing teams remain owner-only, matching the reports API.
 */
export const REPORT_TOOLS: ToolSpec[] = [
  {
    name: "find_reports",
    description:
      "Search or filter bug reports and feature requests by keywords, number, status, owner, project, team, reporter, needsInfo flag, or completion/update date.",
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
        team: { type: "string", description: "Report team name" },
        reporter: { type: "string", description: "Who reported it" },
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
      "Read one report in full: title, status, priority, projects, teams, owners, reporter, visibility, needsInfo, target, timeline, overview body, every tab, and recent comments.",
    parameters: { type: "object", required: ["ref"], additionalProperties: false, properties: { ref: REF } },
  },
  {
    name: "create_report",
    description:
      "File a new bug report or feature request. Starts private (public: false) unless the user explicitly asks to make it public/publish it.",
    parameters: {
      type: "object",
      required: ["type", "title"],
      additionalProperties: false,
      properties: {
        type: { type: "string", enum: [...REPORT_TYPES] },
        title: { type: "string", description: "Short title in sentence case" },
        body: { type: "string", description: "Overview in clean markdown" },
        status: { type: "string", enum: [...REPORT_STATUSES], description: "Default new" },
        project: { type: "string", description: "Single primary report project name" },
        projects: {
          type: "array",
          items: { type: "string" },
          description: "All report project names to tag (first is primary). Use when a report spans multiple projects.",
        },
        teams: { type: "array", items: { type: "string" }, description: "Report team names to tag" },
        owners: { type: "array", items: { type: "string" }, description: "Owner emails from the people list" },
        priority: { type: "string", enum: [...REPORT_PRIORITIES] },
        reporter: { type: "string", description: "Who reported it, if mentioned" },
        needsInfo: { type: "boolean", description: "True if waiting on more details from the reporter" },
        target: { type: "string", description: "Optional target window (e.g. This week, Next week, This month, Later)" },
        public: {
          type: "boolean",
          description: "true publishes it on the public board (if in a public project); default false (private). Only set true when explicitly asked.",
        },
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
        type: { type: "string", enum: [...REPORT_TYPES], description: "Switch between bug and feature" },
        title: { type: "string" },
        body: { type: "string", description: "Markdown for the overview (main page)" },
        bodyMode: { type: "string", enum: ["append", "replace"], description: "Default append" },
        status: { type: "string", enum: [...REPORT_STATUSES] },
        priority: { type: ["string", "null"], enum: [...REPORT_PRIORITIES, null] },
        project: {
          type: ["string", "null"],
          description: "Report project name: replaces the primary project and keeps the others. null removes the primary project.",
        },
        projects: {
          type: "array",
          items: { type: "string" },
          description: "Exact list of report project names (first is primary; [] clears all projects). Keeps/adds multiple projects.",
        },
        teams: {
          type: "array",
          items: { type: "string" },
          description: "Exact list of report team names ([] clears all teams).",
        },
        reporter: { type: ["string", "null"], description: "Who reported it, or null to clear" },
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
        public: {
          type: "boolean",
          description: "true publishes the report on the public board (when in a public project); false hides it. Only set true when explicitly asked.",
        },
      },
    },
  },
  {
    name: "delete_report",
    description: "Permanently delete a bug report or feature request. Only when the user explicitly asks to delete it.",
    parameters: {
      type: "object",
      required: ["ref"],
      additionalProperties: false,
      properties: { ref: REF },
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
    name: "update_report_comment",
    description: "Edit the body of an existing comment on a report (read comment ids with get_report first).",
    parameters: {
      type: "object",
      required: ["ref", "commentId", "body"],
      additionalProperties: false,
      properties: {
        ref: REF,
        commentId: { type: "string", description: "Comment id from get_report" },
        body: { type: "string", description: "Replacement markdown body" },
      },
    },
  },
  {
    name: "delete_report_comment",
    description: "Delete a comment on a report (read comment ids with get_report first). Only when explicitly asked.",
    parameters: {
      type: "object",
      required: ["ref", "commentId"],
      additionalProperties: false,
      properties: {
        ref: REF,
        commentId: { type: "string", description: "Comment id from get_report" },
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
      "Change an existing tab on a report. mode \"append\" adds to the end (default); \"replace\" rewrites it, only when the user asks.",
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
        public: {
          type: "boolean",
          description: "true shows the tab on the public board; false hides it. Only set true when explicitly asked.",
        },
      },
    },
  },
  {
    name: "delete_report_page",
    description: "Delete a markdown tab from a report. Only when the user explicitly asks.",
    parameters: {
      type: "object",
      required: ["ref", "page"],
      additionalProperties: false,
      properties: {
        ref: REF,
        page: { type: "string", description: "Tab id or exact tab title" },
      },
    },
  },
  {
    name: "manage_report_project",
    description:
      "Create, rename, recolor, publish/unpublish, or delete a report project (used for Bug Reports, Feature Requests and the Roadmap). Changing isPublic is owner-only.",
    parameters: {
      type: "object",
      required: ["action"],
      additionalProperties: false,
      properties: {
        action: { type: "string", enum: ["create", "update", "delete"] },
        project: { type: "string", description: "Existing report project name or id (for update or delete)" },
        name: { type: "string", description: "Project name (for create or rename)" },
        color: { type: "string", description: "Optional hex color like #FF6B00" },
        isPublic: {
          type: "boolean",
          description: "true publishes the project on In the Works; false makes it private (owner-only; only set true when explicitly asked)",
        },
      },
    },
  },
  {
    name: "manage_report_team",
    description:
      "Create, update (rename, recolor, set members), or delete a team for bug reports and feature requests. Owner-only.",
    parameters: {
      type: "object",
      required: ["action"],
      additionalProperties: false,
      properties: {
        action: { type: "string", enum: ["create", "update", "delete"] },
        team: { type: "string", description: "Existing team name or id (for update or delete)" },
        name: { type: "string", description: "Team name (for create or rename)" },
        color: { type: "string", description: "Optional hex color" },
        members: {
          type: "array",
          items: { type: "string" },
          description: "Orbit user emails on the team (replaces member list on update)",
        },
      },
    },
  },
];

export const REPORT_TOOL_NAMES = new Set(REPORT_TOOLS.map((t) => t.name));

/** One line per report for the prompt and search results. */
export function compactReport(r: Report, projects: ReportProject[], teams: ReportTeam[] = []) {
  const projectNames = reportProjectIds(r)
    .map((id) => projects.find((p) => p.id === id)?.name)
    .filter((n): n is string => Boolean(n));
  const teamNames = reportTeamIds(r)
    .map((id) => teams.find((t) => t.id === id)?.name)
    .filter((n): n is string => Boolean(n));
  return {
    id: r.id,
    number: r.number,
    type: r.type,
    title: r.title,
    status: r.status,
    needsInfo: Boolean(r.needsInfo),
    target: r.target ?? null,
    project: projectNames[0] ?? null,
    ...(projectNames.length > 1 ? { projects: projectNames } : {}),
    ...(teamNames.length > 0 ? { teams: teamNames } : {}),
  };
}

/**
 * A report in full for the model. Bodies (overview first, then tabs) share
 * `budget` characters; anything past it is cut with a note saying so.
 */
export function fullReport(r: Report, projects: ReportProject[], budget = REPORT_BODY_BUDGET, teams: ReportTeam[] = []) {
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
    ...compactReport(r, projects, teams),
    priority: r.priority,
    owners: r.owners,
    reporter: r.reporter ?? null,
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
 * Runs the report tools through ReportService on behalf of the signed-in Orbit user.
 * `actor` ("assistant:<email>") is recorded and sent to webhooks.
 * Publishing report projects and managing teams are restricted to the owner account.
 */
export function createReportToolExecutor(
  env: ReportToolEnv,
  actor: string,
  actions: AssistantAction[],
  /** Sends webhook events; swapped out by tests. */
  notify: (events: ReportEventDraft[]) => void = (events) => sendReportEvents(env as Env, events, actor),
  /** Optional Orbit user info for attributing comments and checking owner-only actions. */
  actorUser?: { name?: string | null; email?: string | null; isOwner?: boolean }
) {
  const svc = new ReportService(env);
  let projects: ReportProject[] | null = null;
  let teams: ReportTeam[] | null = null;
  const listProjects = async (fresh = false) => (projects = fresh || !projects ? await svc.listProjects() : projects);
  const listTeams = async (fresh = false) => (teams = fresh || !teams ? await svc.listTeams() : teams);
  const isOwner = Boolean(actorUser?.isOwner);

  const strArray = (v: unknown) =>
    Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : undefined;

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
          const team = str(args.team);
          const reporter = str(args.reporter);
          if (!query && !type && !status && needsInfo === undefined && !completedSince && !updatedSince && !owner && !project && !team && !reporter) {
            return fail("query or at least one filter is required");
          }
          const [all, projs, tms] = await Promise.all([
            svc.list({ type, status, needsInfo, completedSince, updatedSince, owner, project, team, reporter }),
            listProjects(),
            listTeams(),
          ]);
          if (!query) {
            return { ok: true, output: all.slice(0, 20).map((r) => compactReport(r, projs, tms)) };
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
          return { ok: true, output: scored.slice(0, 15).map(({ r }) => compactReport(r, projs, tms)) };
        }
        case "find_similar_reports": {
          const query = str(args.query);
          if (!query) return fail("query is required");
          const [matches, projs, tms] = await Promise.all([
            svc.findSimilar({
              query,
              type: str(args.type),
              project: str(args.project),
              limit: 5,
            }),
            listProjects(),
            listTeams(),
          ]);
          return {
            ok: true,
            output: matches.map((m) => ({
              ...compactReport(m.report, projs, tms),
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
          const [report, projs, tms, comments] = await Promise.all([
            svc.get(ref),
            listProjects(),
            listTeams(),
            svc.listComments(ref),
          ]);
          return {
            ok: true,
            output: {
              ...fullReport(report, projs, REPORT_BODY_BUDGET, tms),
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
          const projectsArg = strArray(args.projects);
          const teamsArg = strArray(args.teams);
          const ownersArg = strArray(args.owners);
          const makePublic = args.public === true;
          const parsed = createReportSchema.safeParse({
            type: args.type,
            title: str(args.title),
            body: typeof args.body === "string" ? args.body.trim() : "",
            ...(args.status !== undefined ? { status: args.status } : {}),
            ...(projectsArg?.length ? { projects: projectsArg } : {}),
            ...(str(args.project) ? { project: str(args.project) } : !projectsArg?.length ? { project: null } : {}),
            ...(teamsArg?.length ? { teams: teamsArg } : {}),
            ...(ownersArg?.length ? { owners: ownersArg } : {}),
            priority: str(args.priority) ?? null,
            reporter: str(args.reporter) ?? null,
            needsInfo: typeof args.needsInfo === "boolean" ? args.needsInfo : undefined,
            target: str(args.target) ?? null,
            // Starts private unless the user explicitly asked to make it public.
            hiddenFromPublic: !makePublic,
          });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const { report, events } = await svc.create(parsed.data, { actor, source: "assistant", byPerson: true });
          notify(events);
          actions.push({ type: "report_created", reportId: report.id, number: report.number, title: report.title });
          const [projs, tms] = await Promise.all([listProjects(), listTeams()]);
          return { ok: true, output: compactReport(report, projs, tms) };
        }
        case "update_report": {
          const ref = str(args.ref);
          if (!ref) return fail("ref is required");
          const current = await svc.get(ref);
          const patch: Record<string, unknown> = {};
          if (args.type !== undefined) patch.type = args.type;
          if (args.title !== undefined) patch.title = str(args.title);
          if (typeof args.body === "string" && args.body.trim()) {
            patch.body = args.bodyMode === "replace" ? args.body.trim() : appendMarkdown(current.body, args.body);
          }
          if (args.status !== undefined) patch.status = args.status;
          if (args.priority !== undefined) patch.priority = args.priority;
          if (args.projects !== undefined) {
            patch.projects = Array.isArray(args.projects) ? args.projects.map((p) => String(p).trim()).filter(Boolean) : [];
          } else if (args.project !== undefined) {
            patch.project = args.project === null ? null : str(args.project);
          }
          if (args.teams !== undefined) {
            patch.teams = Array.isArray(args.teams) ? args.teams.map((t) => String(t).trim()).filter(Boolean) : [];
          }
          if (args.reporter !== undefined) patch.reporter = args.reporter === null ? null : str(args.reporter) ?? null;
          if (typeof args.needsInfo === "boolean") patch.needsInfo = args.needsInfo;
          if (args.target !== undefined) patch.target = args.target === null ? null : str(args.target) ?? null;
          if (args.pinnedPage !== undefined) {
            const pin = str(args.pinnedPage);
            patch.pinnedPageId = !pin || pin.toLowerCase() === "overview" ? null : pin;
          }
          if (Array.isArray(args.owners)) patch.owners = args.owners.map((e) => String(e).trim()).filter(Boolean);
          if (typeof args.public === "boolean") patch.hiddenFromPublic = !args.public;
          else if (typeof args.private === "boolean") patch.hiddenFromPublic = args.private;
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateReportSchema.safeParse(patch);
          if (!parsed.success) return zodFail(parsed.error.issues);
          const { report, events } = await svc.update(current.id, parsed.data, { byPerson: true, allowTarget: true });
          notify(events);
          actions.push({ type: "report_updated", reportId: report.id, number: report.number, title: report.title });
          const [projs, tms] = await Promise.all([listProjects(), listTeams()]);
          return { ok: true, output: compactReport(report, projs, tms) };
        }
        case "delete_report": {
          const ref = str(args.ref);
          if (!ref) return fail("ref is required");
          const { report, events } = await svc.remove(ref);
          notify(events);
          actions.push({ type: "report_deleted", reportId: report.id, number: report.number, title: report.title });
          return { ok: true, output: { deleted: true, number: report.number, title: report.title } };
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
        case "update_report_comment": {
          const ref = str(args.ref);
          const commentId = str(args.commentId);
          if (!ref || !commentId) return fail("ref and commentId are required");
          const parsed = updateReportCommentSchema.safeParse({ body: typeof args.body === "string" ? args.body.trim() : "" });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const { comment, report, events } = await svc.updateComment(ref, commentId, parsed.data.body);
          notify(events);
          actions.push({
            type: "report_comment_updated",
            reportId: report.id,
            number: report.number,
            pageId: comment.pageId,
            commentId: comment.id,
            title: report.title,
          });
          return { ok: true, output: { reportNumber: report.number, comment: { id: comment.id, pageId: comment.pageId } } };
        }
        case "delete_report_comment": {
          const ref = str(args.ref);
          const commentId = str(args.commentId);
          if (!ref || !commentId) return fail("ref and commentId are required");
          const { report, events } = await svc.deleteComment(ref, commentId);
          notify(events);
          actions.push({
            type: "report_comment_deleted",
            reportId: report.id,
            number: report.number,
            commentId,
            title: report.title,
          });
          return { ok: true, output: { reportNumber: report.number, deletedCommentId: commentId } };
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
          if (typeof args.public === "boolean") patch.isPublic = args.public;
          else if (typeof args.private === "boolean") patch.isPublic = !args.private;
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateReportPageSchema.safeParse(patch);
          if (!parsed.success) return zodFail(parsed.error.issues);
          const { page: updated, report, events } = await svc.updatePage(
            current.id,
            page.id,
            {
              title: parsed.data.title,
              body: parsed.data.body,
              ...(parsed.data.isPublic !== undefined ? { isPublic: parsed.data.isPublic } : {}),
            },
            { byPerson: true }
          );
          notify(events);
          actions.push({
            type: "report_page_updated",
            reportId: report.id,
            number: report.number,
            pageId: updated.id,
            title: updated.title,
          });
          return { ok: true, output: { reportNumber: report.number, page: { id: updated.id, title: updated.title, isPublic: updated.isPublic } } };
        }
        case "delete_report_page": {
          const ref = str(args.ref);
          const pageRef = str(args.page);
          if (!ref || !pageRef) return fail("ref and page are required");
          const before = await svc.get(ref);
          const page =
            before.pages.find((p) => p.id === pageRef) ??
            before.pages.find((p) => p.title.toLowerCase() === pageRef.toLowerCase());
          if (!page) {
            const titles = before.pages.map((p) => `"${p.title}"`).join(", ");
            return fail(`Report #${before.number} has no tab "${pageRef}".${titles ? ` Its tabs: ${titles}.` : " It has no tabs."}`);
          }
          const { report, events } = await svc.deletePage(before.id, page.id);
          notify(events);
          actions.push({
            type: "report_page_deleted",
            reportId: report.id,
            number: report.number,
            pageId: page.id,
            title: page.title,
          });
          return { ok: true, output: { reportNumber: report.number, deletedTab: page.title } };
        }
        case "manage_report_project": {
          const action = str(args.action);
          if (action === "create") {
            const parsed = createReportProjectSchema.safeParse({
              name: str(args.name),
              ...(args.color !== undefined ? { color: str(args.color) } : {}),
              ...(typeof args.isPublic === "boolean" ? { isPublic: args.isPublic } : {}),
            });
            if (!parsed.success) return zodFail(parsed.error.issues);
            if (parsed.data.isPublic && !isOwner) {
              return fail("Only the owner account can create a public report project.");
            }
            const created = await svc.createProject(parsed.data);
            await listProjects(true);
            actions.push({ type: "report_project_changed", reportId: "", number: 0, title: created.name });
            return { ok: true, output: { id: created.id, name: created.name, color: created.color, isPublic: created.isPublic } };
          }
          const ref = str(args.project);
          if (!ref) return fail("project is required");
          const all = await listProjects(true);
          const match = all.find((p) => p.id === ref || p.name.toLowerCase() === ref.toLowerCase());
          if (!match) return fail(`No report project named "${ref}".`);
          if (action === "update") {
            const parsed = updateReportProjectSchema.safeParse({
              ...(args.name !== undefined ? { name: str(args.name) } : {}),
              ...(args.color !== undefined ? { color: str(args.color) } : {}),
              ...(typeof args.isPublic === "boolean" ? { isPublic: args.isPublic } : {}),
            });
            if (!parsed.success) return zodFail(parsed.error.issues);
            if (parsed.data.name === undefined && parsed.data.color === undefined && parsed.data.isPublic === undefined) {
              return fail("Nothing to change");
            }
            if (parsed.data.isPublic !== undefined && parsed.data.isPublic !== match.isPublic && !isOwner) {
              return fail("Only the owner account can publish or unpublish a report project.");
            }
            const updated = await svc.updateProject(match.id, parsed.data);
            await listProjects(true);
            actions.push({ type: "report_project_changed", reportId: "", number: 0, title: updated.name });
            return { ok: true, output: { id: updated.id, name: updated.name, color: updated.color, isPublic: updated.isPublic } };
          }
          if (action === "delete") {
            await svc.deleteProject(match.id);
            await listProjects(true);
            actions.push({ type: "report_project_changed", reportId: "", number: 0, title: match.name });
            return { ok: true, output: { deleted: match.name } };
          }
          return fail("action must be create, update, or delete");
        }
        case "manage_report_team": {
          if (!isOwner) return fail("Only the owner account can create, edit or delete teams.");
          const action = str(args.action);
          if (action === "create") {
            const parsed = createReportTeamSchema.safeParse({
              name: str(args.name),
              ...(args.color !== undefined ? { color: str(args.color) } : {}),
              ...(Array.isArray(args.members) ? { members: strArray(args.members) } : {}),
            });
            if (!parsed.success) return zodFail(parsed.error.issues);
            const created = await svc.createTeam(parsed.data);
            await listTeams(true);
            actions.push({ type: "report_team_changed", reportId: "", number: 0, title: created.name });
            return { ok: true, output: { id: created.id, name: created.name, color: created.color, members: created.members } };
          }
          const ref = str(args.team);
          if (!ref) return fail("team is required");
          const all = await listTeams(true);
          const match = all.find((t) => t.id === ref || t.name.toLowerCase() === ref.toLowerCase());
          if (!match) return fail(`No team named "${ref}".`);
          if (action === "update") {
            const parsed = updateReportTeamSchema.safeParse({
              ...(args.name !== undefined ? { name: str(args.name) } : {}),
              ...(args.color !== undefined ? { color: str(args.color) } : {}),
              ...(Array.isArray(args.members) ? { members: strArray(args.members) } : {}),
            });
            if (!parsed.success) return zodFail(parsed.error.issues);
            if (parsed.data.name === undefined && parsed.data.color === undefined && parsed.data.members === undefined) {
              return fail("Nothing to change");
            }
            const updated = await svc.updateTeam(match.id, parsed.data);
            await listTeams(true);
            actions.push({ type: "report_team_changed", reportId: "", number: 0, title: updated.name });
            return { ok: true, output: { id: updated.id, name: updated.name, color: updated.color, members: updated.members } };
          }
          if (action === "delete") {
            await svc.deleteTeam(match.id);
            await listTeams(true);
            actions.push({ type: "report_team_changed", reportId: "", number: 0, title: match.name });
            return { ok: true, output: { deleted: match.name } };
          }
          return fail("action must be create, update, or delete");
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
