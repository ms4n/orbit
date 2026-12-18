import { z } from "zod";

/**
 * Bug reports and feature requests: one board shared by everyone who can
 * sign in to Orbit (not per account, unlike tasks). Bodies are markdown,
 * usually written by a teammate's AI and sent in through the API or MCP.
 *
 * Projects can be marked public: their reports (minus owners, reporter and
 * any email addresses) show on the public notice board at /board.
 *
 * A report is about one or more projects (the first is its primary one) and
 * is handled by zero or more teams. Projects and teams are independent.
 */

export const REPORT_TYPES = ["bug", "feature", "task"] as const;
export const REPORT_STATUSES = ["new", "in_progress", "done"] as const;
export const REPORT_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const TEAM_BOARD_MODES = ["engineering", "general", "all"] as const;

export type ReportType = (typeof REPORT_TYPES)[number];
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export type ReportPriority = (typeof REPORT_PRIORITIES)[number];
export type TeamBoardMode = (typeof TEAM_BOARD_MODES)[number];

export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  new: "New",
  in_progress: "In progress",
  done: "Done",
};

export const REPORT_TYPE_LABELS: Record<ReportType, { one: string; many: string }> = {
  bug: { one: "Bug report", many: "Bug Reports" },
  feature: { one: "Feature request", many: "Feature Requests" },
  task: { one: "Work item", many: "Work" },
};

/** Generates a URL-safe lowercase slug from a team name. */
export function slugifyTeamName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || "team";
}

export const REPORT_TARGET_PRESETS = ["This week", "Next week", "This month", "Later"] as const;

/** Days a report can sit untouched in New before showing a quiet stale cue. */
export const REPORT_STALE_DAYS = 7;

export function isReportStale(
  r: { status: ReportStatus; needsInfo?: boolean; updatedAt: string },
  nowMs = Date.now()
): boolean {
  if (r.status !== "new" || r.needsInfo) return false;
  const updatedMs = Date.parse(r.updatedAt);
  if (!Number.isFinite(updatedMs)) return false;
  return nowMs - updatedMs >= REPORT_STALE_DAYS * 24 * 60 * 60 * 1000;
}

