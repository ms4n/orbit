import test from "node:test";
import assert from "node:assert/strict";
import {
  REPORT_TYPES,
  REPORT_TYPE_LABELS,
  createReportProjectSchema,
  createReportSchema,
  createReportTeamSchema,
  slugifyTeamName,
  type Report,
  type ReportProject,
  type ReportTeam,
} from "@orbit/shared";
import { isSuperAdminAccount, isSuperAdminEmail, allowedEmails, OWNER_ACCOUNT_ID } from "../src/accounts";
import {
  buildVisibilityContext,
  canViewerMutateProject,
  canViewerMutateReport,
  canViewerReadReport,
  effectiveReportTeamIds,
  filterVisibleProjects,
  filterVisibleTeams,
  isReportPubliclyVisible,
  type VisibilityViewer,
} from "../src/services/report-visibility";

const now = "2026-12-18T12:00:00.000Z";

function makeTeam(overrides: Partial<ReportTeam> & { id: string; name: string }): ReportTeam {
  return {
    slug: slugifyTeamName(overrides.name),
    color: "#3B82F6",
    boardMode: "general",
    isPublic: false,
    sortOrder: "a0",
    members: [],
    ...overrides,
  };
}

function makeProject(overrides: Partial<ReportProject> & { id: string; name: string }): ReportProject {
  return {
    color: "#3B82F6",
    isPublic: false,
    teamId: null,
    sortOrder: "a0",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeReport(overrides: Partial<Report> & { id: string; number: number }): Report {
  return {
    type: "task",
    title: `Item #${overrides.number}`,
    body: "",
    status: "new",
    priority: null,
    projectId: null,
    projectIds: [],
    teamIds: [],
    owners: [],
    reporter: null,
    source: "orbit",
    hiddenFromPublic: false,
    sortOrder: "a0",
    createdBy: "owner@liwip.com",
    createdAt: now,
    updatedAt: now,
    statusChangedAt: now,
    pages: [],
    pinnedPageId: null,
    ...overrides,
  };
}

test("shared schemas support task work item type, team boardMode/slug/isPublic, and project teamId", () => {
  assert.deepEqual([...REPORT_TYPES], ["bug", "feature", "task"]);
  assert.equal(REPORT_TYPE_LABELS.task.one, "Work item");
  assert.equal(REPORT_TYPE_LABELS.task.many, "Work");
  assert.equal(slugifyTeamName("Vendors & Sourcing!!"), "vendors-sourcing");
  assert.equal(slugifyTeamName("   "), "team");

  const workItem = createReportSchema.parse({ type: "task", title: "Prepare Q1 supplier deck", teams: ["sourcing"] });
  assert.equal(workItem.type, "task");
  assert.deepEqual(workItem.teams, ["sourcing"]);

  const team = createReportTeamSchema.parse({
    name: "Engineering",
    slug: "eng-core",
    boardMode: "engineering",
    isPublic: true,
    members: ["dev@liwip.com"],
  });
  assert.equal(team.boardMode, "engineering");
  assert.equal(team.isPublic, true);

  assert.throws(() => createReportTeamSchema.parse({ name: "Bad", slug: "Has Spaces" }));
  assert.throws(() => createReportTeamSchema.parse({ name: "Bad", boardMode: "invalid" }));

  const proj = createReportProjectSchema.parse({ name: "B2B Portal", teamId: "engineering", isPublic: false });
  assert.equal(proj.teamId, "engineering");
});

test("super admin helpers recognize OWNER_EMAIL and SUPER_ADMIN_EMAILS", () => {
  const env = {
    OWNER_EMAIL: "founder@liwip.com",
    SUPER_ADMIN_EMAILS: "ops-lead@liwip.com, cto@liwip.com",
    ALLOWED_EMAILS: "marketing@liwip.com",
  };
  assert.equal(isSuperAdminEmail(env, "FOUNDER@liwip.com"), true);
  assert.equal(isSuperAdminEmail(env, "cto@liwip.com"), true);
  assert.equal(isSuperAdminEmail(env, "marketing@liwip.com"), false);
  assert.equal(isSuperAdminAccount(env, OWNER_ACCOUNT_ID), true);
  assert.equal(isSuperAdminAccount(env, "ops-lead@liwip.com"), true);
  assert.equal(isSuperAdminAccount(env, "marketing@liwip.com"), false);
  assert.equal(allowedEmails(env).has("cto@liwip.com"), true);
});

test("cross-team visibility: super admin sees everything; members only see own team + public cross-team (read-only)", () => {
  const eng = makeTeam({
    id: "t-eng",
    name: "Engineering",
    boardMode: "engineering",
    isPublic: true,
    members: ["dev@liwip.com"],
  });
  const mktPrivate = makeTeam({
    id: "t-mkt",
    name: "Marketing",
    boardMode: "general",
    isPublic: false,
    members: ["mkt@liwip.com"],
  });
  const sourcingPrivate = makeTeam({
    id: "t-src",
    name: "Sourcing",
    boardMode: "general",
    isPublic: false,
    members: ["src@liwip.com"],
  });
  const teams = [eng, mktPrivate, sourcingPrivate];

  const b2bProj = makeProject({ id: "p-b2b", name: "B2B Portal", teamId: "t-eng", isPublic: false });
  const mktLaunchProj = makeProject({ id: "p-launch", name: "Launches", teamId: "t-mkt", isPublic: false });
  const mktPublicProj = makeProject({ id: "p-press", name: "Press Kit", teamId: "t-mkt", isPublic: true });
  const sharedProj = makeProject({ id: "p-shared", name: "Company Wide", teamId: null, isPublic: false });
  const projects = [b2bProj, mktLaunchProj, mktPublicProj, sharedProj];

  const engPublicBug = makeReport({
    id: "r-1",
    number: 1,
    type: "bug",
    projectId: "p-b2b",
    projectIds: ["p-b2b"],
    teamIds: [], // inherits Engineering via p-b2b.teamId!
    hiddenFromPublic: false,
    createdBy: "dev@liwip.com",
  });
  const engHiddenDraft = makeReport({
    id: "r-2",
    number: 2,
    type: "feature",
    projectId: "p-b2b",
    projectIds: ["p-b2b"],
    teamIds: ["t-eng"],
    hiddenFromPublic: true,
    createdBy: "dev@liwip.com",
  });
  const mktPrivateTask = makeReport({
    id: "r-3",
    number: 3,
    type: "task",
    projectId: "p-launch",
    projectIds: ["p-launch"],
    teamIds: ["t-mkt"],
    hiddenFromPublic: false,
    createdBy: "mkt@liwip.com",
  });
  const mktPublicProjTask = makeReport({
    id: "r-4",
    number: 4,
    type: "task",
    projectId: "p-press",
    projectIds: ["p-press"],
    teamIds: ["t-mkt"],
    hiddenFromPublic: false,
    createdBy: "mkt@liwip.com",
  });
  const srcPrivateTask = makeReport({
    id: "r-5",
    number: 5,
    type: "task",
    teamIds: ["t-src"],
    hiddenFromPublic: false,
    createdBy: "src@liwip.com",
  });

  // Effective teams include project-inherited teams
  const projectsById = new Map(projects.map((p) => [p.id, p]));
  assert.deepEqual(effectiveReportTeamIds(engPublicBug, projectsById), ["t-eng"]);

  // 1. Super admin sees & edits everything
  const superAdmin: VisibilityViewer = { email: "founder@liwip.com", isSuperAdmin: true };
  const adminCtx = buildVisibilityContext(superAdmin, projects, teams);
  assert.equal(filterVisibleTeams(superAdmin, teams).length, 3);
  assert.equal(filterVisibleProjects(superAdmin, projects, adminCtx).length, 4);
  for (const r of [engPublicBug, engHiddenDraft, mktPrivateTask, mktPublicProjTask, srcPrivateTask]) {
    assert.equal(canViewerReadReport(superAdmin, r, adminCtx), true);
    assert.equal(canViewerMutateReport(superAdmin, r, adminCtx), true);
  }

  // 2. Marketing member (mkt@liwip.com)
  const mktViewer: VisibilityViewer = { email: "mkt@liwip.com", isSuperAdmin: false };
  const mktCtx = buildVisibilityContext(mktViewer, projects, teams);

  // Visible teams: own team (Marketing) + public team (Engineering), NOT private Sourcing
  assert.deepEqual(
    filterVisibleTeams(mktViewer, teams).map((t) => t.id),
    ["t-eng", "t-mkt"]
  );
  // Visible projects: B2B Portal (public team), Launches (own team), Press Kit (own + public).
  // Unassigned private project (p-shared) is HIDDEN from regular members once any team exists!
  assert.deepEqual(
    filterVisibleProjects(mktViewer, projects, mktCtx).map((p) => p.id),
    ["p-b2b", "p-launch", "p-press"]
  );
  // Project mutation: own team ONLY once teams exist; cannot mutate unassigned or Engineering projects
  assert.equal(canViewerMutateProject(mktViewer, mktLaunchProj, mktCtx), true);
  assert.equal(canViewerMutateProject(mktViewer, sharedProj, mktCtx), false);
  assert.equal(canViewerMutateProject(mktViewer, b2bProj, mktCtx), false);
  assert.equal(canViewerMutateProject(superAdmin, sharedProj, adminCtx), true);

  // Reports:
  // - Engineering public bug (inherited via B2B Portal -> Engineering isPublic): READ ONLY cross-team!
  assert.equal(isReportPubliclyVisible(engPublicBug, mktCtx), true);
  assert.equal(canViewerReadReport(mktViewer, engPublicBug, mktCtx), true);
  assert.equal(canViewerMutateReport(mktViewer, engPublicBug, mktCtx), false);

  // - Engineering hidden draft (hiddenFromPublic = true): INVISIBLE cross-team!
  assert.equal(isReportPubliclyVisible(engHiddenDraft, mktCtx), false);
  assert.equal(canViewerReadReport(mktViewer, engHiddenDraft, mktCtx), false);
  assert.equal(canViewerMutateReport(mktViewer, engHiddenDraft, mktCtx), false);

  // - Own team's private task: READ + MUTATE
  assert.equal(canViewerReadReport(mktViewer, mktPrivateTask, mktCtx), true);
  assert.equal(canViewerMutateReport(mktViewer, mktPrivateTask, mktCtx), true);

  // - Sourcing private task: INVISIBLE cross-team!
  assert.equal(canViewerReadReport(mktViewer, srcPrivateTask, mktCtx), false);
  assert.equal(canViewerMutateReport(mktViewer, srcPrivateTask, mktCtx), false);

  // 3. Engineering dev (dev@liwip.com)
  const devViewer: VisibilityViewer = { email: "dev@liwip.com", isSuperAdmin: false };
  const devCtx = buildVisibilityContext(devViewer, projects, teams);

  // Dev CAN read & edit Engineering's own hidden draft!
  assert.equal(canViewerReadReport(devViewer, engHiddenDraft, devCtx), true);
  assert.equal(canViewerMutateReport(devViewer, engHiddenDraft, devCtx), true);

  // Dev CANNOT read Marketing's private task
  assert.equal(canViewerReadReport(devViewer, mktPrivateTask, devCtx), false);

  // Dev CAN read (but NOT mutate) Marketing's task inside a public project (Press Kit)
  assert.equal(canViewerReadReport(devViewer, mktPublicProjTask, devCtx), true);
  assert.equal(canViewerMutateReport(devViewer, mktPublicProjTask, devCtx), false);

  // If dev is assigned as an owner on a Sourcing task, dev CAN read & mutate it
  const assignedToDev = { ...srcPrivateTask, owners: ["dev@liwip.com"] };
  assert.equal(canViewerReadReport(devViewer, assignedToDev, devCtx), true);
  assert.equal(canViewerMutateReport(devViewer, assignedToDev, devCtx), true);
});

test("legacy no-teams workspace allows all signed-in members to share unscoped reports and unassigned projects", () => {
  const member: VisibilityViewer = { email: "dev@liwip.com", isSuperAdmin: false };
  const unassigned = makeProject({ id: "p-legacy", name: "Legacy", teamId: null, isPublic: false });
  const ctx = buildVisibilityContext(member, [unassigned], []);
  const report = makeReport({ id: "r-legacy", number: 1, createdBy: "owner@liwip.com" });
  assert.equal(canViewerReadReport(member, report, ctx), true);
  assert.equal(canViewerMutateReport(member, report, ctx), true);
  assert.deepEqual(filterVisibleProjects(member, [unassigned], ctx).map((p) => p.id), ["p-legacy"]);
  assert.equal(canViewerMutateProject(member, unassigned, ctx), true);
});
