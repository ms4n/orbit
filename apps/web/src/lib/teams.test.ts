import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Report, ReportProject, ReportTeam } from "@orbit/shared";
import {
  ALL_TEAMS,
  boardTypes,
  canEditReport,
  effectiveTeamIds,
  findTeam,
  isValidSlug,
  orderTeams,
  previewSlug,
  publicBoardUrl,
  resolveActiveTeam,
  resolveSidebarTeams,
  teamProjects,
  viewerTeamSummary,
} from "./teams";

const team = (id: string, slug: string, members: string[] = [], isPublic = false): ReportTeam => ({
  id,
  name: slug,
  slug,
  color: "blue",
  boardMode: "engineering",
  isPublic,
  sortOrder: "a",
  members,
});

const project = (id: string, teamId: string | null): Pick<ReportProject, "teamId"> & { id: string } => ({ id, teamId });

const report = (over: Partial<Report>): Report =>
  ({
    id: "r1",
    number: 1,
    type: "task",
    title: "t",
    body: "",
    status: "new",
    priority: null,
    projectId: null,
    projectIds: [],
    teamIds: [],
    owners: [],
    reporter: null,
    source: null,
    hiddenFromPublic: false,
    sortOrder: "a",
    createdBy: "someone@x.com",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    statusChangedAt: "2026-01-01T00:00:00Z",
    pages: [],
    pinnedPageId: null,
    ...over,
  }) as Report;

