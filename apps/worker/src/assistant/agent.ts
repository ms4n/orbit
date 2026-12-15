import type { AccountDb } from "../db/account-db";
import { CategoryService } from "../services/category-service";
import { ProjectService } from "../services/project-service";
import { TaskService } from "../services/task-service";
import { buildSystemPrompt } from "./prompt";
import { ASSISTANT_TOOLS, createToolExecutor } from "./tools";
import { sortTasks } from "./categorize";
import { RECENT_REPORTS, REPORT_TOOLS, REPORT_TOOL_NAMES, compactReport, createReportToolExecutor, fullReport, type ReportToolEnv } from "./report-tools";
import { ReportService } from "../services/report-service";
import type { AssistantAction, ChatProvider, ToolExecutor } from "./types";

export interface AssistantRequest {
  text: string;
  today: string;
  timezone?: string;
  /**
   * Bug reports and feature requests (shared by every signed-in user). Left
   * out, the assistant only works on the account's tasks.
   */
  reports?: {
    env: ReportToolEnv;
    /** The signed-in user's email, recorded as "assistant:<email>". */
    userEmail: string;
    /** The report open on screen, if any: "this", "it" and "the bug" mean it. */
    reportId?: string;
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
  const [openTasks, projects, categories] = await Promise.all([
    taskSvc.listTasks({ today: req.today, limit: 80 }),
    projSvc.listProjects(),
    new CategoryService(db).list(),
  ]);

  const { execute: executeTask, actions } = createToolExecutor(db, projects, req.today, categories);
  let execute: ToolExecutor = executeTask;
  let reportContext: Parameters<typeof buildSystemPrompt>[0]["reports"];
  if (req.reports) {
    const reportSvc = new ReportService(req.reports.env);
    const [all, reportProjects] = await Promise.all([reportSvc.list(), reportSvc.listProjects()]);
    const recent = [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, RECENT_REPORTS);
    const open = req.reports.reportId ? all.find((r) => r.id === req.reports!.reportId) : undefined;
    reportContext = {
      recent: recent.map((r) => compactReport(r, reportProjects)),
      open: open ? fullReport(open, reportProjects) : undefined,
    };
    const reportTools = createReportToolExecutor(req.reports.env, `assistant:${req.reports.userEmail}`, actions);
    execute = (call) => (REPORT_TOOL_NAMES.has(call.name) ? reportTools.execute(call) : executeTask(call));
  }

  const { reply } = await chat.runToolLoop({
    system: buildSystemPrompt({
      today: req.today,
      timezone: req.timezone,
      projects,
      categories,
      openTasks,
      reports: reportContext,
    }),
    userText: req.text,
    tools: req.reports ? [...ASSISTANT_TOOLS, ...REPORT_TOOLS] : ASSISTANT_TOOLS,
    execute,
    maxSteps: req.reports ? 8 : 6,
  });

  // New tasks the model left uncategorized still get sorted.
  const created = actions.flatMap((a) => (a.type === "created" && a.taskId ? [a.taskId] : []));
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

/** Project names help speech-to-text spell them right. */
export async function transcriptionKeywords(db: AccountDb): Promise<string[]> {
  const [projects, categories] = await Promise.all([
    new ProjectService(db).listProjects(),
    new CategoryService(db).list(),
  ]);
  return [...projects.map((p) => p.name), ...categories.map((c) => c.name)].slice(0, 50);
}
