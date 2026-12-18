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
import { isSuperAdminEmail } from "../accounts";
import { ReportService, type ReportEventDraft } from "../services/report-service";
import type { VisibilityViewer } from "../services/report-visibility";
import { sendReportEvents } from "../services/report-webhook";
import type { AssistantAction, ToolExecutor, ToolResult, ToolSpec } from "./types";

/** Bodies sent to the model are cut to about this many characters in total. */
export const REPORT_BODY_BUDGET = 15_000;
/** Recent reports listed in the system prompt. */
export const RECENT_REPORTS = 80;

const REF = { type: "string", description: "Report or work item id, or its number (\"24\" or \"#24\")" };

/**
 * Multi-team work items, bug reports, and feature requests: visibility-scoped
 * to the signed-in user. Super admins see and manage all teams and projects;
 * regular users manage their own team(s) and can read & comment on cross-team
 * public items.
 */
export const REPORT_TOOLS: ToolSpec[] = [
  {
    name: "find_reports",
    description:
      "Search or filter work items, bug reports, and feature requests by keywords, number, type (bug/feature/task), status, owner, project, team, reporter, needsInfo flag, or completion/update date.",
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
        team: { type: "string", description: "Team name, slug, id, or \"none\"" },
        reporter: { type: "string", description: "Who reported it" },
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
        project: { type: "string", description: "Optional report project name" },
      },
    },
  },
  {
    name: "get_report",
    description:
      "Read one work item, bug report, or feature request in full: title, type, status, priority, projects, teams, owners, reporter, visibility, needsInfo, target, timeline, overview body, every tab, and recent comments.",
    parameters: { type: "object", required: ["ref"], additionalProperties: false, properties: { ref: REF } },
  },
  {
    name: "create_report",
    description:
      "File a new work item (\"task\"), bug report (\"bug\"), or feature request (\"feature\"). Starts private (public: false) unless the user explicitly asks to publish it.",
    parameters: {
      type: "object",
      required: ["type", "title"],
      additionalProperties: false,
      properties: {
        type: { type: "string", enum: [...REPORT_TYPES], description: "bug, feature, or task (general team work item)" },
        title: { type: "string", description: "Short title in sentence case" },
        body: { type: "string", description: "Overview in clean markdown" },
        status: { type: "string", enum: [...REPORT_STATUSES], description: "Default new" },
        project: { type: "string", description: "Single primary report project name" },
        projects: {
          type: "array",
          items: { type: "string" },
          description: "All report project names to tag (first is primary). Use when an item spans multiple projects.",
        },
        teams: { type: "array", items: { type: "string" }, description: "Team names, slugs, or ids to tag" },
        owners: { type: "array", items: { type: "string" }, description: "Owner emails from the people list" },
        priority: { type: "string", enum: [...REPORT_PRIORITIES] },
        reporter: { type: "string", description: "Who reported it, if mentioned" },
        needsInfo: { type: "boolean", description: "True if waiting on more details from the reporter" },
        target: { type: "string", description: "Optional target window (e.g. This week, Next week, This month, Later)" },
        public: {
          type: "boolean",
          description: "true publishes on the public board (if its project/team is public). Only set true when explicitly asked; default false.",
        },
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
        type: { type: "string", enum: [...REPORT_TYPES], description: "Switch between bug, feature, and task" },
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
          description: "Exact list of project names to set (first is primary; [] clears all projects)",
        },
        teams: {
          type: "array",
          items: { type: "string" },
          description: "Exact list of team names, slugs, or ids to set ([] clears all teams)",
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
          description: "true shows the item on the public board; false hides it. Only set true when explicitly asked.",
        },
        private: { type: "boolean", description: "Legacy alias for public: false (true hides from public board)" },
      },
    },
  },
  {
    name: "bulk_update_reports",
    description:
      "Apply the same change (status, priority, type, teams, project, projects, owners, needsInfo, target, or public visibility) to multiple work items or reports in one call.",
    parameters: {
      type: "object",
      required: ["refs"],
      additionalProperties: false,
      properties: {
        refs: { type: "array", items: { type: "string" }, description: "Report numbers or ids (e.g. [\"#5\", \"#8\"])" },
        type: { type: "string", enum: [...REPORT_TYPES] },
        status: { type: "string", enum: [...REPORT_STATUSES] },
        priority: { type: ["string", "null"], enum: [...REPORT_PRIORITIES, null] },
        project: { type: ["string", "null"] },
        projects: { type: "array", items: { type: "string" } },
        teams: { type: "array", items: { type: "string" } },
        owners: { type: "array", items: { type: "string" }, description: "Emails, names, or \"me\"" },
        needsInfo: { type: "boolean" },
        target: { type: ["string", "null"] },
        public: {
          type: "boolean",
          description: "true publishes matched items on the public board; false hides them. Only set true when explicitly asked.",
        },
      },
    },
  },
  {
    name: "delete_report",
    description: "Permanently delete a work item, bug report, or feature request. Only when the user explicitly asks to delete it.",
    parameters: { type: "object", required: ["ref"], additionalProperties: false, properties: { ref: REF } },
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
    name: "update_report_comment",
    description: "Edit an existing comment on a report (read commentId from get_report first).",
    parameters: {
      type: "object",
      required: ["ref", "commentId", "body"],
      additionalProperties: false,
      properties: {
        ref: REF,
        commentId: { type: "string", description: "Comment id from get_report" },
        body: { type: "string", description: "Updated comment text in markdown" },
      },
    },
  },
  {
    name: "delete_report_comment",
    description: "Delete a comment on a report (read commentId from get_report first). Only when explicitly asked.",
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
        private: { type: "boolean", description: "Legacy alias for public: false" },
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
    name: "list_teams",
    description: "List all teams visible to the user (with slug, boardMode, isPublic, members, membership flag, projectCount, and publicBoardUrl).",
    parameters: { type: "object", additionalProperties: false, properties: {} },
  },
  {
    name: "list_report_users",
    description: "List onboarded Orbit users with their names, emails, and which visible teams each belongs to (plus the caller's own role and teams).",
    parameters: { type: "object", additionalProperties: false, properties: {} },
  },
  {
    name: "list_report_projects",
    description: "List all report/product projects visible to the user (with owning team, unassigned flag, and public status).",
    parameters: { type: "object", additionalProperties: false, properties: {} },
  },
  {
    name: "manage_report_project",
    description:
      "Create, rename, recolor, link/unlink to a team, publish/unpublish, or delete a report project. Changing isPublic or unlinking from a team is super-admin only.",
    parameters: {
      type: "object",
      required: ["action"],
      additionalProperties: false,
      properties: {
        action: { type: "string", enum: ["create", "update", "delete"] },
        project: { type: "string", description: "Existing report project name or id (for update or delete)" },
        name: { type: "string", description: "Project name (for create or rename)" },
        team: { type: ["string", "null"], description: "Owning team name, slug, or id, or null for unassigned (super-admin only when teams exist)" },
        color: { type: "string", description: "Optional hex color like #FF6B00" },
        isPublic: {
          type: "boolean",
          description: "true publishes the project on /board; false makes it private (super-admin only)",
        },
      },
    },
  },
  {
    name: "bulk_update_report_projects",
    description:
      "Assign multiple or all unassigned report projects to a team and/or toggle their public/private visibility in one call. Use this when linking many projects to a team (e.g. assigning all unassigned projects to Engineering) or bulk-changing project visibility.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        projects: {
          type: "array",
          items: { type: "string" },
          description: "Specific project names or ids to update (omit when using unassignedOnly or fromTeam)",
        },
        unassignedOnly: {
          type: "boolean",
          description: "When true, target every visible project that currently has no team (teamId = null)",
        },
        fromTeam: {
          type: "string",
          description: "Target every visible project currently owned by this team (name, slug, or id)",
        },
        team: {
          type: ["string", "null"],
          description: "Assign matched projects to this team (name, slug, or id), or null to unassign (super-admin only)",
        },
        isPublic: {
          type: "boolean",
          description: "Set public/private status on all matched projects (super-admin only)",
        },
      },
    },
  },
  {
    name: "manage_report_team",
    description:
      "Create, update (rename, slug, boardMode, isPublic, color, members, addMembers, removeMembers, leads, addLeads, removeLeads), or delete a team workspace. Super admins can manage all teams (create, update, delete, isPublic); team leads can update their own team (name, slug, boardMode, color, members, leads). Accepts emails, user names, or \"me\".",
    parameters: {
      type: "object",
      required: ["action"],
      additionalProperties: false,
      properties: {
        action: { type: "string", enum: ["create", "update", "delete"] },
        team: { type: "string", description: "Existing team name, slug, or id (for update or delete)" },
        name: { type: "string", description: "Team name (for create or rename)" },
        slug: { type: "string", description: "Optional URL slug (lowercase letters, numbers, hyphens)" },
        boardMode: { type: "string", enum: [...TEAM_BOARD_MODES], description: "engineering, general (default), or all" },
        isPublic: { type: "boolean", description: "When true, non-hidden team items are visible cross-team (read & comment only) and on /board?team=<slug> (super-admin only)" },
        color: { type: "string", description: "Optional hex color" },
        members: {
          type: "array",
          items: { type: "string" },
          description: "Orbit user emails, names, or \"me\" (replaces member list on update)",
        },
        addMembers: { type: "array", items: { type: "string" }, description: "Emails, names, or \"me\" to add to existing members on update" },
        removeMembers: { type: "array", items: { type: "string" }, description: "Emails, names, or \"me\" to remove from existing members on update" },
        leads: {
          type: "array",
          items: { type: "string" },
          description: "Team lead/admin emails, names, or \"me\" (automatically included in members; replaces lead list on update)",
        },
        addLeads: { type: "array", items: { type: "string" }, description: "Emails, names, or \"me\" to promote to team lead on update" },
        removeLeads: { type: "array", items: { type: "string" }, description: "Emails, names, or \"me\" to demote from team lead to regular member on update" },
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

export type ReportToolEnv = Pick<Env, "DB" | "OWNER_EMAIL" | "SUPER_ADMIN_EMAILS" | "ALLOWED_EMAILS" | "DEV_BYPASS_AUTH" | "APP_URL"> & {
  OPENAI_API_KEY?: string;
};

/**
 * Runs the report & multi-team tools through ReportService on behalf of the
 * signed-in Orbit user, strictly enforcing visibility & super-admin rules.
 */
export function createReportToolExecutor(
  env: ReportToolEnv,
  actor: string,
  actions: AssistantAction[],
  /** Sends webhook events; swapped out by tests. */
  notify: (events: ReportEventDraft[]) => void = (events) => sendReportEvents(env as Env, events, actor),
  /** Optional Orbit user info for visibility scoping, comment attribution, and super-admin checks. */
  actorUser?: { name?: string | null; email?: string | null; isOwner?: boolean; isSuperAdmin?: boolean }
) {
  const svc = new ReportService(env);
  const fallbackEmail = actor.startsWith("assistant:") ? actor.slice("assistant:".length) : null;
  const resolvedEmail = (actorUser?.email ?? fallbackEmail)?.trim().toLowerCase() || null;
  const isSuperAdmin =
    actorUser?.isSuperAdmin !== undefined
      ? Boolean(actorUser.isSuperAdmin)
      : actorUser?.isOwner !== undefined
        ? Boolean(actorUser.isOwner)
        : isSuperAdminEmail(env, resolvedEmail);
  const viewer: VisibilityViewer = { email: resolvedEmail, isSuperAdmin };

  let projects: ReportProject[] | null = null;
  let teams: ReportTeam[] | null = null;
  const listProjects = async (fresh = false) => (projects = fresh || !projects ? await svc.listProjects(viewer) : projects);
  const listTeams = async (fresh = false) => (teams = fresh || !teams ? await svc.listTeams(viewer) : teams);

  const strArray = (v: unknown) =>
    Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : undefined;

  /** Resolves emails, names, email local-parts, or "me" to canonical lowercase Orbit emails. */
  const resolvePeopleRefs = (raw: string[] | undefined): { emails?: string[]; error?: string } => {
    if (!raw) return { emails: undefined };
    const known = svc.users();
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      const needle = item.trim().toLowerCase();
      if (!needle) continue;
      let resolved: string | null = null;
      if (needle === "me" || needle === "myself" || needle === "self") {
        if (!resolvedEmail) return { error: 'Cannot resolve "me" without a signed-in user email.' };
        resolved = resolvedEmail;
      } else if (needle.includes("@")) {
        resolved = needle;
      } else {
        const exact = known.filter((u) => {
          const emailLower = u.email.toLowerCase();
          const local = emailLower.split("@")[0] ?? "";
          const nameLower = u.name?.trim().toLowerCase() ?? "";
          const firstWord = nameLower.split(/\s+/)[0] ?? "";
          return nameLower === needle || firstWord === needle || local === needle;
        });
        if (exact.length === 1) {
          resolved = exact[0]!.email.toLowerCase();
        } else if (exact.length > 1) {
          return { error: `Ambiguous person "${item}". Matches: ${exact.map((u) => u.email).join(", ")}.` };
        } else {
          const prefix = known.filter((u) => {
            const emailLower = u.email.toLowerCase();
            const local = emailLower.split("@")[0] ?? "";
            const nameLower = u.name?.trim().toLowerCase() ?? "";
            return local.startsWith(needle) || nameLower.startsWith(needle);
          });
          if (prefix.length === 1) {
            resolved = prefix[0]!.email.toLowerCase();
          } else if (prefix.length > 1) {
            return { error: `Ambiguous person "${item}". Matches: ${prefix.map((u) => u.email).join(", ")}.` };
          } else {
            return {
              error: `Unknown person "${item}". Known Orbit users: ${known.map((u) => (u.name ? `${u.name} <${u.email}>` : u.email)).join(", ") || "none"}.`,
            };
          }
        }
      }
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        out.push(resolved);
      }
    }
    return { emails: out };
  };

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
            svc.list({ type, status, needsInfo, completedSince, updatedSince, owner, project, team, reporter }, viewer),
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
              ...fullReport(report, projs, undefined, tms),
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
          const isPublic = typeof args.public === "boolean" ? args.public : false;
          const ownersRes = resolvePeopleRefs(strArray(args.owners));
          if (ownersRes.error) return fail(ownersRes.error);
          const parsed = createReportSchema.safeParse({
            type: args.type,
            title: str(args.title),
            body: typeof args.body === "string" ? args.body.trim() : "",
            status: str(args.status) ?? "new",
            project: str(args.project) ?? null,
            projects: strArray(args.projects),
            teams: strArray(args.teams),
            owners: ownersRes.emails,
            priority: str(args.priority) ?? null,
            reporter: str(args.reporter) ?? null,
            needsInfo: typeof args.needsInfo === "boolean" ? args.needsInfo : undefined,
            target: str(args.target) ?? null,
            hiddenFromPublic: !isPublic,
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
          if (Array.isArray(args.projects)) patch.projects = strArray(args.projects);
          if (Array.isArray(args.teams)) patch.teams = strArray(args.teams);
          if (args.reporter !== undefined) patch.reporter = args.reporter === null ? null : str(args.reporter) ?? null;
          if (typeof args.needsInfo === "boolean") patch.needsInfo = args.needsInfo;
          if (args.target !== undefined) patch.target = args.target === null ? null : str(args.target) ?? null;
          if (args.pinnedPage !== undefined) {
            const pin = str(args.pinnedPage);
            patch.pinnedPageId = !pin || pin.toLowerCase() === "overview" ? null : pin;
          }
          if (Array.isArray(args.owners)) {
            const ownersRes = resolvePeopleRefs(args.owners.map((e) => String(e).trim()));
            if (ownersRes.error) return fail(ownersRes.error);
            patch.owners = ownersRes.emails ?? [];
          }
          if (typeof args.public === "boolean") patch.hiddenFromPublic = !args.public;
          else if (typeof args.private === "boolean") patch.hiddenFromPublic = args.private;
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateReportSchema.safeParse(patch);
          if (!parsed.success) return zodFail(parsed.error.issues);
          const { report, events } = await svc.update(current.id, parsed.data, { byPerson: true, allowTarget: true, viewer });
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
          if (Array.isArray(args.projects)) patch.projects = strArray(args.projects);
          if (Array.isArray(args.teams)) patch.teams = strArray(args.teams);
          if (Array.isArray(args.owners)) {
            const ownersRes = resolvePeopleRefs(args.owners.map((e) => String(e).trim()));
            if (ownersRes.error) return fail(ownersRes.error);
            patch.owners = ownersRes.emails ?? [];
          }
          if (typeof args.needsInfo === "boolean") patch.needsInfo = args.needsInfo;
          if (args.target !== undefined) patch.target = args.target === null ? null : str(args.target) ?? null;
          if (typeof args.public === "boolean") patch.hiddenFromPublic = !args.public;
          if (Object.keys(patch).length === 0) return fail("Nothing to change");
          const parsed = updateReportSchema.safeParse(patch);
          if (!parsed.success) return zodFail(parsed.error.issues);
          const updated: number[] = [];
          const failed: Array<{ ref: string; error: string }> = [];
          for (const ref of refs.slice(0, 50)) {
            try {
              const { report, events } = await svc.update(ref, parsed.data, { byPerson: true, allowTarget: true, viewer });
              notify(events);
              actions.push({ type: "report_updated", reportId: report.id, number: report.number, title: report.title });
              updated.push(report.number);
            } catch (err) {
              failed.push({ ref, error: err instanceof Error ? err.message : "Failed" });
            }
          }
          return { ok: updated.length > 0, output: { updatedCount: updated.length, updatedNumbers: updated, failed } };
        }
        case "delete_report": {
          const ref = str(args.ref);
          if (!ref) return fail("ref is required");
          const { report, events } = await svc.remove(ref, viewer);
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
        case "update_report_comment": {
          const ref = str(args.ref);
          const commentId = str(args.commentId);
          if (!ref || !commentId) return fail("ref and commentId are required");
          const parsed = updateReportCommentSchema.safeParse({
            body: typeof args.body === "string" ? args.body.trim() : "",
          });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const { comment, report, events } = await svc.updateComment(ref, commentId, parsed.data.body, viewer);
          notify(events);
          actions.push({
            type: "report_comment_updated",
            reportId: report.id,
            number: report.number,
            pageId: comment.pageId,
            commentId: comment.id,
            title: report.title,
          });
          return { ok: true, output: { reportNumber: report.number, comment: { id: comment.id, body: comment.body } } };
        }
        case "delete_report_comment": {
          const ref = str(args.ref);
          const commentId = str(args.commentId);
          if (!ref || !commentId) return fail("ref and commentId are required");
          const { report, events } = await svc.deleteComment(ref, commentId, viewer);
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
            { byPerson: true, viewer }
          );
          notify(events);
          actions.push({
            type: "report_page_updated",
            reportId: report.id,
            number: report.number,
            pageId: updated.id,
            title: updated.title,
          });
          return {
            ok: true,
            output: { reportNumber: report.number, page: { id: updated.id, title: updated.title, isPublic: updated.isPublic } },
          };
        }
        case "delete_report_page": {
          const ref = str(args.ref);
          const pageRef = str(args.page);
          if (!ref || !pageRef) return fail("ref and page are required");
          const before = await svc.get(ref, viewer);
          const page =
            before.pages.find((p) => p.id === pageRef) ??
            before.pages.find((p) => p.title.toLowerCase() === pageRef.toLowerCase());
          if (!page) {
            const titles = before.pages.map((p) => `"${p.title}"`).join(", ");
            return fail(`Report #${before.number} has no tab "${pageRef}".${titles ? ` Its tabs: ${titles}.` : " It has no tabs."}`);
          }
          const { report, events } = await svc.deletePage(before.id, page.id, viewer);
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
        case "list_teams": {
          const [list, projs] = await Promise.all([listTeams(true), listProjects(true)]);
          return {
            ok: true,
            output: list.map((t) => ({
              id: t.id,
              name: t.name,
              slug: t.slug,
              boardMode: t.boardMode,
              isPublic: t.isPublic,
              isMember: resolvedEmail ? t.members.includes(resolvedEmail) : false,
              isLead: resolvedEmail ? (t.leads ?? []).includes(resolvedEmail) : false,
              color: t.color,
              members: t.members,
              leads: t.leads ?? [],
              projectCount: projs.filter((p) => p.teamId === t.id).length,
              publicBoardUrl: t.isPublic ? `/board?team=${t.slug}` : null,
            })),
          };
        }
        case "list_report_users": {
          const tms = await listTeams(true);
          const users = svc.users();
          const callerTeams = resolvedEmail ? tms.filter((t) => t.members.includes(resolvedEmail)) : [];
          const callerLeadTeams = resolvedEmail ? tms.filter((t) => (t.leads ?? []).includes(resolvedEmail)) : [];
          return {
            ok: true,
            output: {
              caller: {
                email: resolvedEmail,
                isSuperAdmin,
                teams: callerTeams.map((t) => ({ id: t.id, name: t.name, slug: t.slug })),
                leadTeams: callerLeadTeams.map((t) => ({ id: t.id, name: t.name, slug: t.slug })),
              },
              users: users.map((u) => {
                const emailLower = u.email.toLowerCase();
                return {
                  email: u.email,
                  name: u.name ?? null,
                  teams: tms
                    .filter((t) => t.members.includes(emailLower))
                    .map((t) => ({ name: t.name, role: (t.leads ?? []).includes(emailLower) ? "lead" : "member" })),
                };
              }),
            },
          };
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
              unassigned: p.teamId == null,
            })),
          };
        }
        case "manage_report_project": {
          const action = str(args.action);
          if (action === "create") {
            const parsed = createReportProjectSchema.safeParse({
              name: str(args.name),
              ...(args.color !== undefined ? { color: str(args.color) } : {}),
              ...(typeof args.isPublic === "boolean" ? { isPublic: args.isPublic } : {}),
              ...(args.team !== undefined ? { teamId: args.team === null ? null : str(args.team) } : {}),
            });
            if (!parsed.success) return zodFail(parsed.error.issues);
            if (parsed.data.isPublic && !viewer.isSuperAdmin) {
              return fail("Only super admins can create a public report project.");
            }
            const created = await svc.createProject(parsed.data, viewer);
            await listProjects(true);
            actions.push({ type: "report_project_changed", reportId: "", number: 0, title: created.name });
            return {
              ok: true,
              output: { id: created.id, name: created.name, color: created.color, isPublic: created.isPublic, teamId: created.teamId ?? null },
            };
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
              ...(args.team !== undefined ? { teamId: args.team === null ? null : str(args.team) } : {}),
            });
            if (!parsed.success) return zodFail(parsed.error.issues);
            if (
              parsed.data.name === undefined &&
              parsed.data.color === undefined &&
              parsed.data.isPublic === undefined &&
              parsed.data.teamId === undefined
            ) {
              return fail("Nothing to change");
            }
            if (parsed.data.isPublic !== undefined && parsed.data.isPublic !== match.isPublic && !viewer.isSuperAdmin) {
              return fail("Only super admins can publish or unpublish a report project.");
            }
            const updated = await svc.updateProject(match.id, parsed.data, viewer);
            await listProjects(true);
            actions.push({ type: "report_project_changed", reportId: "", number: 0, title: updated.name });
            return {
              ok: true,
              output: { id: updated.id, name: updated.name, color: updated.color, isPublic: updated.isPublic, teamId: updated.teamId ?? null },
            };
          }
          if (action === "delete") {
            await svc.deleteProject(match.id, viewer);
            await listProjects(true);
            actions.push({ type: "report_project_changed", reportId: "", number: 0, title: match.name });
            return { ok: true, output: { deleted: match.name } };
          }
          return fail("action must be create, update, or delete");
        }
        case "bulk_update_report_projects": {
          const explicitRefs = strArray(args.projects);
          const unassignedOnly = args.unassignedOnly === true;
          const fromTeamRef = str(args.fromTeam);
          if (!explicitRefs?.length && !unassignedOnly && !fromTeamRef) {
            return fail("Provide projects, unassignedOnly: true, or fromTeam.");
          }
          const hasTeamPatch = args.team !== undefined;
          const hasPublicPatch = typeof args.isPublic === "boolean";
          if (!hasTeamPatch && !hasPublicPatch) return fail("Provide team and/or isPublic to update.");
          if (hasPublicPatch && !viewer.isSuperAdmin) {
            return fail("Only super admins can publish or unpublish report projects.");
          }
          const [allProjs, allTeams] = await Promise.all([listProjects(true), listTeams(true)]);
          let targets: ReportProject[] = [];
          const missing: string[] = [];
          if (explicitRefs?.length) {
            for (const ref of explicitRefs) {
              const found = allProjs.find((p) => p.id === ref || p.name.toLowerCase() === ref.toLowerCase());
              if (found) {
                if (!targets.some((t) => t.id === found.id)) targets.push(found);
              } else {
                missing.push(ref);
              }
            }
          } else if (unassignedOnly) {
            targets = allProjs.filter((p) => p.teamId == null);
          } else if (fromTeamRef) {
            const needle = fromTeamRef.toLowerCase();
            const fromTeam = allTeams.find(
              (t) => t.id === fromTeamRef || t.slug.toLowerCase() === needle || t.name.toLowerCase() === needle
            );
            if (!fromTeam) return fail(`No team named "${fromTeamRef}".`);
            targets = allProjs.filter((p) => p.teamId === fromTeam.id);
          }
          if (targets.length === 0) {
            return missing.length > 0
              ? fail(`Unknown project(s): ${missing.join(", ")}.`)
              : { ok: true, output: { updatedCount: 0, updatedProjects: [], failed: [] } };
          }
          const parsed = updateReportProjectSchema.safeParse({
            ...(hasTeamPatch ? { teamId: args.team === null ? null : str(args.team) } : {}),
            ...(hasPublicPatch ? { isPublic: args.isPublic } : {}),
          });
          if (!parsed.success) return zodFail(parsed.error.issues);
          const updatedProjects: Array<{ id: string; name: string; teamId: string | null; isPublic: boolean }> = [];
          const failed: Array<{ project: string; error: string }> = missing.map((m) => ({
            project: m,
            error: "Project not found",
          }));
          for (const p of targets) {
            try {
              const updated = await svc.updateProject(p.id, parsed.data, viewer);
              updatedProjects.push({
                id: updated.id,
                name: updated.name,
                teamId: updated.teamId ?? null,
                isPublic: updated.isPublic,
              });
              actions.push({ type: "report_project_changed", reportId: "", number: 0, title: updated.name });
            } catch (err) {
              failed.push({ project: p.name, error: err instanceof Error ? err.message : "Failed" });
            }
          }
          await listProjects(true);
          return {
            ok: updatedProjects.length > 0,
            output: { updatedCount: updatedProjects.length, updatedProjects, failed },
          };
        }
        case "manage_report_team": {
          const action = str(args.action);
          if (action === "create") {
            if (!viewer.isSuperAdmin) return fail("Only super admins can create teams.");
            const membersRes = Array.isArray(args.members) ? resolvePeopleRefs(strArray(args.members)) : { emails: undefined };
            if (membersRes.error) return fail(membersRes.error);
            const leadsRes = Array.isArray(args.leads) ? resolvePeopleRefs(strArray(args.leads)) : { emails: undefined };
            if (leadsRes.error) return fail(leadsRes.error);
            const parsed = createReportTeamSchema.safeParse({
              name: str(args.name),
              ...(args.slug !== undefined ? { slug: str(args.slug) } : {}),
              ...(args.boardMode !== undefined ? { boardMode: str(args.boardMode) } : {}),
              ...(typeof args.isPublic === "boolean" ? { isPublic: args.isPublic } : {}),
              ...(args.color !== undefined ? { color: str(args.color) } : {}),
              ...(membersRes.emails !== undefined ? { members: membersRes.emails } : {}),
              ...(leadsRes.emails !== undefined ? { leads: leadsRes.emails } : {}),
            });
            if (!parsed.success) return zodFail(parsed.error.issues);
            const created = await svc.createTeam(parsed.data);
            await listTeams(true);
            actions.push({ type: "report_team_changed", reportId: "", number: 0, title: created.name });
            return { ok: true, output: created };
          }
          const ref = str(args.team);
          if (!ref) return fail("team is required");
          const all = await listTeams(true);
          const needle = ref.toLowerCase();
          const match = all.find(
            (t) => t.id === ref || t.slug.toLowerCase() === needle || t.name.toLowerCase() === needle
          );
          if (!match) return fail(`No team named "${ref}".`);
          if (action === "update") {
            const isLeadOfMatch = Boolean(resolvedEmail && (match.leads ?? []).includes(resolvedEmail));
            if (!viewer.isSuperAdmin && !isLeadOfMatch) {
              return fail("Only super admins or leads of this team can update it.");
            }
            if (typeof args.isPublic === "boolean" && args.isPublic !== match.isPublic && !viewer.isSuperAdmin) {
              return fail("Only super admins can publish or unpublish a team.");
            }
            let membersPatch: string[] | undefined;
            if (Array.isArray(args.members)) {
              const res = resolvePeopleRefs(strArray(args.members) ?? []);
              if (res.error) return fail(res.error);
              membersPatch = res.emails ?? [];
            } else if (Array.isArray(args.addMembers) || Array.isArray(args.removeMembers)) {
              const addRes = resolvePeopleRefs(strArray(args.addMembers) ?? []);
              if (addRes.error) return fail(addRes.error);
              const rmRes = resolvePeopleRefs(strArray(args.removeMembers) ?? []);
              if (rmRes.error) return fail(rmRes.error);
              const set = new Set(match.members.map((m) => m.toLowerCase()));
              for (const e of addRes.emails ?? []) set.add(e.toLowerCase());
              for (const e of rmRes.emails ?? []) set.delete(e.toLowerCase());
              membersPatch = [...set].sort();
            }
            let leadsPatch: string[] | undefined;
            if (Array.isArray(args.leads)) {
              const res = resolvePeopleRefs(strArray(args.leads) ?? []);
              if (res.error) return fail(res.error);
              leadsPatch = res.emails ?? [];
            } else if (Array.isArray(args.addLeads) || Array.isArray(args.removeLeads)) {
              const addRes = resolvePeopleRefs(strArray(args.addLeads) ?? []);
              if (addRes.error) return fail(addRes.error);
              const rmRes = resolvePeopleRefs(strArray(args.removeLeads) ?? []);
              if (rmRes.error) return fail(rmRes.error);
              const set = new Set((match.leads ?? []).map((m) => m.toLowerCase()));
              for (const e of addRes.emails ?? []) set.add(e.toLowerCase());
              for (const e of rmRes.emails ?? []) set.delete(e.toLowerCase());
              leadsPatch = [...set].sort();
            }
            const parsed = updateReportTeamSchema.safeParse({
              ...(args.name !== undefined ? { name: str(args.name) } : {}),
              ...(args.slug !== undefined ? { slug: str(args.slug) } : {}),
              ...(args.boardMode !== undefined ? { boardMode: str(args.boardMode) } : {}),
              ...(typeof args.isPublic === "boolean" ? { isPublic: args.isPublic } : {}),
              ...(args.color !== undefined ? { color: str(args.color) } : {}),
              ...(membersPatch !== undefined ? { members: membersPatch } : {}),
              ...(leadsPatch !== undefined ? { leads: leadsPatch } : {}),
            });
            if (!parsed.success) return zodFail(parsed.error.issues);
            if (
              parsed.data.name === undefined &&
              parsed.data.slug === undefined &&
              parsed.data.boardMode === undefined &&
              parsed.data.isPublic === undefined &&
              parsed.data.color === undefined &&
              parsed.data.members === undefined &&
              parsed.data.leads === undefined
            ) {
              return fail("Nothing to change");
            }
            const updated = await svc.updateTeam(match.id, parsed.data, viewer);
            await listTeams(true);
            actions.push({ type: "report_team_changed", reportId: "", number: 0, title: updated.name });
            return { ok: true, output: updated };
          }
          if (action === "delete") {
            if (!viewer.isSuperAdmin) return fail("Only super admins can delete teams.");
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