describe("team workspaces", () => {
  it("maps board modes to item types", () => {
    assert.deepEqual(boardTypes("engineering"), ["bug", "feature"]);
    assert.deepEqual(boardTypes("general"), ["task"]);
    assert.deepEqual(boardTypes("all"), ["bug", "feature", "task"]);
  });

  it("finds teams by slug or id, never for All teams", () => {
    const teams = [team("t1", "engineering"), team("t2", "marketing")];
    assert.equal(findTeam(teams, "Marketing")?.id, "t2");
    assert.equal(findTeam(teams, "t1")?.slug, "engineering");
    assert.equal(findTeam(teams, ALL_TEAMS), undefined);
    assert.equal(findTeam(teams, "gone"), undefined);
  });

  it("counts a project's team as the item's team", () => {
    const byId = new Map([["p1", project("p1", "t2")]]);
    assert.deepEqual(effectiveTeamIds(report({ teamIds: ["t1"], projectIds: ["p1"], projectId: "p1" }), byId), ["t1", "t2"]);
    assert.deepEqual(effectiveTeamIds(report({ teamIds: ["t2"], projectIds: ["p1"], projectId: "p1" }), byId), ["t2"]);
  });

  it("resolves the workspace: wanted, then own team, then first, then all", () => {
    const teams = [team("t1", "engineering"), team("t2", "marketing")];
    assert.equal(resolveActiveTeam("marketing", teams, ["t1"]), "marketing");
    assert.equal(resolveActiveTeam("gone", teams, ["t2"]), "marketing");
    assert.equal(resolveActiveTeam(null, teams, []), "engineering");
    assert.equal(resolveActiveTeam(null, [], []), ALL_TEAMS);
    assert.equal(resolveActiveTeam(ALL_TEAMS, teams, ["t1"]), ALL_TEAMS);
  });

  it("lets owners, creators, members and super admins edit; cross-team items stay read-only", () => {
    const byId = new Map([["p1", project("p1", "t2")]]);
    const item = report({ teamIds: [], projectIds: ["p1"], projectId: "p1" });
    const viewer = { email: "me@x.com", isSuperAdmin: false, teamIds: ["t1"] };
    assert.equal(canEditReport(viewer, item, byId, 2), false);
    assert.equal(canEditReport({ ...viewer, teamIds: ["t2"] }, item, byId, 2), true);
    assert.equal(canEditReport({ ...viewer, isSuperAdmin: true }, item, byId, 2), true);
    assert.equal(canEditReport(viewer, { ...item, owners: ["ME@x.com"] }, byId, 2), true);
    assert.equal(canEditReport(viewer, { ...item, createdBy: "me@x.com" }, byId, 2), true);
    assert.equal(canEditReport(undefined, item, byId, 2), true);
    assert.equal(canEditReport(viewer, report({}), new Map(), 0), true);
  });

  it("strictly scopes a team's projects to that team (Option A)", () => {
    const projects = [project("a", null), project("b", "t1"), project("c", "t2")];
    assert.deepEqual(teamProjects(projects, "t1").map((p) => p.id), ["b"]);
    assert.equal(teamProjects(projects, null).length, 3);
  });

  it("adapts sidebar team sections for 0-team, 1-team, public cross-team, and super-admin workspaces", () => {
    // 0 teams -> single All Work row, no Teams heading, no All teams row
    const empty = resolveSidebarTeams([], true);
    assert.equal(empty.showAllWorkRow, true);
    assert.equal(empty.showTeamsHeading, false);
    assert.equal(empty.showAllTeamsRow, false);

    // 1-team Marketing member with Engineering private -> just Marketing, zero team chrome
    const priyaPrivate = resolveSidebarTeams([{ key: "mkt", mine: true, isPublic: false }], false);
    assert.equal(priyaPrivate.showAllWorkRow, false);
    assert.equal(priyaPrivate.showTeamsHeading, false);
    assert.equal(priyaPrivate.showAllTeamsRow, false);
    assert.equal(priyaPrivate.primary.length, 1);
    assert.equal(priyaPrivate.publicOthers.length, 0);

    // 1-team Marketing member with Engineering public -> Your teams + Public teams, still no All teams
    const priyaPublic = resolveSidebarTeams(
      [
        { key: "mkt", mine: true, isPublic: false },
        { key: "eng", mine: false, isPublic: true },
      ],
      false
    );
    assert.equal(priyaPublic.showTeamsHeading, true);
    assert.equal(priyaPublic.teamsHeading, "Your teams");
    assert.equal(priyaPublic.showAllTeamsRow, false);
    assert.equal(priyaPublic.primary.length, 1);
    assert.equal(priyaPublic.publicOthers.length, 1);

    // Super admin with 2+ teams -> Teams heading + all teams + All teams row
    const admin = resolveSidebarTeams(
      [
        { key: "eng", mine: true, isPublic: false },
        { key: "mkt", mine: false, isPublic: false },
      ],
      true
    );
    assert.equal(admin.showTeamsHeading, true);
    assert.equal(admin.teamsHeading, "Teams");
    assert.equal(admin.showAllTeamsRow, true);
    assert.equal(admin.primary.length, 2);
    assert.equal(admin.publicOthers.length, 0);
  });

  it("formats short viewer team summary for the account row", () => {
    const teams = [
      { id: "t1", name: "Engineering" },
      { id: "t2", name: "Marketing" },
      { id: "t3", name: "Sourcing" },
    ];
    assert.equal(viewerTeamSummary(teams, { isSuperAdmin: false, teamIds: ["t2"] }), "Marketing");
    assert.equal(viewerTeamSummary(teams, { isSuperAdmin: true, teamIds: ["t1"] }), "Super admin · Engineering");
    assert.equal(viewerTeamSummary(teams, { isSuperAdmin: true, teamIds: [] }), "Super admin");
    assert.equal(viewerTeamSummary(teams, { isSuperAdmin: false, teamIds: ["t1", "t2", "t3"] }), "Engineering +2");
    assert.equal(viewerTeamSummary(teams, { isSuperAdmin: false, teamIds: [] }), undefined);
  });

  it("orders own teams first", () => {
    const teams = [team("t1", "a"), team("t2", "b"), team("t3", "c")];
    const { mine, others } = orderTeams(teams, ["t3"]);
    assert.deepEqual(mine.map((t) => t.id), ["t3"]);
    assert.deepEqual(others.map((t) => t.id), ["t1", "t2"]);
  });

  it("builds public links and slugs", () => {
    assert.equal(publicBoardUrl("eng", "https://o.test"), "https://o.test/board?team=eng");
    assert.equal(publicBoardUrl(null, "https://o.test"), "https://o.test/board");
    assert.equal(previewSlug("  Sourcing & QC "), "sourcing-qc");
    assert.equal(isValidSlug("sourcing-qc"), true);
    assert.equal(isValidSlug("Bad Slug"), false);
  });
});