export interface ReportProject {
  id: string;
  name: string;
  color: string;
  /** Its reports appear on the public notice board. */
  isPublic: boolean;
  /** Optional owning team id; null means shared/unassigned across teams. */
  teamId?: string | null;
  sortOrder: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * A team workspace (Engineering, Marketing, Sourcing, etc.). Only super admins
 * create, edit and delete teams and manage their members. When `isPublic` is
 * true, non-hidden items in this team are visible cross-team (read + comment)
 * and on the public board at /board?team=<slug>.
 */
export interface ReportTeam {
  id: string;
  name: string;
  /** URL-friendly unique identifier (e.g. "engineering", "marketing"). */
  slug: string;
  color: string;
  /** Controls board item types: 'engineering' (bugs + features), 'general' (work items), 'all'. */
  boardMode: TeamBoardMode;
  /** When true, non-hidden team items are visible cross-team and on /board. */
  isPublic: boolean;
  sortOrder: string;
  /** Lowercased emails of its members, sorted. */
  members: string[];
  /** Lowercased emails of team leads/admins (subset of members), sorted. */
  leads?: string[];
}

/** Public view of a team on /board: never exposes member emails. */
export interface PublicTeam {
  id: string;
  name: string;
  slug: string;
  color: string;
  boardMode: TeamBoardMode;
}

/**
 * An extra markdown tab on a report, after its main body ("Overview"):
 * fix notes, proof, test results, follow-ups. Private unless switched on
 * with isPublic (and the report itself shows on In the Works).
 */
export interface ReportPage {
  id: string;
  title: string;
  /** Markdown. */
  body: string;
  sortOrder: string;
  /**
   * Shown on In the Works with the report. Off by default; only people in
   * Orbit can switch it on (not AI or API keys). Older servers leave it out:
   * treat missing as false.
   */
  isPublic: boolean;
  /** An Orbit user's email, or "api:<key name>". */
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** One stage change: when a report entered a stage. */
export interface ReportStatusEvent {
  status: ReportStatus;
  /** ISO-8601, UTC. Shown in IST. */
  at: string;
}

/**
 * One comment in a report tab's flat thread.
 * pageId is null for Overview, or a ReportPage id for an extra markdown tab.
 */
export interface ReportComment {
  id: string;
  /** null for the main Overview tab, otherwise a ReportPage id. */
  pageId: string | null;
  /** Markdown (supports inline uploaded images). */
  body: string;
  /** Display name for signed-in Orbit users or API actors; null for friction-free open comments. */
  authorName: string | null;
  /** Lowercased Orbit user email when posted by a signed-in team member, else null. */
  authorEmail: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Public view of a comment: never exposes email addresses; masks emails and rewrites file links. */
export interface PublicReportComment {
  id: string;
  pageId: string | null;
  body: string;
  authorName: string | null;
  /** True when posted by a signed-in Orbit user. */
  isTeam: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Report {
  id: string;
  /** Short running number shown as #12; never reused. */
  number: number;
  type: ReportType;
  title: string;
  /** Markdown. */
  body: string;
  status: ReportStatus;
  priority: ReportPriority | null;
  /** The primary project: always projectIds[0], or null when it has none. Kept for older clients. */
  projectId: string | null;
  /** Every project it is about, in order; the first is the primary one. Older servers leave it out. */
  projectIds: string[];
  /** The teams that handle it, in team order. Older servers leave it out. */
  teamIds: string[];
  /** Lowercased emails of Orbit users who own it. */
  owners: string[];
  /** Who reported it (free text, e.g. a teammate's name). Never shown publicly. */
  reporter: string | null;
  /** Where it came from, e.g. "chatgpt", "claude", "orbit". Never shown publicly. */
  source: string | null;
  /** In a public project, keeps this one report off the public board. */
  hiddenFromPublic: boolean;
  /** Quiet flag: waiting on more information from the reporter. */
  needsInfo?: boolean;
  /** Optional target pickup window or ETA (e.g. "This week", "Next week"). Set by Orbit users only. */
  target?: string | null;
  /** Order within its column (same scheme as tasks: midpointOrder). */
  sortOrder: string;
  /** Who created it: an Orbit user's email, or "api:<key name>". */
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** When it last changed stage (or was created). */
  statusChangedAt: string;
  /** Extra tabs after the main body, in order. Private unless a page's isPublic is on. */
  pages: ReportPage[];
  /**
   * The tab pinned as the readme: shown first and opened first. null means
   * Overview (the main body). Older servers leave it out: treat missing as null.
   */
  pinnedPageId: string | null;
  /** Every stage it entered, oldest first: reported, then each move (moves back included). */
  timeline?: ReportStatusEvent[];
  /** Number of comments per tab: key is "overview" or a page id. */
  commentCounts?: Record<string, number>;
}

/** What the public notice board shows: no owners, reporter, source or emails. */
export interface PublicReport {
  number: number;
  type: ReportType;
  title: string;
  /** Markdown with email addresses masked and screenshot links made public. */
  body: string;
  status: ReportStatus;
  priority: ReportPriority | null;
  /** Its first public project. */
  project: { name: string; color: string } | null;
  /** All of its public projects, in order (project is the first). Missing means just project. */
  projects?: { name: string; color: string }[];
  /** Public teams this report belongs to (directly or via a project's teamId). Never exposes private teams or members. */
  teams?: PublicTeam[];
  /** True when engineering is waiting on details from the reporter. */
  needsInfo?: boolean;
  /** Optional target window set by engineering (e.g. "This week"). */
  target?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Same as Report.timeline: stages and times only. */
  timeline?: ReportStatusEvent[];
  /** The pinned tab's id (one of pages), or null for Overview. Missing means null. */
  pinnedPageId?: string | null;
  /** Only the tabs switched public, in order, masked like body. Missing means none. */
  pages?: PublicReportPage[];
  /** Number of comments per public tab: key is "overview" or a public page id. */
  commentCounts?: Record<string, number>;
}

/** A public tab on In the Works. */
export interface PublicReportPage {
  id: string;
  title: string;
  /** Markdown, masked like PublicReport.body. */
  body: string;
}

/**
 * A report's timeline, oldest first. Servers from before the timeline existed
 * don't send one: rebuild what is known (reported, and the current stage).
 */
export function reportTimeline(r: {
  status: ReportStatus;
  createdAt: string;
  statusChangedAt?: string;
  timeline?: ReportStatusEvent[];
}): ReportStatusEvent[] {
  if (r.timeline && r.timeline.length > 0) return r.timeline;
  const events: ReportStatusEvent[] = [{ status: "new", at: r.createdAt }];
  // Only when the time is known: better a missing step than a wrong time.
  if (r.status !== "new" && r.statusChangedAt) events.push({ status: r.status, at: r.statusChangedAt });
  return events;
}

/** A report's projects, primary first. Servers from before multiple projects send only projectId. */
export function reportProjectIds(r: { projectId: string | null; projectIds?: string[] }): string[] {
  return r.projectIds ?? (r.projectId ? [r.projectId] : []);
}

/** A report's teams. Servers from before teams leave them out. */
export function reportTeamIds(r: { teamIds?: string[] }): string[] {
  return r.teamIds ?? [];
}

/** An Orbit user that reports can be assigned to. */
export interface ReportUser {
  email: string;
  name?: string;
}

export interface PublicBoardPayload {
  reports: PublicReport[];
  projects: { name: string; color: string; teamId?: string | null }[];
  teams?: PublicTeam[];
}

/** Viewer permissions resolved for the signed-in caller. */
export interface ReportsViewer {
  email: string | null;
  isSuperAdmin: boolean;
  /** Team ids this viewer is a member of. */
  teamIds: string[];
  /** Team ids this viewer is a lead/admin of (can manage that team's members & settings). */
  leadTeamIds?: string[];
}

export interface ReportsPayload {
  reports: Report[];
  projects: ReportProject[];
  /** Older servers leave it out: treat missing as none. */
  teams?: ReportTeam[];
  users: ReportUser[];
  /** Current viewer role and team memberships (super admins see all teams). */
  viewer?: ReportsViewer;
}

export interface SimilarReportMatch {
  report: Report;
  /** Similarity score in [0, 1]. */
  score: number;
  matchType: "semantic" | "lexical";
  /** Public share link (/r/<number>) when visible on In the Works, otherwise null. */
  publicUrl: string | null;
}

/** Settings only the owner account can see and change. */
export interface ReportSettings {
  /** Called on report.created, report.status_changed, report.owners_changed, report.updated, report.deleted. */
  webhookUrl: string | null;
  /** HMAC-SHA256 key for the X-Orbit-Signature header ("sha256=<hex>" of the raw body). */
  webhookSecret: string | null;
}

/** Body of every webhook call. */
export interface ReportWebhookEvent {
  event: "report.created" | "report.status_changed" | "report.owners_changed" | "report.updated" | "report.deleted";
  report: Report;
  /**
   * For status_changed / owners_changed: the values before. On report.updated,
   * projectIds and teamIds before, when either of them changed.
   */
  previous?: { status?: ReportStatus; owners?: string[]; projectIds?: string[]; teamIds?: string[] };
  /** Who did it: an Orbit user's email, or "api:<key name>". */
  actor: string;
  /** Link to open it in Orbit. */
  url: string;
  sentAt: string;
}

const email = z.string().trim().toLowerCase().email().max(254);
/** A project or team: its id, or its exact name (case-insensitive). */
const ref = z.string().trim().min(1).max(120);

export const createReportSchema = z.object({
  type: z.enum(REPORT_TYPES),
  title: z.string().trim().min(1).max(300),
  body: z.string().max(100_000).default(""),
  status: z.enum(REPORT_STATUSES).default("new"),
  priority: z.enum(REPORT_PRIORITIES).nullable().optional(),
  /** A project id, or its exact name (case-insensitive). With `projects`, it becomes the primary one. */
  project: ref.nullable().optional(),
  /** Every project (ids or names), the first being the primary one. */
  projects: z.array(ref).max(20).optional(),
  /** Teams (ids or names). */
  teams: z.array(ref).max(20).optional(),
  owners: z.array(email).max(20).default([]),
  reporter: z.string().trim().max(120).nullable().optional(),
  source: z.string().trim().max(40).nullable().optional(),
  hiddenFromPublic: z.boolean().optional(),
  needsInfo: z.boolean().optional(),
  target: z.string().trim().max(60).nullable().optional(),
});

export const updateReportSchema = z.object({
  type: z.enum(REPORT_TYPES).optional(),
  title: z.string().trim().min(1).max(300).optional(),
  body: z.string().max(100_000).optional(),
  status: z.enum(REPORT_STATUSES).optional(),
  priority: z.enum(REPORT_PRIORITIES).nullable().optional(),
  /**
   * A project id, or its exact name (case-insensitive). Alone, it replaces the
   * primary project and keeps the others (one already on the report moves to
   * first); null with no `projects` removes only the primary project, and the
   * next one (if any) becomes primary.
   */
  project: ref.nullable().optional(),
  /** The exact list of projects (ids or names), the first being the primary one. */
  projects: z.array(ref).max(20).optional(),
  /** The exact list of teams (ids or names); [] clears them. */
  teams: z.array(ref).max(20).optional(),
  owners: z.array(email).max(20).optional(),
  reporter: z.string().trim().max(120).nullable().optional(),
  hiddenFromPublic: z.boolean().optional(),
  needsInfo: z.boolean().optional(),
  target: z.string().trim().max(60).nullable().optional(),
  sortOrder: z.string().min(1).max(1024).optional(),
  /** A page id to pin as the readme; null pins Overview again. */
  pinnedPageId: z.string().nullable().optional(),
});

export const createReportPageSchema = z.object({
  title: z.string().trim().min(1).max(60),
  body: z.string().max(100_000).default(""),
});

export const updateReportPageSchema = z.object({
  title: z.string().trim().min(1).max(60).optional(),
  body: z.string().max(100_000).optional(),
  sortOrder: z.string().min(1).max(1024).optional(),
  /** Shows the tab on In the Works. Orbit users only: AI and API keys get an error. */
  isPublic: z.boolean().optional(),
});

export const createReportCommentSchema = z.object({
  /** null or omitted targets Overview; otherwise a report_pages id (or exact tab title for API/AI). */
  pageId: z.string().trim().min(1).max(120).nullable().optional(),
  body: z.string().trim().min(1).max(10_000),
});

export const updateReportCommentSchema = z.object({
  body: z.string().trim().min(1).max(10_000),
});

const teamSlug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "use lowercase letters, numbers and hyphens only")
  .max(64);

export const createReportProjectSchema = z.object({
  name: z.string().trim().min(1).max(80),
  color: z.string().max(32).optional(),
  isPublic: z.boolean().default(false),
  /** Optional owning team (id, slug, or name); null means shared/unassigned. */
  teamId: ref.nullable().optional(),
});

export const updateReportProjectSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  color: z.string().max(32).optional(),
  isPublic: z.boolean().optional(),
  /** Optional owning team (id, slug, or name); null clears the link. */
  teamId: ref.nullable().optional(),
  sortOrder: z.string().min(1).max(1024).optional(),
});

export const createReportTeamSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: teamSlug.optional(),
  color: z.string().max(32).optional(),
  boardMode: z.enum(TEAM_BOARD_MODES).optional(),
  isPublic: z.boolean().optional(),
  /** Emails of Orbit users. */
  members: z.array(email).max(100).optional(),
  /** Emails of team leads/admins (automatically included in members). */
  leads: z.array(email).max(100).optional(),
});

