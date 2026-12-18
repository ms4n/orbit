import type { AccountDb } from "../db/account-db";
import { CategoryService } from "../services/category-service";
import { ProjectService } from "../services/project-service";
import { TaskService } from "../services/task-service";
import { buildSystemPrompt } from "./prompt";
import { ASSISTANT_TOOLS, createToolExecutor } from "./tools";
import { EXTRA_TASK_TOOLS, EXTRA_TASK_TOOL_NAMES, createExtraTaskToolExecutor } from "./task-tools-extra";
import { sortTasks } from "./categorize";
import { RECENT_REPORTS, REPORT_TOOLS, REPORT_TOOL_NAMES, compactReport, createReportToolExecutor, fullReport, type ReportToolEnv } from "./report-tools";
import { isSuperAdminEmail } from "../accounts";
import { ReportService } from "../services/report-service";
import type { VisibilityViewer } from "../services/report-visibility";
import type { AssistantAction, AssistantImageInput, ChatProvider, ToolExecutor } from "./types";

export interface AssistantAttachment {
  url: string;
  name: string;
  contentType: string;
}

export interface AssistantRequest {
  text: string;
  today: string;
  timezone?: string;
  /** Optional uploaded images/files pasted into the assistant box. */
  attachments?: AssistantAttachment[];
  /** Optional decoded image payloads for multimodal model vision. */
  images?: AssistantImageInput[];
  /**
   * Bug reports and feature requests (shared by every signed-in user). Left
   * out, the assistant only works on the account's tasks.
   */
  reports?: {
    env: ReportToolEnv;
    /** The signed-in user's email, recorded as "assistant:<email>". */
    userEmail: string;
    /** Optional display name for comment attribution. */
    userName?: string;
    /** True when the signed-in user is the owner or a configured super admin. */
    isSuperAdmin?: boolean;
    /** Legacy alias for isSuperAdmin (from PR #9 callers). */
    isOwner?: boolean;
    /** The report open on screen, if any: "this", "it" and "the bug" mean it. */
    reportId?: string;
    /** The report project workspace open on screen, if any. */
    reportProjectId?: string;
    /** The team currently selected in the UI (id, slug, or name), if any. */
    activeTeam?: string;
  };
}

export interface AssistantResponse {
  reply: string;
  actions: AssistantAction[];
  provider: string;
  model: string;
}

/**
 * Runs one user command: load workspace context, let the model call tools,
 * return what happened. Everything (context and tools) goes through `db`, the
 * signed-in account's AccountDb, so the model only sees and touches that account.
 */
