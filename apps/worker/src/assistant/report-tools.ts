import {
  REPORT_PRIORITIES,
  REPORT_STATUSES,
  REPORT_TYPES,
  TEAM_BOARD_MODES,
  createReportCommentSchema,
  createReportPageSchema,
  createReportProjectSchema,
  createReportSchema,
  createReportTeamSchema,
  updateReportPageSchema,
  updateReportProjectSchema,
  updateReportSchema,
  updateReportTeamSchema,
  type Report,
  type ReportProject,
  type ReportTeam,
} from "@orbit/shared";
import type { Env } from "../env";
import { isSuperAdminEmail } from "../accounts";
import { ReportService, type ReportEventDraft } from "../services/report-service";
import type { VisibilityViewer } from "../services/report-visibility";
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
      "Search or filter work items, bug reports, and feature requests by keywords, number, type (bug/feature/task), status, team, owner, project, needsInfo flag, or completion/update date.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "Optional keywords or item number (#24)" },
        type: { type: "string", enum: [...REPORT_TYPES], description: "bug, feature, or task (work item)" },
        status: { type: "string", enum: [...REPORT_STATUSES] },
        needsInfo: { type: "boolean", description: "Filter items waiting on reporter info" },
        owner: { type: "string", description: "Owner email (\"my items\" / \"my reports\" is the user's own email)" },
        project: { type: "string", description: "Report project name or id" },
        team: { type: "string", description: "Team name, slug, id, or \"none\" for untagged items" },
        completedSince: { type: "string", description: "ISO date (YYYY-MM-DD) to list items moved to done since then" },
        updatedSince: { type: "string", description: "ISO date (YYYY-MM-DD) to list items updated since then" },
      },
    },
  },
  {
    name: "find_similar_reports",
    description:
      "Check for semantically similar or duplicate existing work items, bug reports, and feature requests before creating a new one.",
    parameters: {
      type: "object",
      required: ["query"],
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "Short summary of the bug, feature, or work item to check" },
        type: { type: "string", enum: [...REPORT_TYPES] },
        project: { type: "string", description: "Optional project name" },
      },
    },
  },
  {
    name: "get_report",
    description:
      "Read one work item, bug report, or feature request in full: title, type, status, priority, teams, projects, owners, needsInfo, target, timeline, overview body, every tab, and recent comments.",
    parameters: { type: "object", required: ["ref"], additionalProperties: false, properties: { ref: REF } },
  },
  {
    name: "create_report",
    description:
      "Create a new team work item (type \"task\"), bug report (\"bug\"), or feature request (\"feature\"). Starts private (hiddenFromPublic: true).",
    parameters: {
      type: "object",
      required: ["type", "title"],
      additionalProperties: false,
      properties: {
        type: { type: "string", enum: [...REPORT_TYPES], description: "bug, feature, or task (general team work item)" },
        title: { type: "string", description: "Short title in sentence case" },
        body: { type: "string", description: "Overview in clean markdown" },
        project: { type: "string", description: "Primary project name or id" },
        projects: { type: "array", items: { type: "string" }, description: "Project names or ids (first is primary)" },
        teams: { type: "array", items: { type: "string" }, description: "Team names, slugs, or ids (e.g. [\"Engineering\"], [\"Marketing\"])" },
        owners: { type: "array", items: { type: "string" }, description: "Owner emails from the people list" },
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
      "Change a work item, bug report, or feature request. Only send what changes. body with bodyMode \"append\" adds to the end of the overview; \"replace\" rewrites it, only when the user asks.",
    parameters: {
      type: "object",
      required: ["ref"],
      additionalProperties: false,
      properties: {
        ref: REF,
        type: { type: "string", enum: [...REPORT_TYPES] },
        title: { type: "string" },
        body: { type: "string", description: "Markdown for the overview (main page)" },
        bodyMode: { type: "string", enum: ["append", "replace"], description: "Default append" },
        status: { type: "string", enum: [...REPORT_STATUSES] },
        priority: { type: ["string", "null"], enum: [...REPORT_PRIORITIES, null] },
        project: {
          type: ["string", "null"],
          description: "Project name or id: replaces the primary project and keeps the others. null removes the primary project.",
        },
        projects: {
          type: "array",
          items: { type: "string" },
          description: "Exact list of project names or ids ([] clears all projects)",
        },
        teams: {
          type: "array",
          items: { type: "string" },
          description: "Exact list of team names, slugs, or ids ([] clears teams)",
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
    name: "bulk_update_reports",
    description:
      "Apply the same change (status, priority, type, teams, project, owners, needsInfo, or target) to multiple work items / reports in one call. Use when the user asks to move, assign, or retag several items at once.",
    parameters: {
      type: "object",
      required: ["refs"],
      additionalProperties: false,
      properties: {
        refs: { type: "array", items: { type: "string" }, description: "Report numbers or ids (e.g. [\"#5\", \"#8\", \"#12\"])" },
        type: { type: "string", enum: [...REPORT_TYPES] },
        status: { type: "string", enum: [...REPORT_STATUSES] },
        priority: { type: ["string", "null"], enum: [...REPORT_PRIORITIES, null] },
        project: { type: ["string", "null"], description: "Project name/id (replaces primary), or null to remove primary" },
        projects: { type: "array", items: { type: "string" }, description: "Exact list of projects" },
        teams: { type: "array", items: { type: "string" }, description: "Exact list of teams" },
        owners: { type: "array", items: { type: "string" }, description: "Exact list of owner emails" },
        needsInfo: { type: "boolean" },
        target: { type: ["string", "null"] },
      },
    },
  },
  {
    name: "list_teams",
    description: "List all teams visible to the user, including slug, boardMode (engineering/general/all), isPublic, and members.",
    parameters: { type: "object", additionalProperties: false, properties: {} },
  },
  {
    name: "create_team",
    description: "Create a new team workspace (super admin only). Use boardMode \"engineering\" for bug/feature teams, \"general\" for Marketing/Sourcing/Ops work boards, or \"all\".",
    parameters: {
      type: "object",
      required: ["name"],
      additionalProperties: false,
      properties: {
        name: { type: "string", description: "Team display name, e.g. \"Engineering\", \"Marketing\", \"Sourcing\"" },
        slug: { type: "string", description: "Optional URL slug (lowercase letters, numbers, hyphens); auto-generated if omitted" },
        boardMode: { type: "string", enum: [...TEAM_BOARD_MODES], description: "engineering, general (default), or all" },
        color: { type: "string", description: "Optional hex color like #3B82F6" },
        isPublic: { type: "boolean", description: "When true, non-hidden team items are visible cross-team and on /board" },
        members: { type: "array", items: { type: "string" }, description: "Orbit user emails" },
      },
    },
  },
  {
    name: "update_team",
    description:
      "Update a team workspace (super admin only): rename, change boardMode, toggle isPublic, or add/remove/replace members.",
    parameters: {
      type: "object",
      required: ["team"],
      additionalProperties: false,
      properties: {
        team: { type: "string", description: "Existing team id, slug, or name" },
        name: { type: "string" },
        slug: { type: "string" },
        boardMode: { type: "string", enum: [...TEAM_BOARD_MODES] },
        color: { type: "string" },
        isPublic: { type: "boolean", description: "True makes non-hidden items visible cross-team and on /board; false keeps team private" },
        members: { type: "array", items: { type: "string" }, description: "Replaces the entire member email list" },
        addMembers: { type: "array", items: { type: "string" }, description: "Emails to add to existing members" },
        removeMembers: { type: "array", items: { type: "string" }, description: "Emails to remove from existing members" },
      },
    },
  },
  {
    name: "list_report_projects",
    description: "List all projects visible to the user (with owning team and public status).",
    parameters: { type: "object", additionalProperties: false, properties: {} },
  },
  {
    name: "create_report_project",
    description: "Create a new product/team project, optionally linked to a team.",
    parameters: {
      type: "object",
      required: ["name"],
      additionalProperties: false,
      properties: {
        name: { type: "string", description: "Project name" },
        team: { type: ["string", "null"], description: "Owning team name, slug, or id (optional)" },
        color: { type: "string", description: "Optional hex color" },
        isPublic: { type: "boolean", description: "Super admin only: show on /board" },
      },
    },
  },
  {
    name: "update_report_project",
    description: "Update a project: rename, link/unlink to a team, change color, or (super admin only) toggle isPublic.",
    parameters: {
      type: "object",
      required: ["project"],
      additionalProperties: false,
      properties: {
        project: { type: "string", description: "Existing project id or name" },
        name: { type: "string" },
        team: { type: ["string", "null"], description: "Owning team name, slug, or id, or null to make it shared/unassigned" },
        color: { type: "string" },
        isPublic: { type: "boolean", description: "Super admin only" },
      },
    },
  },
  {
    name: "add_report_comment",
    description:
      "Add a comment to a report or work item's Overview or a specific markdown tab. Prefer this over add_report_page for status updates, small discussions, follow-ups, or attaching screenshots.",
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
      "Add a new markdown document tab to a report or work item (for detailed specs, fix notes, or proof). For quick updates or discussion, use add_report_comment instead.",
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
export function compactReport(r: Report, projects: ReportProject[], teams: ReportTeam[] = []) {
  const teamNames = r.teamIds
    .map((tid) => teams.find((t) => t.id === tid)?.name)
    .filter((n): n is string => Boolean(n));
  return {
    id: r.id,
    number: r.number,
    type: r.type,
    title: r.title,
    status: r.status,
    needsInfo: Boolean(r.needsInfo),
    target: r.target ?? null,
    project: projects.find((p) => p.id === r.projectId)?.name ?? null,
    ...(teamNames.length > 0 ? { teams: teamNames } : {}),
  };
}

/**
 * A report in full for the model. Bodies (overview first, then tabs) share
 * `budget` characters; anything past it is cut with a note saying so.
 */
export function fullReport(r: Report, projects: ReportProject[], teams: ReportTeam[] = [], budget = REPORT_BODY_BUDGET) {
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
    projects: r.projectIds.map((pid) => projects.find((p) => p.id === pid)?.name).filter((n): n is string => Boolean(n)),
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

export type ReportToolEnv = Pick<Env, "DB" | "OWNER_EMAIL" | "SUPER_ADMIN_EMAILS" | "ALLOWED_EMAILS" | "DEV_BYPASS_AUTH" | "APP_URL"> & {
  OPENAI_API_KEY?: string;
};

/**
 * Runs the report & multi-team tools through ReportService, visibility-scoped
 * to the signed-in user. Super admins can manage teams and projects too.
 */
export function createReportToolExecutor(
  env: ReportToolEnv,
  actor: string,
  actions: AssistantAction[],
  /** Sends webhook events; swapped out by tests. */
  notify: (events: ReportEventDraft[]) => void = (events) => sendReportEvents(env as Env, events, actor),
  /** Optional Orbit user info for visibility scoping and comment attribution. */
  actorUser?: { name?: string | null; email?: string | null; isSuperAdmin?: boolean }
) {
  const svc = new ReportService(env);
  const fallbackEmail = actor.startsWith("assistant:") ? actor.slice("assistant:".length) : null;
  const resolvedEmail = (actorUser?.email ?? fallbackEmail)?.trim().toLowerCase() || null;
  const isSuperAdmin = actorUser?.isSuperAdmin ?? isSuperAdminEmail(env, resolvedEmail);
  const viewer: VisibilityViewer = { email: resolvedEmail, isSuperAdmin };

  let projects: ReportProject[] | null = null;
  let teams: ReportTeam[] | null = null;
  const listProjects = async (refresh = false) => (refresh || !projects ? (projects = await svc.listProjects(viewer)) : projects);
  const listTeams = async (refresh = false) => (refresh || !teams ? (teams = await svc.listTeams(viewer)) : teams);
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
          if (!query && !type && !status && needsInfo === undefined && !completedSince && !updatedSince && !owner && !project && !team) {
            return fail("query or at least one filter is required");
          }
          const [all, projs, tms] = await Promise.all([
            svc.list({ type, status, needsInfo, completedSince, updatedSince, owner, project, team }, viewer),
            listProjects(),
            listTeams(),
          ]);
          if (!query) {
            return { ok: true, output: all.slice(0, 25).map((r) => compactReport(r, projs, tms)) };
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
            svc.findSimilar(
              {
                query,
                type: str(args.type),
                project: str(args.project),
                limit: 5,
              },
              { viewer }
            ),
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
            svc.get(ref, viewer),
            listProjects(),
            listTeams(),
            svc.listComments(ref, undefined, viewer),
          ]);
          return {
            ok: true,
            output: {
              ...fullReport(report, projs, tms),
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
            projects: strArray(args.projects),
            teams: strArray(args.teams),
            owners: strArray(args.owners),
            priority: str(args.priority) ?? null,
            reporter: str(args.reporter) ?? null,
            needsInfo: typeof args.needsInfo === "boolean" ? args.needsInfo : undefined,
            target: str(args.target) ?? null,
            // Never published by the assistant: a person decides that in the app.
            hiddenFromPublic: true,
          });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const { report, events } = await svc.create(parsed.data, { actor, source: "assistant", byPerson: true, viewer });
          notify(events);
          actions.push({ type: "report_created", reportId: report.id, number: report.number, title: report.title });
          return { ok: true, output: compactReport(report, await listProjects(), await listTeams()) };
        }
        case "update_report": {
          const ref = str(args.ref);
          if (!ref) return fail("ref is required");
          const current = await svc.get(ref, viewer);
          const patch: Record<string, unknown> = {};
          if (args.type !== undefined) patch.type = str(args.type);
          if (args.title !== undefined) patch.title = str(args.title);
          if (typeof args.body === "string" && args.body.trim()) {
            patch.body = args.bodyMode === "replace" ? args.body.trim() : appendMarkdown(current.body, args.body);
          }
          if (args.status !== undefined) patch.status = args.status;
          if (args.priority !== undefined) patch.priority = args.priority;
          if (args.project !== undefined) patch.project = args.project === null ? null : str(args.project);
          if (Array.isArray(args.projects)) patch.projects = args.projects.map((p) => String(p).trim()).filter(Boolean);
          if (Array.isArray(args.teams)) patch.teams = args.teams.map((t) => String(t).trim()).filter(Boolean);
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
          const { report, events } = await svc.update(current.id, parsed.data, { byPerson: false, allowTarget: true, viewer });
          notify(events);
          actions.push({ type: "report_updated", reportId: report.id, number: report.number, title: report.title });
          return { ok: true, output: compactReport(report, await listProjects(), await listTeams()) };
        }
        case "bulk_update_reports": {
          const refs = strArray(args.refs);
          if (!refs || refs.length === 0) return fail("refs is required (at least one report number or id)");
          const patch: Record<string, unknown> = {};
          if (args.type !== undefined) patch.type = str(args.type);
          if (args.status !== undefined) patch.status = args.status;
          if (args.priority !== undefined) patch.priority = args.priority;
          if (args.project !== undefined) patch.project = args.project === null ? null : str(args.project);
          if (Array.isArray(args.projects)) patch.projects = args.projects.map((p) => String(p).trim()).filter(Boolean);
          if (Array.isArray(args.teams)) patch.teams = args.teams.map((t) => String(t).trim()).filter(Boolean);
          if (Array.isArray(args.owners)) patch.owners = args.owners.map((e) => String(e).trim());
          if (typeof args.needsInfo === "boolean") patch.needsInfo = args.needsInfo;
          if (args.target !== undefined) patch.target = args.target === null ? null : str(args.target) ?? null;
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateReportSchema.safeParse(patch);
          if (!parsed.success) return zodFail(parsed.error.issues);
          const updated: number[] = [];
          const failed: Array<{ ref: string; error: string }> = [];
          for (const ref of refs.slice(0, 50)) {
            try {
              const { report, events } = await svc.update(ref, parsed.data, { byPerson: false, allowTarget: true, viewer });
              notify(events);
              actions.push({ type: "report_updated", reportId: report.id, number: report.number, title: report.title });
              updated.push(report.number);
            } catch (err) {
              failed.push({ ref, error: err instanceof Error ? err.message : "Failed" });
            }
          }
          return { ok: updated.length > 0, output: { updatedCount: updated.length, updatedNumbers: updated, failed } };
        }
        case "list_teams": {
          const list = await listTeams(true);
          return {
            ok: true,
            output: list.map((t) => ({
              id: t.id,
              name: t.name,
              slug: t.slug,
              boardMode: t.boardMode,
              isPublic: t.isPublic,
              color: t.color,
              members: t.members,
            })),
          };
        }
        case "create_team": {
          if (!viewer.isSuperAdmin) return fail("Only super admins can create teams.");
          const parsed = createReportTeamSchema.safeParse({
            name: str(args.name),
            slug: str(args.slug),
            boardMode: str(args.boardMode),
            color: str(args.color),
            isPublic: typeof args.isPublic === "boolean" ? args.isPublic : undefined,
            members: strArray(args.members),
          });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const team = await svc.createTeam(parsed.data);
          await listTeams(true);
          actions.push({ type: "team_created", id: team.id, title: team.name });
          return { ok: true, output: team };
        }
        case "update_team": {
          if (!viewer.isSuperAdmin) return fail("Only super admins can edit teams.");
          const ref = str(args.team);
          if (!ref) return fail("team is required");
          const current = await svc.resolveTeam(ref, await listTeams(true), viewer);
          const patch: Record<string, unknown> = {};
          if (args.name !== undefined) patch.name = str(args.name);
          if (args.slug !== undefined) patch.slug = str(args.slug);
          if (args.boardMode !== undefined) patch.boardMode = str(args.boardMode);
          if (args.color !== undefined) patch.color = str(args.color);
          if (typeof args.isPublic === "boolean") patch.isPublic = args.isPublic;
          if (Array.isArray(args.members)) {
            patch.members = args.members.map((e) => String(e).trim().toLowerCase()).filter(Boolean);
          } else if (Array.isArray(args.addMembers) || Array.isArray(args.removeMembers)) {
            const set = new Set(current.members.map((m) => m.toLowerCase()));
            for (const e of strArray(args.addMembers) ?? []) set.add(e.toLowerCase());
            for (const e of strArray(args.removeMembers) ?? []) set.delete(e.toLowerCase());
            patch.members = [...set].sort();
          }
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateReportTeamSchema.safeParse(patch);
          if (!parsed.success) return zodFail(parsed.error.issues);
          const team = await svc.updateTeam(current.id, parsed.data);
          await listTeams(true);
          actions.push({ type: "team_updated", id: team.id, title: team.name });
          return { ok: true, output: team };
        }
        case "list_report_projects": {
          const [projs, tms] = await Promise.all([listProjects(true), listTeams(true)]);
          const teamNameById = new Map(tms.map((t) => [t.id, t.name]));
          return {
            ok: true,
            output: projs.map((p) => ({
              id: p.id,
              name: p.name,
              color: p.color,
              isPublic: p.isPublic,
              teamId: p.teamId ?? null,
              teamName: p.teamId ? (teamNameById.get(p.teamId) ?? null) : null,
            })),
          };
        }
        case "create_report_project": {
          if (args.isPublic === true && !viewer.isSuperAdmin) {
            return fail("Only super admins can create a public project.");
          }
          const parsed = createReportProjectSchema.safeParse({
            name: str(args.name),
            color: str(args.color),
            isPublic: typeof args.isPublic === "boolean" ? args.isPublic : false,
            teamId: args.team === null ? null : str(args.team),
          });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const project = await svc.createProject(parsed.data, viewer);
          await listProjects(true);
          actions.push({ type: "report_project_created", id: project.id, title: project.name });
          return { ok: true, output: project };
        }
        case "update_report_project": {
          const ref = str(args.project);
          if (!ref) return fail("project is required");
          const current = await svc.resolveProject(ref, await listProjects(true), viewer);
          if (typeof args.isPublic === "boolean" && args.isPublic !== current.isPublic && !viewer.isSuperAdmin) {
            return fail("Only super admins can change whether a project is public.");
          }
          const patch: Record<string, unknown> = {};
          if (args.name !== undefined) patch.name = str(args.name);
          if (args.color !== undefined) patch.color = str(args.color);
          if (typeof args.isPublic === "boolean") patch.isPublic = args.isPublic;
          if (args.team !== undefined) patch.teamId = args.team === null ? null : str(args.team);
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateReportProjectSchema.safeParse(patch);
          if (!parsed.success) return zodFail(parsed.error.issues);
          const project = await svc.updateProject(current.id, parsed.data, viewer);
          await listProjects(true);
          actions.push({ type: "report_project_updated", id: project.id, title: project.name });
          return { ok: true, output: project };
        }
        case "add_report_comment": {
          const ref = str(args.ref);
          if (!ref) return fail("ref is required");
          const parsed = createReportCommentSchema.safeParse({
            pageId: str(args.page) ?? null,
            body: typeof args.body === "string" ? args.body.trim() : "",
          });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const email = resolvedEmail;
          const name = actorUser?.name?.trim() || (email ? email.split("@")[0] ?? null : null);
          const { comment, report, events } = await svc.addComment(ref, parsed.data, { name, email }, viewer);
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
          const { page, report, events } = await svc.addPage(ref, parsed.data, actor, viewer);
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
          const current = await svc.get(ref, viewer);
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
            { byPerson: false, viewer }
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
