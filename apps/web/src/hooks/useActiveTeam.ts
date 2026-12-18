import { useCallback, useEffect, useState } from "react";
import type { ReportTeam } from "@orbit/shared";
import { ACTIVE_TEAM_STORAGE_KEY, ALL_TEAMS, resolveActiveTeam } from "../lib/teams";

function readStored(): string | null {
  try {
    return localStorage.getItem(ACTIVE_TEAM_STORAGE_KEY);
  } catch {
    return null;
  }
}

function store(key: string) {
  try {
    localStorage.setItem(ACTIVE_TEAM_STORAGE_KEY, key);
  } catch {
    /* storage unavailable */
  }
}

/** The ?team= the page opened with, if any. */
export function initialTeamParam(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("team");
}

/**
 * The team workspace on the board: a team's slug or ALL_TEAMS. It opens on
 * ?team=, else the last one picked (localStorage `orbit.activeTeam`), else
 * the viewer's own first team, else the first visible team, else All teams.
 * While the board is on screen the address carries ?team=<key>.
 */
export function useActiveTeam(
  teams: ReadonlyArray<Pick<ReportTeam, "id" | "slug">>,
  viewerTeamIds: readonly string[],
  /** The teams have loaded: until then the wanted key is kept as is. */
  ready: boolean,
  onBoard: boolean
): [string, (key: string) => void] {
  const [wanted, setWanted] = useState<string | null>(() => initialTeamParam() ?? readStored());
  const active = ready ? resolveActiveTeam(wanted, teams, viewerTeamIds) : (wanted ?? ALL_TEAMS);

  // A team that's gone (or a first visit) settles on the resolved one, and remembers it.
  useEffect(() => {
    if (ready && active !== wanted) {
      setWanted(active);
      store(active);
    }
  }, [ready, active, wanted]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const current = url.searchParams.get("team");
    const next = onBoard ? active : null;
    if (current === next) return;
    if (next) url.searchParams.set("team", next);
    else url.searchParams.delete("team");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [onBoard, active]);

  const select = useCallback((key: string) => {
    setWanted(key);
    store(key);
  }, []);

  return [active, select];
}
