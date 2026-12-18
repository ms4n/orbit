/**
 * Which report projects the sidebar shows first. Pure functions (the React
 * hook lives in hooks/useReportProjectRanking.ts), so they are easy to test.
 *
 * Order:
 *   1. Pinned projects, in the order they were pinned.
 *   2. Score: click frecency (each click decays with a 14-day half-life)
 *      plus live activity (open reports, and more for ones created or
 *      updated in the last 7 days), so a fresh browser still surfaces the
 *      busy projects ahead of empty ones.
 *   3. Ties: sortOrder, then name.
 *
 * The sidebar never reshuffles under a cursor or thumb: it shows a snapshot
 * of the order, refreshed only at safe moments (see reconcileSnapshot).
 */

import { reportProjectIds, type Report, type ReportProject } from "@orbit/shared";

export interface ProjectClick {
  count: number;
  lastClickedAt: number;
}

export interface RankingState {
  pins: string[];
  clicks: Record<string, ProjectClick>;
}

export interface ProjectActivity {
  /** New or in progress, every type together. */
  open: number;
  openBugs: number;
  openFeatures: number;
  /** Open work items (type "task", Orbit 2.0 teams). */
  openWork: number;
  total: number;
  /** Open reports created or updated in the last RECENT_WINDOW_MS. */
  recent: number;
  /** Latest createdAt or updatedAt among its reports (ms), or null with none. */
  lastActivityAt: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const CLICK_HALF_LIFE_MS = 14 * DAY_MS;
export const RECENT_WINDOW_MS = 7 * DAY_MS;
export const TOP_N = 5;
/** One fresh click is worth this much against activity (log-scaled). */
const CLICK_WEIGHT = 3;
const RECENT_WEIGHT = 1.5;
/** Old projects are dropped from the click log once it grows past this. */
const MAX_TRACKED = 200;

export const EMPTY_RANKING: RankingState = { pins: [], clicks: {} };

/** Reads a stored state defensively: anything malformed becomes empty. */
export function parseRankingState(raw: string | null | undefined): RankingState {
  if (!raw) return { pins: [], clicks: {} };
  try {
    const data = JSON.parse(raw) as Partial<RankingState> | null;
    const pins = Array.isArray(data?.pins) ? [...new Set(data!.pins.filter((p): p is string => typeof p === "string"))] : [];
    const clicks: Record<string, ProjectClick> = {};
    if (data?.clicks && typeof data.clicks === "object") {
      for (const [id, c] of Object.entries(data.clicks)) {
        if (c && Number.isFinite(c.count) && Number.isFinite(c.lastClickedAt) && c.count > 0) {
          clicks[id] = { count: c.count, lastClickedAt: c.lastClickedAt };
        }
      }
    }
    return { pins, clicks };
  } catch {
    return { pins: [], clicks: {} };
  }
}

export function serializeRankingState(state: RankingState): string {
  return JSON.stringify(state);
}

export function loadRankingState(storage: Pick<Storage, "getItem"> | undefined, key: string): RankingState {
  try {
    return parseRankingState(storage?.getItem(key));
  } catch {
    return { pins: [], clicks: {} };
  }
}

export function saveRankingState(storage: Pick<Storage, "setItem"> | undefined, key: string, state: RankingState): void {
  try {
    storage?.setItem(key, serializeRankingState(state));
  } catch {
    /* storage full or unavailable: the in-memory state still works */
  }
}

/** One more click on a project, now. */
export function recordClick(state: RankingState, projectId: string, now: number): RankingState {
  const prev = state.clicks[projectId];
  // Fold the old count's decay in, so frecency stays a single decayed number.
  const carried = prev ? decayedCount(prev, now) : 0;
  let clicks: Record<string, ProjectClick> = { ...state.clicks, [projectId]: { count: carried + 1, lastClickedAt: now } };
  const ids = Object.keys(clicks);
  if (ids.length > MAX_TRACKED) {
    const keep = ids
      .sort((a, b) => frecency(clicks[b], now) - frecency(clicks[a], now))
      .slice(0, MAX_TRACKED);
    clicks = Object.fromEntries(keep.map((id) => [id, clicks[id]!]));
  }
  return { ...state, clicks };
}

export function togglePin(state: RankingState, projectId: string): RankingState {
  return state.pins.includes(projectId)
    ? { ...state, pins: state.pins.filter((p) => p !== projectId) }
    : { ...state, pins: [...state.pins, projectId] };
}

function decayedCount(click: ProjectClick, now: number): number {
  const age = Math.max(0, now - click.lastClickedAt);
  return click.count * Math.pow(0.5, age / CLICK_HALF_LIFE_MS);
}

/** Click count decayed by recency: halves every 14 days without a click. */
export function frecency(click: ProjectClick | undefined, now: number): number {
  return click ? decayedCount(click, now) : 0;
}

const toMs = (iso: string | undefined) => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

/** Per project: open, recent and total reports, and the latest activity. A report counts in each of its projects. */
export function computeProjectActivity(reports: ReadonlyArray<Report>, now: number): Map<string, ProjectActivity> {
  const out = new Map<string, ProjectActivity>();
  for (const r of reports) {
    const open = r.status === "new" || r.status === "in_progress";
    const created = toMs(r.createdAt);
    const updated = toMs(r.updatedAt);
    const latest = Math.max(created ?? -Infinity, updated ?? -Infinity);
    const recent = open && Number.isFinite(latest) && now - latest <= RECENT_WINDOW_MS;
    for (const id of reportProjectIds(r)) {
      const a = out.get(id) ?? { open: 0, openBugs: 0, openFeatures: 0, openWork: 0, total: 0, recent: 0, lastActivityAt: null };
      a.total += 1;
      if (open) {
        a.open += 1;
        if (r.type === "bug") a.openBugs += 1;
        else if (r.type === "task") a.openWork += 1;
        else a.openFeatures += 1;
      }
      if (recent) a.recent += 1;
      if (Number.isFinite(latest) && (a.lastActivityAt === null || latest > a.lastActivityAt)) a.lastActivityAt = latest;
      out.set(id, a);
    }
  }
  return out;
}

/** A project's unpinned score: frecency plus activity. */
export function projectScore(click: ProjectClick | undefined, activity: ProjectActivity | undefined, now: number): number {
  const clicks = CLICK_WEIGHT * frecency(click, now);
  const busy = activity ? Math.log2(1 + activity.open) + RECENT_WEIGHT * Math.log2(1 + activity.recent) : 0;
  return clicks + busy;
}

const bySortOrder = (a: ReportProject, b: ReportProject) =>
  a.sortOrder < b.sortOrder ? -1 : a.sortOrder > b.sortOrder ? 1 : a.name.localeCompare(b.name);

/** Every project, best first (see the file comment for the order). */
export function rankProjects(
  projects: ReadonlyArray<ReportProject>,
  state: RankingState,
  activity: ReadonlyMap<string, ProjectActivity>,
  now: number
): ReportProject[] {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const pinned = state.pins.flatMap((id) => byId.get(id) ?? []);
  const pinnedIds = new Set(pinned.map((p) => p.id));
  const scored = projects
    .filter((p) => !pinnedIds.has(p.id))
    .map((p) => ({ p, score: projectScore(state.clicks[p.id], activity.get(p.id), now) }));
  scored.sort((a, b) => {
    // Scores within a hair of each other are a tie, so float noise never reorders rows.
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    return bySortOrder(a.p, b.p);
  });
  return [...pinned, ...scored.map((s) => s.p)];
}

/** The first n ids of a ranking. */
export function topIds(ranked: ReadonlyArray<ReportProject>, n = TOP_N): string[] {
  return ranked.slice(0, n).map((p) => p.id);
}

/**
 * The rows the sidebar shows, kept steady between refreshes: the snapshot's
 * order stays as it is, deleted projects drop out, and any free slot is
 * filled from the live ranking. A new click or a busier project never moves
 * a row until the snapshot is taken again.
 */
export function reconcileSnapshot(
  snapshot: ReadonlyArray<string> | null,
  ranked: ReadonlyArray<ReportProject>,
  n = TOP_N
): string[] {
  if (!snapshot) return topIds(ranked, n);
  const live = new Set(ranked.map((p) => p.id));
  const kept = snapshot.filter((id) => live.has(id)).slice(0, n);
  const out = [...kept];
  for (const p of ranked) {
    if (out.length >= n) break;
    if (!out.includes(p.id)) out.push(p.id);
  }
  return out;
}
