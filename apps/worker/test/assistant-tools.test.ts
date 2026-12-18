/**
 * The assistant's newer tools (task-tools-extra.ts, the extended create_task,
 * update_task and list_tasks, and the report tool additions) against a real
 * Postgres, plus the agent wiring with a scripted chat provider.
 *
 *   TEST_DATABASE_URL=postgres://... node --import tsx --test test/assistant-tools.test.ts
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createDb, createPool } from "../src/db/client";
import { AccountDb } from "../src/db/account-db";
import type { Env } from "../src/env";
import { runMigrations } from "../src/migrate";
import { ProjectService } from "../src/services/project-service";
import { TaskService } from "../src/services/task-service";
import { ReportService } from "../src/services/report-service";
import { createToolExecutor } from "../src/assistant/tools";
import { EXTRA_TASK_TOOL_NAMES, createExtraTaskToolExecutor, localDate, localTimeToUtc, recurrenceFromArg } from "../src/assistant/task-tools-extra";
import { createReportToolExecutor } from "../src/assistant/report-tools";
import { runAssistant } from "../src/assistant/agent";
import { createChatProvider, createSpeechProvider } from "../src/assistant/providers";
import type { AssistantAction, ChatProvider, ToolCall, ToolLoopInput, ToolResult } from "../src/assistant/types";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const skip = !DATABASE_URL && "TEST_DATABASE_URL is not set";

const TODAY = "2026-12-16";
const TZ = "Asia/Kolkata";

describe("localTimeToUtc", () => {
  test("converts local wall time in the user's zone, DST included", () => {
    assert.equal(localTimeToUtc("2026-12-16T17:00", "Asia/Kolkata")?.toISOString(), "2026-12-16T11:30:00.000Z");
    assert.equal(localTimeToUtc("2026-01-15T09:00", "America/New_York")?.toISOString(), "2026-01-15T14:00:00.000Z");
    assert.equal(localTimeToUtc("2026-07-01T09:00", "America/New_York")?.toISOString(), "2026-07-01T13:00:00.000Z");
    assert.equal(localTimeToUtc("2026-07-01T09:00Z", "America/New_York")?.toISOString(), "2026-07-01T09:00:00.000Z");
    assert.equal(localTimeToUtc("2026-07-01T09:00", "Not/AZone")?.toISOString(), "2026-07-01T09:00:00.000Z");
    assert.equal(localTimeToUtc("5pm", "UTC"), null);
  });

  test("recurrenceFromArg stores the app's rule format", () => {
    assert.equal(recurrenceFromArg(undefined), undefined);
    assert.equal(recurrenceFromArg(null), null);
    assert.deepEqual(JSON.parse(recurrenceFromArg({ freq: "weekly" })!), { freq: "weekly", interval: 1, mode: "scheduled" });
    assert.throws(() => recurrenceFromArg({ freq: "yearly" }), /recurrence/);
  });
});

describe("provider routing", () => {
  const baseEnv = {
    OPENAI_API_KEY: "test-openai-key",
    ANTHROPIC_API_KEY: "test-anthropic-key",
  } as unknown as Env;

  test("routes chat/tool calling to Claude Sonnet 5.5 while keeping OpenAI for speech transcription", () => {
    const chat = createChatProvider({ ...baseEnv, AI_PROVIDER: "anthropic" });
    const speech = createSpeechProvider({ ...baseEnv, AI_PROVIDER: "anthropic" });
    assert.equal(chat.id, "anthropic");
    assert.equal(chat.model, "claude-sonnet-5-5");
    assert.equal(speech.id, "openai");
    assert.equal(speech.model, "gpt-transcribe");
  });

  test("honors explicit AI_MODEL and STT_MODEL overrides", () => {
    const chat = createChatProvider({ ...baseEnv, AI_PROVIDER: "anthropic", AI_MODEL: "claude-opus-5-5" });
    const speech = createSpeechProvider({ ...baseEnv, STT_MODEL: "gpt-4o-transcribe" });
    assert.equal(chat.model, "claude-opus-5-5");
    assert.equal(speech.model, "gpt-4o-transcribe");
  });
});

describe("assistant task and report tools", { skip }, () => {
  const pool = createPool(DATABASE_URL ?? "postgres://unused");
  const DB = createDb(pool);
  const run = Date.now().toString(36);
  const OWNER = `assist-owner-${run}@example.com`;
  const SECOND = `assist-second-${run}@example.com`;
  const env = {
    DB,
    APP_URL: "https://orbit.test",
    OWNER_EMAIL: OWNER,
    ALLOWED_EMAILS: SECOND,
  } as unknown as Env;
  const dbA = new AccountDb(DB, `acct-a-${run}`);
  const dbB = new AccountDb(DB, `acct-b-${run}`);

  /** One command's executors for account `db`, sharing its action list (like runAssistant). */
  async function tools(db: AccountDb) {
    const projSvc = new ProjectService(db);
    const projects = await projSvc.listProjects();
    const basic = createToolExecutor(db, projects, TODAY, [], TZ);
    // One action list for both, as runAssistant does.
    const extra = createExtraTaskToolExecutor(db, { today: TODAY, timezone: TZ, projects, categories: [], actions: basic.actions });
    const call = async (name: string, args: Record<string, unknown>): Promise<ToolResult> =>
      EXTRA_TASK_TOOL_NAMES.has(name) ? extra.execute({ name, args }) : basic.execute({ name, args });
    return { call, actions: basic.actions };
  }
  const out = (r: ToolResult) => r.output as Record<string, unknown>;

  before(async () => {
    await runMigrations(DATABASE_URL!, undefined, () => {});
  });

  after(async () => {
    await pool.end();
  });

  test("create_task: subtask, repeat, time, reminder, labels and section", async () => {
    const projSvc = new ProjectService(dbA);
    const project = await projSvc.createProject({ name: "Home", color: "#8E8E93" });
    await projSvc.createSection({ projectId: project.id, name: "Garden" });
    const { call, actions } = await tools(dbA);

    const parent = await call("create_task", { title: "plan the party", projectName: "Home" });
    assert.equal(parent.ok, true, JSON.stringify(parent.output));
    const parentId = String(out(parent).id);

    const child = await call("create_task", {
      title: "water the plants",
      projectName: "Home",
      section: "Garden",
      parentTaskId: parentId,
      scheduledDate: "2099-01-05",
      scheduledTime: "17:00",
      recurrence: { freq: "weekly", interval: 2 },
      remindAt: "2099-01-05T17:00",
      labels: ["outdoor"],
    });
    assert.equal(child.ok, true, JSON.stringify(child.output));
    assert.equal(out(child).remindAt, "2099-01-05T11:30:00.000Z");

    const task = (await new TaskService(dbA).getTaskById(String(out(child).id)))!;
    assert.equal(task.parentTaskId, parentId);
    assert.equal(task.scheduledTime, "17:00");
    assert.deepEqual(JSON.parse(task.recurrenceRule!), { freq: "weekly", interval: 2, mode: "scheduled" });
    assert.deepEqual(task.labels.map((l) => l.name), ["outdoor"]);
    assert.ok(task.sectionId);
    const reminders = await projSvc.listPendingReminders(task.id);
    assert.equal(reminders.length, 1);

    const types = actions.map((a) => a.type);
    assert.deepEqual(types, ["created", "created", "reminder_set"]);
    assert.equal((actions[1] as { parentTaskId?: string }).parentTaskId, parentId);

    // A reminder in the past: the task still lands, the model hears why.
    const late = await call("create_task", { title: "too late", remindAt: "2020-01-01T09:00" });
    assert.equal(late.ok, true);
    assert.match(String(out(late).reminderError), /already passed/);

    // An unknown section is a clear error that lists the real ones.
    const bad = await call("create_task", { title: "x", projectName: "Home", section: "Attic" });
    assert.equal(bad.ok, false);
    assert.match(JSON.stringify(bad.output), /Garden/);
  });

  test("update_task: appendNotes, labels, repeat off, parent, and undo info", async () => {
    const { call, actions } = await tools(dbA);
    const created = await call("create_task", {
      title: "renew passport",
      notes: "bring photos",
      scheduledDate: "2026-12-20",
      recurrence: { freq: "monthly" },
      labels: ["admin", "errands"],
    });
    const id = String(out(created).id);
    const updated = await call("update_task", {
      taskId: id,
      appendNotes: "and the old passport",
      scheduledDate: "2026-12-22",
      recurrence: null,
      addLabels: ["urgent"],
      removeLabels: ["errands"],
    });
    assert.equal(updated.ok, true, JSON.stringify(updated.output));
    const task = (await new TaskService(dbA).getTaskById(id))!;
    assert.equal(task.description, "bring photos\n\nand the old passport");
    assert.equal(task.recurrenceRule, null);
    assert.deepEqual(task.labels.map((l) => l.name).sort(), ["admin", "urgent"]);
    const last = actions.at(-1) as { type: string; previous?: Record<string, unknown> };
    assert.equal(last.type, "updated");
    assert.deepEqual(last.previous, { scheduledDate: "2026-12-20" });

    const self = await call("update_task", { taskId: id, parentTaskId: id });
    assert.equal(self.ok, false);
  });

  test("list_tasks: agenda, overdue, upcoming, subtasks, completed by day, trash, saved view", async () => {
    const db = new AccountDb(DB, `acct-list-${run}`);
    const { call } = await tools(db);
    const mk = async (args: Record<string, unknown>) => String(out(await call("create_task", args)).id);
    const overdue = await mk({ title: "overdue one", scheduledDate: "2026-12-10" });
    await mk({ title: "today one", scheduledDate: TODAY, priority: 1 });
    await mk({ title: "due soon", deadline: "2026-12-18" });
    await mk({ title: "later one", scheduledDate: "2026-12-30" });
    await mk({ title: "waiting one", status: "waiting" });
    const parent = await mk({ title: "parent" });
    await mk({ title: "child a", parentTaskId: parent });
    const done = await mk({ title: "finished thing" });
    await call("complete_task", { taskId: done });
    const trashed = await mk({ title: "binned" });
    await call("delete_task", { taskId: trashed });

    const agenda = out(await call("list_tasks", { view: "agenda" })) as Record<string, Array<{ title: string }>>;
    assert.deepEqual(agenda.overdue!.map((t) => t.title), ["overdue one"]);
    assert.deepEqual(agenda.scheduledToday!.map((t) => t.title), ["today one"]);
    assert.deepEqual(agenda.dueSoon!.map((t) => t.title), ["due soon"]);
    assert.deepEqual(agenda.waiting!.map((t) => t.title), ["waiting one"]);

    const titles = async (args: Record<string, unknown>) =>
      ((await call("list_tasks", args)).output as Array<{ title: string }>).map((t) => t.title);
    assert.deepEqual(await titles({ view: "overdue" }), ["overdue one"]);
    assert.deepEqual(await titles({ view: "upcoming" }), ["later one"]);
    assert.deepEqual(await titles({ view: "today", parentTaskId: parent }), ["child a"]);
    assert.deepEqual(await titles({ view: "trash" }), ["binned"]);

    const day = localDate(new Date().toISOString(), TZ);
    assert.deepEqual(await titles({ view: "completed", completedFrom: day, completedTo: day }), ["finished thing"]);
    assert.deepEqual(await titles({ view: "completed", completedFrom: "2000-01-01", completedTo: "2000-01-02" }), []);

    await new ProjectService(db).createSavedView({
      name: "Urgent",
      filterAst: { kind: "group", version: 1, logic: "AND", children: [{ kind: "condition", field: "priority", op: "eq", value: 1 }] },
    });
    assert.deepEqual(await titles({ view: "today", savedView: "urgent" }), ["today one"]);
    const missing = await call("list_tasks", { view: "today", savedView: "nope" });
    assert.equal(missing.ok, false);
    assert.match(JSON.stringify(missing.output), /Urgent/);
    void overdue;
  });

  test("reopen_task and restore_task, scoped to the account", async () => {
    const { call, actions } = await tools(dbA);
    const id = String(out(await call("create_task", { title: "file taxes" })).id);
    await call("complete_task", { taskId: id });
    const reopened = await call("reopen_task", { taskId: id });
    assert.equal(reopened.ok, true);
    assert.equal(out(reopened).status, "open");

    await call("delete_task", { taskId: id });
    const restored = await call("restore_task", { taskId: id });
    assert.equal(restored.ok, true);
    assert.equal((await new TaskService(dbA).getTaskById(id))?.deletedAt, null);
    assert.deepEqual(actions.slice(-4).map((a) => a.type), ["completed", "reopened", "deleted", "restored"]);

    // Account B can't see or touch it.
    const other = await tools(dbB);
    assert.equal((await other.call("reopen_task", { taskId: id })).ok, false);
    assert.equal((await other.call("restore_task", { taskId: id })).ok, false);
    assert.equal(other.actions.length, 0);
  });

  test("bulk_update_tasks: moves everything overdue, records undo, never crosses accounts", async () => {
    const db = new AccountDb(DB, `acct-bulk-${run}`);
    const { call, actions } = await tools(db);
    const a = String(out(await call("create_task", { title: "late a", scheduledDate: "2026-12-01" })).id);
    const b = String(out(await call("create_task", { title: "late b", scheduledDate: "2026-12-14", priority: 2 })).id);
    const fine = String(out(await call("create_task", { title: "on time", scheduledDate: "2026-12-20" })).id);
    const otherAccountTask = (await new TaskService(dbB).createTask({ title: "b's task", status: "open", priority: 3, scheduledDate: "2026-12-01" })).id;

    const res = await call("bulk_update_tasks", { selection: "overdue", set: { scheduledDate: "2026-12-17" } });
    assert.equal(res.ok, true, JSON.stringify(res.output));
    assert.equal(out(res).count, 2);
    const svc = new TaskService(db);
    assert.equal((await svc.getTaskById(a))?.scheduledDate, "2026-12-17");
    assert.equal((await svc.getTaskById(b))?.scheduledDate, "2026-12-17");
    assert.equal((await svc.getTaskById(fine))?.scheduledDate, "2026-12-20");
    assert.equal((await new TaskService(dbB).getTaskById(otherAccountTask))?.scheduledDate, "2026-12-01");

    const bulk = actions.at(-1) as Extract<AssistantAction, { type: "bulk_updated" }>;
    assert.equal(bulk.type, "bulk_updated");
    assert.equal(bulk.count, 2);
    assert.deepEqual(
      bulk.previous.sort((x, y) => x.taskId.localeCompare(y.taskId)),
      [
        { taskId: a, scheduledDate: "2026-12-01" },
        { taskId: b, scheduledDate: "2026-12-14" },
      ].sort((x, y) => x.taskId.localeCompare(y.taskId))
    );

    // Ids from another account are ignored, not changed.
    const ids = await call("bulk_update_tasks", { taskIds: [otherAccountTask, fine], set: { priority: 1 } });
    assert.equal(out(ids).count, 1);
    assert.equal((await new TaskService(dbB).getTaskById(otherAccountTask))?.priority, 3);

    assert.equal((await call("bulk_update_tasks", { selection: "overdue", set: {} })).ok, false);
    assert.equal((await call("bulk_update_tasks", { set: { priority: 1 } })).ok, false);
    const none = await call("bulk_update_tasks", { selection: "overdue", set: { scheduledDate: "2026-12-18" } });
    assert.equal(out(none).count, 0);
  });

  test("set_reminder adds and clears; manage_project renames, adds a section, archives", async () => {
    const db = new AccountDb(DB, `acct-misc-${run}`);
    const projSvc = new ProjectService(db);
    await projSvc.createProject({ name: "Work", color: "#8E8E93" });
    const { call, actions } = await tools(db);
    const id = String(out(await call("create_task", { title: "call mom" })).id);
    const set = await call("set_reminder", { taskId: id, at: "2099-03-01T09:30" });
    assert.equal(set.ok, true, JSON.stringify(set.output));
    assert.equal(out(set).remindAt, "2099-03-01T04:00:00.000Z");
    assert.equal((await projSvc.listPendingReminders(id)).length, 1);
    const cleared = await call("set_reminder", { taskId: id, clear: true });
    assert.equal(out(cleared).removed, 1);
    assert.equal((await projSvc.listPendingReminders(id)).length, 0);
    assert.equal((await call("set_reminder", { taskId: id, at: "tomorrow" })).ok, false);

    const renamed = await call("manage_project", { project: "work", rename: "Day Job", addSection: "Meetings" });
    assert.equal(renamed.ok, true, JSON.stringify(renamed.output));
    const [p] = await projSvc.listProjects();
    assert.equal(p?.name, "Day Job");
    assert.deepEqual((await projSvc.listSections(p!.id)).map((s) => s.name), ["Meetings"]);
    const archived = await call("manage_project", { project: "Day Job", archive: true });
    assert.equal(archived.ok, true);
    assert.equal((await projSvc.listProjects()).length, 0);
    assert.ok(actions.some((a) => a.type === "project_updated" && "archived" in a && a.archived));

    const activity = await call("get_activity", { source: "assistant", limit: 5 });
    const entries = activity.output as Array<{ source: string; summary: string }>;
    assert.ok(entries.length > 0);
    assert.ok(entries.every((e) => e.source === "assistant"));
    assert.ok(entries.some((e) => e.summary.includes("call mom")));
  });

  test("report tools: owners, explicit publishing, multi-project, teams, comments and deletes", async () => {
    const actions: AssistantAction[] = [];
    const ownerExec = createReportToolExecutor(env, `assistant:${OWNER}`, actions, () => {}, {
      email: OWNER,
      name: "Owner",
      isOwner: true,
    }).execute;
    const memberExec = createReportToolExecutor(env, `assistant:${SECOND}`, actions, () => {}, {
      email: SECOND,
      name: "Second",
      isOwner: false,
    }).execute;

    // Owner creates two report projects (one public) and a team; non-owner is refused for teams & project publishing.
    const projA = await ownerExec({ name: "manage_report_project", args: { action: "create", name: `Core ${run}`, isPublic: true } });
    assert.equal(projA.ok, true, JSON.stringify(projA.output));
    const projB = await ownerExec({ name: "manage_report_project", args: { action: "create", name: `Portal ${run}` } });
    assert.equal(projB.ok, true, JSON.stringify(projB.output));
    const deniedPubProj = await memberExec({
      name: "manage_report_project",
      args: { action: "update", project: `Portal ${run}`, isPublic: true },
    });
    assert.equal(deniedPubProj.ok, false);
    const deniedTeam = await memberExec({ name: "manage_report_team", args: { action: "create", name: `Ops ${run}` } });
    assert.equal(deniedTeam.ok, false);
    const teamRes = await ownerExec({
      name: "manage_report_team",
      args: { action: "create", name: `Ops ${run}`, members: [OWNER, SECOND] },
    });
    assert.equal(teamRes.ok, true, JSON.stringify(teamRes.output));

    // New reports default to private unless public: true is explicitly passed.
    const created = await ownerExec({
      name: "create_report",
      args: {
        type: "bug",
        title: `Export button broken ${run}`,
        projects: [`Core ${run}`, `Portal ${run}`],
        teams: [`Ops ${run}`],
        reporter: "Asha",
      },
    });
    assert.equal(created.ok, true, JSON.stringify(created.output));
    const number = String(out(created).number);
    const svc = new ReportService(env);
    const initial = await svc.get(number);
    assert.equal(initial.hiddenFromPublic, true);
    assert.equal(initial.projectIds.length, 2);
    assert.equal(initial.teamIds.length, 1);

    const owned = await ownerExec({
      name: "update_report",
      args: { ref: number, owners: [SECOND], status: "in_progress", type: "feature" },
    });
    assert.equal(owned.ok, true, JSON.stringify(owned.output));
    assert.deepEqual((await svc.get(number)).owners, [SECOND]);
    assert.equal((await svc.get(number)).type, "feature");
    const unknown = await ownerExec({ name: "update_report", args: { ref: number, owners: ["nobody@example.com"] } });
    assert.equal(unknown.ok, false);

    const foundByTeam = await ownerExec({ name: "find_reports", args: { team: `Ops ${run}`, reporter: "Asha" } });
    assert.ok((foundByTeam.output as Array<{ number: number }>).some((r) => String(r.number) === number));

    // Explicit publishing and unpublishing of report + tab work via voice for signed-in users.
    const pub = await ownerExec({ name: "update_report", args: { ref: number, public: true } });
    assert.equal(pub.ok, true, JSON.stringify(pub.output));
    assert.equal((await svc.get(number)).hiddenFromPublic, false);
    const priv = await ownerExec({ name: "update_report", args: { ref: number, public: false } });
    assert.equal(priv.ok, true, JSON.stringify(priv.output));
    assert.equal((await svc.get(number)).hiddenFromPublic, true);

    await ownerExec({ name: "add_report_page", args: { ref: number, title: "Notes", body: "hi" } });
    const tabPub = await ownerExec({ name: "update_report_page", args: { ref: number, page: "Notes", public: true } });
    assert.equal(tabPub.ok, true, JSON.stringify(tabPub.output));
    assert.equal((await svc.get(number)).pages[0]?.isPublic, true);
    const tabPriv = await ownerExec({ name: "update_report_page", args: { ref: number, page: "Notes", public: false } });
    assert.equal(tabPriv.ok, true, JSON.stringify(tabPriv.output));
    assert.equal((await svc.get(number)).pages[0]?.isPublic, false);

    // Comment add, edit and delete, plus tab delete and report delete.
    const addedComment = await ownerExec({ name: "add_report_comment", args: { ref: number, body: "first draft" } });
    assert.equal(addedComment.ok, true);
    const commentId = (out(addedComment).comment as { id: string }).id;
    const editedComment = await ownerExec({
      name: "update_report_comment",
      args: { ref: number, commentId, body: "fixed typo" },
    });
    assert.equal(editedComment.ok, true);
    assert.equal((await svc.listComments(number))[0]?.body, "fixed typo");
    const deletedComment = await ownerExec({ name: "delete_report_comment", args: { ref: number, commentId } });
    assert.equal(deletedComment.ok, true);
    assert.equal((await svc.listComments(number)).length, 0);

    const deletedTab = await ownerExec({ name: "delete_report_page", args: { ref: number, page: "Notes" } });
    assert.equal(deletedTab.ok, true);
    assert.equal((await svc.get(number)).pages.length, 0);

    const deletedReport = await ownerExec({ name: "delete_report", args: { ref: number } });
    assert.equal(deletedReport.ok, true);
    await assert.rejects(() => svc.get(number));
  });

  test("task tabs, categories, labels, saved views and project unarchive/sections", async () => {
    const db = new AccountDb(DB, `acct-full-${run}`);
    const projSvc = new ProjectService(db);
    const { call } = await tools(db);
    const createdProj = await call("create_project", { name: "Roadmap" });
    assert.equal(createdProj.ok, true);
    const taskId = String(out(await call("create_task", { title: "ship voice tools", externalUrl: "https://orbit.liwip.com" })).id);
    assert.equal((await new TaskService(db).getTaskById(taskId))?.externalUrl, "https://orbit.liwip.com");

    // Task tab add, append, rename and delete.
    assert.equal((await call("add_task_tab", { taskId, title: "Spec", body: "line 1" })).ok, true);
    assert.equal((await call("update_task_tab", { taskId, tab: "Spec", body: "line 2", title: "Plan" })).ok, true);
    const detail = await new TaskService(db).getTaskDetail(taskId);
    assert.equal(detail?.pages[0]?.title, "Plan");
    assert.match(detail?.pages[0]?.body ?? "", /line 1\n\nline 2/);
    assert.equal((await call("delete_task_tab", { taskId, tab: "Plan" })).ok, true);
    assert.equal((await new TaskService(db).getTaskDetail(taskId))?.pages.length, 0);

    // Project section rename/delete + archive/unarchive.
    assert.equal((await call("manage_project", { project: "Roadmap", addSection: "Backlog" })).ok, true);
    assert.equal((await call("manage_project", { project: "Roadmap", renameSection: { from: "Backlog", to: "Later" } })).ok, true);
    assert.equal((await call("manage_project", { project: "Roadmap", deleteSection: "Later" })).ok, true);
    assert.equal((await call("manage_project", { project: "Roadmap", archive: true })).ok, true);
    assert.equal((await projSvc.listProjects()).length, 0);
    assert.equal((await call("manage_project", { project: "Roadmap", archive: false })).ok, true);
    assert.equal((await projSvc.listProjects()).length, 1);

    // Category, label and saved view CRUD.
    assert.equal((await call("manage_category", { action: "create", name: "Ops" })).ok, true);
    assert.equal((await call("manage_category", { action: "update", category: "Ops", name: "Operations" })).ok, true);
    assert.equal((await call("manage_category", { action: "delete", category: "Operations" })).ok, true);
    assert.equal((await call("manage_label", { action: "create", name: "urgent-call" })).ok, true);
    assert.equal((await call("manage_label", { action: "delete", name: "urgent-call" })).ok, true);

    const viewRes = await call("manage_saved_view", {
      action: "create",
      name: "P1 Roadmap",
      conditions: [
        { field: "priority", op: "eq", value: 1 },
        { field: "projectName", op: "eq", value: "Roadmap" },
      ],
    });
    assert.equal(viewRes.ok, true, JSON.stringify(viewRes.output));
    assert.equal((await projSvc.listSavedViews()).length, 1);
    assert.equal((await call("manage_saved_view", { action: "delete", name: "P1 Roadmap" })).ok, true);
    assert.equal((await projSvc.listSavedViews()).length, 0);
  });

  test("runAssistant offers the new tools and routes them; prompt carries the routing rules", async () => {
    const db = new AccountDb(DB, `acct-agent-${run}`);
    await new TaskService(db).createTask({ title: "old thing", status: "open", priority: 3, scheduledDate: "2026-12-01" });
    let seen: ToolLoopInput | null = null;
    const results: ToolResult[] = [];
    const script: ToolCall[] = [
      { name: "bulk_update_tasks", args: { selection: "overdue", set: { scheduledDate: "2026-12-17" } } },
      { name: "list_tasks", args: { view: "agenda" } },
    ];
    const chat: ChatProvider = {
      id: "fake",
      model: "fake-1",
      async runToolLoop(input) {
        seen = input;
        for (const c of script) results.push(await input.execute(c));
        return { reply: "moved 1 task to thu, dec 17" };
      },
    };
    const res = await runAssistant(db, chat, {
      text: "move everything overdue to tomorrow",
      today: TODAY,
      timezone: TZ,
      reports: { env: env as never, userEmail: OWNER },
    });
    const input = seen as unknown as ToolLoopInput;
    const names = input.tools.map((t) => t.name);
    for (const n of ["bulk_update_tasks", "reopen_task", "restore_task", "set_reminder", "manage_project", "get_activity", "find_similar_reports"]) {
      assert.ok(names.includes(n), `missing tool ${n}`);
    }
    assert.equal(new Set(names).size, names.length, "tool names are unique");
    assert.match(input.system, /what free text is/);
    assert.match(input.system, /find_similar_reports first/);
    assert.ok(results.every((r) => r.ok), JSON.stringify(results));
    assert.deepEqual(res.actions.map((a) => a.type), ["bulk_updated"]);
    const agenda = results[1]!.output as { overdue: unknown[]; scheduledToday: unknown[] };
    assert.equal(agenda.overdue.length, 0);
  });

  test("super-admin multi-team agent tools: name/'me' resolution, list_report_users, and bulk_update_report_projects", async () => {
    const db = new AccountDb(DB, `acct-superadmin-${run}`);
    const superEnv = {
      ...env,
      ALLOWED_EMAILS: `${OWNER}, yash@example.test, dev@example.test, priya@example.test`,
    };
    const svc = new ReportService(superEnv as never);
    // Clean any leftover projects/teams from earlier tests in this run
    const p1 = await svc.createProject({ name: `Legacy A ${run}`, isPublic: true });
    const p2 = await svc.createProject({ name: `Legacy B ${run}`, isPublic: true });
    let seen: ToolLoopInput | null = null;
    const results: ToolResult[] = [];
    const script: ToolCall[] = [
      { name: "list_report_users", args: {} },
      {
        name: "manage_report_team",
        args: {
          action: "create",
          name: `Engineering ${run}`,
          boardMode: "engineering",
          isPublic: false,
          members: ["me", "yash", "dev"],
        },
      },
      {
        name: "bulk_update_report_projects",
        args: {
          projects: [p1.name, p2.name],
          team: `Engineering ${run}`,
          isPublic: false,
        },
      },
      { name: "list_teams", args: {} },
    ];
    const chat: ChatProvider = {
      id: "fake",
      model: "fake-1",
      async runToolLoop(input) {
        seen = input;
        for (const c of script) results.push(await input.execute(c));
        return { reply: "created engineering and assigned 2 projects" };
      },
    };
    await runAssistant(db, chat, {
      text: "create engineering with me, yash and dev and move legacy projects into it",
      today: TODAY,
      timezone: TZ,
      reports: { env: superEnv as never, userEmail: OWNER, isSuperAdmin: true },
    });
    const input = seen as unknown as ToolLoopInput;
    const names = input.tools.map((t) => t.name);
    for (const n of ["list_report_users", "bulk_update_report_projects", "manage_report_team", "manage_report_project"]) {
      assert.ok(names.includes(n), `missing tool ${n}`);
    }
    assert.match(input.system, /super admin: full workspace access/);
    assert.match(input.system, /unassigned report projects/);
    assert.ok(results.every((r) => r.ok), JSON.stringify(results));

    const createdTeam = results[1]!.output as { id: string; members: string[]; boardMode: string; isPublic: boolean };
    assert.deepEqual([...createdTeam.members].sort(), ["dev@example.test", OWNER.toLowerCase(), "yash@example.test"].sort());
    assert.equal(createdTeam.boardMode, "engineering");
    assert.equal(createdTeam.isPublic, false);

    const bulkOut = results[2]!.output as { updatedCount: number; updatedProjects: Array<{ teamId: string | null; isPublic: boolean }> };
    assert.equal(bulkOut.updatedCount, 2);
    assert.ok(bulkOut.updatedProjects.every((p) => p.teamId === createdTeam.id && p.isPublic === false));

    // Non-admin member cannot bulk-publish projects or manage teams
    const memberResults: ToolResult[] = [];
    await runAssistant(db, {
      id: "fake",
      model: "fake-1",
      async runToolLoop(mi) {
        memberResults.push(await mi.execute({ name: "manage_report_team", args: { action: "create", name: "Rogue" } }));
        memberResults.push(
          await mi.execute({
            name: "bulk_update_report_projects",
            args: { projects: [p1.name], isPublic: true },
          })
        );
        return { reply: "blocked" };
      },
    }, {
      text: "make rogue team",
      today: TODAY,
      timezone: TZ,
      reports: { env: superEnv as never, userEmail: "priya@example.test", isSuperAdmin: false },
    });
    assert.equal(memberResults[0]!.ok, false);
    assert.equal(memberResults[1]!.ok, false);
  });

  test("team lead role: lead manages own team members/leads, blocked on isPublic/delete/other teams; multi-team membership works", async () => {
    const db = new AccountDb(DB, `acct-teamlead-${run}`);
    const teamEnv = {
      ...env,
      ALLOWED_EMAILS: `${OWNER}, yash@example.test, dev@example.test, priya@example.test`,
    };
    const svc = new ReportService(teamEnv as never);
    const eng = await svc.createTeam({
      name: `Eng Lead Test ${run}`,
      boardMode: "engineering",
      isPublic: false,
      members: [OWNER, "yash@example.test", "dev@example.test"],
      leads: ["yash@example.test"],
    });
    const mkt = await svc.createTeam({
      name: `Mkt Lead Test ${run}`,
      boardMode: "general",
      isPublic: false,
      members: ["priya@example.test", "dev@example.test"],
      leads: ["priya@example.test"],
    });
    assert.deepEqual(eng.leads, ["yash@example.test"]);
    // Multi-team membership: dev belongs to both Eng and Mkt
    const devViewer = await svc.viewerInfo({ email: "dev@example.test", isSuperAdmin: false });
    assert.ok(devViewer.teamIds.includes(eng.id) && devViewer.teamIds.includes(mkt.id));
    assert.deepEqual(devViewer.leadTeamIds, []);

    const yashViewer = await svc.viewerInfo({ email: "yash@example.test", isSuperAdmin: false });
    assert.deepEqual(yashViewer.leadTeamIds, [eng.id]);

    // Team lead (Yash) CAN add priya to Engineering via assistant, CANNOT publish or delete or edit Marketing
    const leadResults: ToolResult[] = [];
    await runAssistant(
      db,
      {
        id: "fake",
        model: "fake-1",
        async runToolLoop(input) {
          assert.match(input.system, /team lead of/);
          leadResults.push(
            await input.execute({
              name: "manage_report_team",
              args: { action: "update", team: eng.name, addMembers: ["priya"], addLeads: ["dev"] },
            })
          );
          leadResults.push(
            await input.execute({
              name: "manage_report_team",
              args: { action: "update", team: eng.name, isPublic: true },
            })
          );
          leadResults.push(
            await input.execute({
              name: "manage_report_team",
              args: { action: "delete", team: eng.name },
            })
          );
          leadResults.push(
            await input.execute({
              name: "manage_report_team",
              args: { action: "update", team: mkt.name, addMembers: ["yash"] },
            })
          );
          return { reply: "tested team lead" };
        },
      },
      {
        text: "add priya to engineering and make dev a lead",
        today: TODAY,
        timezone: TZ,
        reports: { env: teamEnv as never, userEmail: "yash@example.test", isSuperAdmin: false },
      }
    );
    assert.equal(leadResults[0]!.ok, true, JSON.stringify(leadResults[0]));
    const updatedEng = leadResults[0]!.output as { members: string[]; leads: string[] };
    assert.ok(updatedEng.members.includes("priya@example.test"));
    assert.ok(updatedEng.leads.includes("dev@example.test"));
    assert.equal(leadResults[1]!.ok, false, "team lead cannot publish team");
    assert.equal(leadResults[2]!.ok, false, "team lead cannot delete team");
    assert.equal(leadResults[3]!.ok, false, "team lead cannot edit another team");
  });
});
