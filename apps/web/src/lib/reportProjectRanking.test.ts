import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Report, ReportProject, ReportStatus, ReportType } from "@orbit/shared";
import {
  CLICK_HALF_LIFE_MS,
  TOP_N,
  computeProjectActivity,
  frecency,
  loadRankingState,
  parseRankingState,
  rankProjects,
  reconcileSnapshot,
  recordClick,
  saveRankingState,
  togglePin,
  topIds,
  type RankingState,
} from "./reportProjectRanking";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-17T10:00:00Z");

function project(id: string, sortOrder: string, name = id): ReportProject {
  return { id, name, color: "#5856D6", isPublic: false, sortOrder, createdAt: "", updatedAt: "" };
}

let n = 0;
function report(projectIds: string[], status: ReportStatus = "new", type: ReportType = "bug", ageDays = 30): Report {
  const at = new Date(NOW - ageDays * DAY).toISOString();
  n += 1;
  return {
    id: `r${n}`,
    number: n,
    type,
    title: `Report ${n}`,
    body: "",
    status,
    priority: null,
    projectId: projectIds[0] ?? null,
    projectIds,
    teamIds: [],
    owners: [],
    reporter: null,
    source: null,
    hiddenFromPublic: false,
    sortOrder: "a",
    createdBy: "test",
    createdAt: at,
    updatedAt: at,
    statusChangedAt: at,
    pages: [],
    pinnedPageId: null,
  };
}

const projects = ["a", "b", "c", "d", "e", "f", "g"].map((id, i) => project(id, String.fromCharCode(97 + i)));
const empty: RankingState = { pins: [], clicks: {} };
const order = (state: RankingState, reports: Report[] = [], now = NOW) =>
  rankProjects(projects, state, computeProjectActivity(reports, now), now).map((p) => p.id);

describe("report project ranking", () => {
  it("falls back to sortOrder, then name, with no signal", () => {
    assert.deepEqual(order(empty), ["a", "b", "c", "d", "e", "f", "g"]);
    const sameOrder = [project("z", "m", "Zeta"), project("y", "m", "Alpha")];
    assert.deepEqual(rankProjects(sameOrder, empty, new Map(), NOW).map((p) => p.id), ["y", "z"]);
  });

  it("always puts pinned projects first, in pin order", () => {
    let state = recordClick(empty, "c", NOW);
    state = recordClick(state, "c", NOW);
    state = togglePin(state, "g");
    state = togglePin(state, "e");
    const ranked = order(state, [report(["a"]), report(["a"]), report(["a"])]);
    assert.deepEqual(ranked.slice(0, 2), ["g", "e"]);
    // Unpinning returns it to the scored order.
    assert.deepEqual(order(togglePin(state, "g")).slice(0, 2), ["e", "c"]);
  });

  it("ignores pins for projects that no longer exist", () => {
    const state = togglePin(empty, "gone");
    assert.equal(order(state)[0], "a");
  });

  it("decays clicks with a 14-day half-life", () => {
    const click = { count: 4, lastClickedAt: NOW - CLICK_HALF_LIFE_MS };
    assert.ok(Math.abs(frecency(click, NOW) - 2) < 1e-9);
    assert.ok(Math.abs(frecency({ count: 4, lastClickedAt: NOW - 2 * CLICK_HALF_LIFE_MS }, NOW) - 1) < 1e-9);
    assert.equal(frecency(undefined, NOW), 0);
  });

  it("prefers a recent click over many stale ones", () => {
    let state: RankingState = { pins: [], clicks: { b: { count: 6, lastClickedAt: NOW - 70 * DAY } } };
    state = recordClick(state, "d", NOW);
    const ranked = order(state);
    assert.ok(ranked.indexOf("d") < ranked.indexOf("b"));
  });

  it("folds decay into the count on each click", () => {
    const first = recordClick(empty, "a", NOW - CLICK_HALF_LIFE_MS);
    const second = recordClick(first, "a", NOW);
    assert.ok(Math.abs(second.clicks.a!.count - 1.5) < 1e-9);
    assert.equal(second.clicks.a!.lastClickedAt, NOW);
  });

  it("boosts projects with open and recent reports on a fresh browser", () => {
    const reports = [
      report(["f"], "new"),
      report(["f"], "in_progress"),
      report(["g"], "new", "feature", 1),
      report(["e"], "done"),
      report(["e"], "done"),
    ];
    const ranked = order(empty, reports);
    // g has one fresh open report, f two older ones; e only done ones (no boost).
    assert.deepEqual(ranked.slice(0, 2), ["g", "f"]);
    assert.ok(ranked.indexOf("e") > ranked.indexOf("a"));
  });

  it("counts activity per project, including multi-project reports", () => {
    const activity = computeProjectActivity(
      [report(["a", "b"], "new", "bug", 2), report(["a"], "in_progress", "feature"), report(["a"], "done")],
      NOW
    );
    assert.deepEqual(
      { ...activity.get("a"), lastActivityAt: undefined },
      { open: 2, openBugs: 1, openFeatures: 1, openWork: 0, total: 3, recent: 1, lastActivityAt: undefined }
    );
    assert.equal(activity.get("b")?.open, 1);
    assert.equal(activity.get("a")?.lastActivityAt, NOW - 2 * DAY);
  });

  it("caps the top list at N", () => {
    const ranked = rankProjects(projects, empty, new Map(), NOW);
    assert.equal(topIds(ranked).length, TOP_N);
    assert.deepEqual(topIds(ranked, 2), ["a", "b"]);
  });

  it("keeps the snapshot steady until it is taken again", () => {
    const snapshot = topIds(rankProjects(projects, empty, new Map(), NOW));
    assert.deepEqual(snapshot, ["a", "b", "c", "d", "e"]);
    // g becomes the hottest project...
    const state = recordClick(recordClick(empty, "g", NOW), "g", NOW);
    const ranked = rankProjects(projects, state, new Map(), NOW);
    assert.equal(ranked[0]!.id, "g");
    // ...but the visible rows don't move,
    assert.deepEqual(reconcileSnapshot(snapshot, ranked), snapshot);
    // until the snapshot is refreshed (drawer closed, pin toggled).
    assert.deepEqual(reconcileSnapshot(null, ranked).slice(0, 1), ["g"]);
  });

  it("drops deleted projects from the snapshot and fills the gap", () => {
    const remaining = projects.filter((p) => p.id !== "c");
    const ranked = rankProjects(remaining, empty, new Map(), NOW);
    assert.deepEqual(reconcileSnapshot(["a", "b", "c", "d", "e"], ranked), ["a", "b", "d", "e", "f"]);
  });

  it("round-trips through storage and survives bad data", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const state = togglePin(recordClick(empty, "a", NOW), "b");
    saveRankingState(storage, "k", state);
    assert.deepEqual(loadRankingState(storage, "k"), state);
    assert.deepEqual(parseRankingState("not json"), empty);
    assert.deepEqual(parseRankingState(JSON.stringify({ pins: [1, "x", "x"], clicks: { y: { count: "2" } } })), {
      pins: ["x"],
      clicks: {},
    });
    assert.deepEqual(loadRankingState(undefined, "k"), empty);
  });
});