export const updateReportTeamSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  slug: teamSlug.optional(),
  color: z.string().max(32).optional(),
  boardMode: z.enum(TEAM_BOARD_MODES).optional(),
  isPublic: z.boolean().optional(),
  /** The exact list of members (emails of Orbit users). */
  members: z.array(email).max(100).optional(),
  /** The exact list of team leads/admins (subset of members; any listed lead is kept in members). */
  leads: z.array(email).max(100).optional(),
  sortOrder: z.string().min(1).max(1024).optional(),
});

export const updateReportSettingsSchema = z.object({
  /** https only; null turns the webhook off. */
  webhookUrl: z.string().trim().url().max(2048).startsWith("https://").nullable().optional(),
  /** true makes a new secret (the old one stops working). */
  rotateSecret: z.boolean().optional(),
});

export type CreateReportInput = z.infer<typeof createReportSchema>;
export type UpdateReportInput = z.infer<typeof updateReportSchema>;
export type CreateReportPageInput = z.infer<typeof createReportPageSchema>;
export type UpdateReportPageInput = z.infer<typeof updateReportPageSchema>;
export type CreateReportCommentInput = z.infer<typeof createReportCommentSchema>;
export type UpdateReportCommentInput = z.infer<typeof updateReportCommentSchema>;
export type CreateReportProjectInput = z.infer<typeof createReportProjectSchema>;
export type UpdateReportProjectInput = z.infer<typeof updateReportProjectSchema>;
export type CreateReportTeamInput = z.infer<typeof createReportTeamSchema>;
export type UpdateReportTeamInput = z.infer<typeof updateReportTeamSchema>;
export type UpdateReportSettingsInput = z.infer<typeof updateReportSettingsSchema>;