export async function runAssistant(
  db: AccountDb,
  chat: ChatProvider,
  req: AssistantRequest
): Promise<AssistantResponse> {
  const taskSvc = new TaskService(db);
  const projSvc = new ProjectService(db);
  const [openTasks, projects, categories, labels, savedViews, sections] = await Promise.all([
    taskSvc.listTasks({ today: req.today, limit: 80 }),
    projSvc.listProjects(),
    new CategoryService(db).list(),
    projSvc.listLabels(),
    projSvc.listSavedViews(),
    projSvc.listSections(),
  ]);

  const { execute: executeBasic, actions } = createToolExecutor(db, projects, req.today, categories, req.timezone);
  const extraTools = createExtraTaskToolExecutor(db, {
    today: req.today,
    timezone: req.timezone,
    projects,
    categories,
    actions,
    chat,
  });
  const executeTask: ToolExecutor = (call) =>
    EXTRA_TASK_TOOL_NAMES.has(call.name) ? extraTools.execute(call) : executeBasic(call);
  let execute: ToolExecutor = executeTask;
  let reportContext: Parameters<typeof buildSystemPrompt>[0]["reports"];
  if (req.reports) {
    const reportSvc = new ReportService(req.reports.env);
    const isSuperAdmin =
      req.reports.isSuperAdmin ?? req.reports.isOwner ?? isSuperAdminEmail(req.reports.env, req.reports.userEmail);
    const viewer: VisibilityViewer = { email: req.reports.userEmail, isSuperAdmin };
    const [all, reportProjects, reportTeams] = await Promise.all([
      reportSvc.list({}, viewer),
      reportSvc.listProjects(viewer),
      reportSvc.listTeams(viewer),
    ]);
    const recent = [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, RECENT_REPORTS);
    const open = req.reports.reportId ? all.find((r) => r.id === req.reports!.reportId) : undefined;
    const activeProject = req.reports.reportProjectId
      ? reportProjects.find((p) => p.id === req.reports!.reportProjectId)?.name
      : undefined;
    const teamNameById = new Map(reportTeams.map((t) => [t.id, t.name]));
    const activeTeam = req.reports.activeTeam
      ? reportTeams.find((t) => {
          const needle = req.reports!.activeTeam!.trim().toLowerCase();
          return t.id === req.reports!.activeTeam || t.slug.toLowerCase() === needle || t.name.toLowerCase() === needle;
        })
      : undefined;
    const callerEmail = req.reports.userEmail.trim().toLowerCase();
    const callerTeams = reportTeams.filter((t) => t.members.includes(callerEmail)).map((t) => t.name);
    const callerLeadTeams = reportTeams.filter((t) => (t.leads ?? []).includes(callerEmail)).map((t) => t.name);
    const unassignedProjects = reportProjects.filter((p) => p.teamId == null).map((p) => p.name);
    reportContext = {
      recent: recent.map((r) => compactReport(r, reportProjects, reportTeams)),
      open: open ? fullReport(open, reportProjects, undefined, reportTeams) : undefined,
      projects: reportProjects.map((p) => {
        const teamPart = p.teamId && teamNameById.has(p.teamId) ? `, team=${teamNameById.get(p.teamId)}` : ", unassigned";
        return `${p.name} (${p.isPublic ? "public" : "private"}${teamPart})`;
      }),
      teams: reportTeams.map((t) => ({
        name: t.name,
        slug: t.slug,
        boardMode: t.boardMode,
        isPublic: t.isPublic,
        members: t.members,
        leads: t.leads ?? [],
      })),
      activeTeam: activeTeam ? `${activeTeam.name} (${activeTeam.slug}, mode=${activeTeam.boardMode})` : undefined,
      activeProject,
      callerEmail,
      callerTeams,
      callerLeadTeams,
      unassignedProjects,
      isSuperAdmin,
      isOwner: isSuperAdmin,
      people: reportSvc.users().map((u) => (u.name ? `${u.name} <${u.email}>` : u.email)),
    };
    const reportTools = createReportToolExecutor(
      req.reports.env,
      `assistant:${req.reports.userEmail}`,
      actions,
      undefined,
      { name: req.reports.userName, email: req.reports.userEmail, isSuperAdmin, isOwner: isSuperAdmin }
    );
    execute = (call) => (REPORT_TOOL_NAMES.has(call.name) ? reportTools.execute(call) : executeTask(call));
  }

  const attachmentLines =
    req.attachments && req.attachments.length > 0
      ? `\n\n[Attached files already uploaded to Orbit; embed using these exact markdown links when relevant:\n${req.attachments
          .map((a) => (a.contentType.startsWith("image/") ? `- ![${a.name}](${a.url})` : `- [${a.name}](${a.url})`))
          .join("\n")}]`
      : "";
  const userText = `${req.text.trim() || "Attached file(s)."}${attachmentLines}`;

  const { reply } = await chat.runToolLoop({
    system: buildSystemPrompt({
      today: req.today,
      timezone: req.timezone,
      projects,
      categories,
      openTasks,
      labels: labels.map((l) => l.name),
      savedViews: savedViews.map((v) => v.name),
      sections: sections.map((sec) => ({ project: projects.find((p) => p.id === sec.projectId)?.name, name: sec.name })),
      reports: reportContext,
    }),
    userText,
    images: req.images,
    tools: req.reports ? [...ASSISTANT_TOOLS, ...EXTRA_TASK_TOOLS, ...REPORT_TOOLS] : [...ASSISTANT_TOOLS, ...EXTRA_TASK_TOOLS],
    execute,
    maxSteps: req.reports ? 12 : 8,
  });

  // New tasks the model left uncategorized still get sorted (subtasks don't, as in the app).
  const created = actions.flatMap((a) =>
    a.type === "created" && a.taskId && !("parentTaskId" in a && a.parentTaskId) ? [a.taskId] : []
  );
  if (created.length > 0 && categories.length > 0) {
    await sortTasks(db, chat, created).catch(() => 0);
  }

  return {
    reply: reply || (actions.length ? "done" : "i couldn't work out what to do with that"),
    actions,
    provider: chat.id,
    model: chat.model,
  };
}

/** Project, category, report project and team names help speech-to-text spell them right. */
export async function transcriptionKeywords(db: AccountDb, reportEnv?: ReportToolEnv): Promise<string[]> {
  const [projects, categories] = await Promise.all([
    new ProjectService(db).listProjects(),
    new CategoryService(db).list(),
  ]);
  const extra: string[] = [];
  if (reportEnv) {
    try {
      const reportSvc = new ReportService(reportEnv);
      const [rProjects, rTeams] = await Promise.all([reportSvc.listProjects(), reportSvc.listTeams()]);
      extra.push(...rProjects.map((p) => p.name), ...rTeams.map((t) => t.name));
    } catch {}
  }
  return [...new Set([...extra, ...projects.map((p) => p.name), ...categories.map((c) => c.name)])].slice(0, 50);
}
