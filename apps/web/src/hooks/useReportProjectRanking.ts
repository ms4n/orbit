import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Report, ReportProject } from "@orbit/shared";
import { perAccountKey } from "../lib/account";
import {
  TOP_N,
  computeProjectActivity,
  loadRankingState,
  rankProjects,
  reconcileSnapshot,
  recordClick as addClick,
  saveRankingState,
  togglePin as flipPin,
  topIds,
  type ProjectActivity,
  type RankingState,
} from "../lib/reportProjectRanking";

const storage = () => (typeof localStorage === "undefined" ? undefined : localStorage);

export interface ReportProjectRanking {
  /** Every report project, best first. */
  ranked: ReportProject[];
  /** The sidebar's rows: a steady snapshot of the best TOP_N (see refresh). */
  top: ReportProject[];
  activity: ReadonlyMap<string, ProjectActivity>;
  isPinned: (projectId: string) => boolean;
  /** Pins or unpins, and re-ranks the sidebar at once (the person asked for it). */
  togglePin: (projectId: string) => void;
  /** Counts a visit. The sidebar's order doesn't move until the next refresh. */
  recordClick: (projectId: string) => void;
  /** Takes a new snapshot of the order: call it only when no row is under a finger or cursor. */
  refresh: () => void;
}

/**
 * Report project ranking for the signed-in account: pins and clicks are kept
 * in localStorage per account; activity comes from the live reports.
 */
export function useReportProjectRanking(projects: ReportProject[], reports: Report[]): ReportProjectRanking {
  const key = perAccountKey("orbit_report_project_rank");
  const [state, setState] = useState<RankingState>(() => loadRankingState(storage(), key));
  // The order shown, frozen once projects arrive; null means "take it again".
  const [snapshot, setSnapshot] = useState<string[] | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const keyRef = useRef(key);
  useEffect(() => {
    if (keyRef.current === key) return;
    keyRef.current = key;
    const next = loadRankingState(storage(), key);
    stateRef.current = next;
    setState(next);
    setSnapshot(null);
  }, [key]);

  const update = useCallback((fn: (s: RankingState) => RankingState) => {
    const next = fn(stateRef.current);
    stateRef.current = next;
    setState(next);
    saveRankingState(storage(), keyRef.current, next);
  }, []);

  const activity = useMemo(() => computeProjectActivity(reports, Date.now()), [reports]);
  const ranked = useMemo(() => rankProjects(projects, state, activity, Date.now()), [projects, state, activity]);

  useEffect(() => {
    if (snapshot === null && projects.length > 0) setSnapshot(topIds(ranked, TOP_N));
  }, [snapshot, projects.length, ranked]);

  const top = useMemo(() => {
    const byId = new Map(projects.map((p) => [p.id, p]));
    return reconcileSnapshot(snapshot, ranked, TOP_N).flatMap((id) => byId.get(id) ?? []);
  }, [snapshot, ranked, projects]);

  const refresh = useCallback(() => setSnapshot(null), []);

  // Coming back to the tab is a safe moment too: nothing is under the cursor yet.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  const pins = useMemo(() => new Set(state.pins), [state.pins]);

  return {
    ranked,
    top,
    activity,
    isPinned: useCallback((id: string) => pins.has(id), [pins]),
    togglePin: useCallback(
      (id: string) => {
        update((s) => flipPin(s, id));
        refresh();
      },
      [update, refresh]
    ),
    recordClick: useCallback((id: string) => update((s) => addClick(s, id, Date.now())), [update]),
    refresh,
  };
}