/** Token scopes for the reports API (REST and MCP). */
export const REPORT_SCOPES = { read: "reports:read", write: "reports:write" } as const;

/**
 * Smart report writing (POST /api/v1/reports/compose, signed-in app only):
 * tidies raw typed or spoken text into a concise Markdown report or tab.
 * Saves nothing; the app creates or updates the report with the result.
 */
export const composeReportSchema = z
  .object({
    /** "report" for a new bug report or feature request, "page" for a tab on one. */
    kind: z.enum(["report", "page"]),
    /** Required when kind is "report". */
    type: z.enum(REPORT_TYPES).optional(),
    title: z.string().trim().max(300).optional(),
    text: z.string().min(1).max(20_000),
  })
  .superRefine((input, ctx) => {
    if (input.kind === "report" && !input.type) {
      ctx.addIssue({ code: "custom", path: ["type"], message: 'is required when kind is "report" (bug, feature or task)' });
    }
    if (!input.text.trim()) ctx.addIssue({ code: "custom", path: ["text"], message: "can't be empty" });
  });

export type ComposeReportInput = z.infer<typeof composeReportSchema>;

export interface ComposeReportResult {
  /** Report title (at most 120 characters) or tab title (at most 60). */
  title: string;
  /** Markdown. */
  body: string;
  /** False when the text came back as sent (nothing to tidy, or the tidy-up was refused). */
  changed: boolean;
}

/** POST /api/v1/reports/transcribe (signed-in app only): speech to text, nothing else. */
export interface TranscribeReportResult {
  text: string;
}
