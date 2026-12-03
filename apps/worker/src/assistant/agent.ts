import type { AccountDb } from "../db/account-db";
import { ProjectService } from "../services/project-service";
import { TaskService } from "../services/task-service";
import { buildSystemPrompt } from "./prompt";
import { ASSISTANT_TOOLS, createToolExecutor } from "./tools";
import type { AssistantAction, ChatProvider } from "./types";

export interface AssistantRequest {
  text: string;
  today: string;
  timezone?: string;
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
  const [openTasks, projects] = await Promise.all([
    taskSvc.listTasks({ today: req.today, limit: 80 }),
    projSvc.listProjects(),
  ]);

  const { execute, actions } = createToolExecutor(db, projects, req.today);
  const { reply } = await chat.runToolLoop({
    system: buildSystemPrompt({ today: req.today, timezone: req.timezone, projects, openTasks }),
    userText: req.text,
    tools: ASSISTANT_TOOLS,
    execute,
    maxSteps: 6,
  });

  return {
    reply: reply || (actions.length ? "done" : "i couldn't work out what to do with that"),
    actions,
    provider: chat.id,
    model: chat.model,
  };
}

/** Project names help speech-to-text spell them right. */
export async function transcriptionKeywords(db: AccountDb): Promise<string[]> {
  const projects = await new ProjectService(db).listProjects();
  return projects.map((p) => p.name).slice(0, 50);
}
