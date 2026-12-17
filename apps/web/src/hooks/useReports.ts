import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  reportProjectIds,
  reportTeamIds,
  type Report,
  type ReportPage,
  type ReportTeam,
  type ReportsPayload,
  type UpdateReportInput,
  type UpdateReportPageInput,
} from "@orbit/shared";
import { reportsApi } from "../lib/reportsApi";

export const REPORTS_KEY = ["orbit", "reports"] as const;
const EMPTY_TEAMS: ReportTeam[] = [];

/**
 * Writes to one report (or team) go out one after another: pickers send
 * whole lists, so two quick clicks must not reach the server out of order.
 */
const queues = new Map<string, { tail: Promise<unknown>; pending: number }>();

function serial<T>(key: string, send: () => Promise<T>): Promise<T> {
  const q = queues.get(key) ?? { tail: Promise.resolve(), pending: 0 };
  queues.set(key, q);
  q.pending += 1;
  const run = q.tail.catch(() => {}).then(send);
  q.tail = run.finally(() => {
    q.pending -= 1;
    if (q.pending === 0) queues.delete(key);
  });
  return run;
}

/**
 * Another write to this report or team is still queued: its answer is the one
 * to keep. (A finished write has left the count before its onSuccess runs.)
 */
const busy = (key: string) => (queues.get(key)?.pending ?? 0) > 0;

/** Teammates and their AIs change reports too: look again this often while Orbit is open. */
const REFRESH_MS = 30_000;

/**
 * Bug reports and feature requests: one shared board for every Orbit user.
 * Edits show at once (optimistic) and roll back if the server says no.
 */
export function useReports(enabled = true) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: REPORTS_KEY,
    queryFn: reportsApi.list,
    enabled,
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
  });

  const patchCache = (fn: (data: ReportsPayload) => ReportsPayload) => {
    const prev = qc.getQueryData<ReportsPayload>(REPORTS_KEY);
    if (prev) qc.setQueryData(REPORTS_KEY, fn(prev));
    return prev;
  };
  const rollback = (_e: unknown, _v: unknown, ctx: { prev?: ReportsPayload } | undefined) => {
    if (ctx?.prev) qc.setQueryData(REPORTS_KEY, ctx.prev);
  };
  const refresh = () => qc.invalidateQueries({ queryKey: REPORTS_KEY });
  const replaceReport = (report: Report) =>
    patchCache((d) => ({ ...d, reports: d.reports.map((r) => (r.id === report.id ? report : r)) }));

  const createReport = useMutation({
    mutationFn: reportsApi.create,
    onSuccess: ({ report }) => {
      patchCache((d) => ({ ...d, reports: [report, ...d.reports] }));
      void refresh();
    },
  });

  const updateReport = useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateReportInput }) =>
      serial(`report:${id}`, () => {
        // Lists go out as they are now (the latest clicks included), not as they were when queued.
        const current = qc.getQueryData<ReportsPayload>(REPORTS_KEY)?.reports.find((r) => r.id === id);
        const latest = { ...data };
        if (current && latest.projects !== undefined && latest.project === undefined) latest.projects = reportProjectIds(current);
        if (current && latest.teams !== undefined) latest.teams = reportTeamIds(current);
        return reportsApi.update(id, latest);
      }),
    onMutate: async ({ id, data }) => {
      await qc.cancelQueries({ queryKey: REPORTS_KEY });
      const prev = patchCache((d) => ({
        ...d,
        reports: d.reports.map((r) => {
          if (r.id !== id) return r;
          const { project, projects, teams, ...rest } = data;
          const next: Report = { ...r, ...rest } as Report;
          const had = reportProjectIds(r);
          // Same rules as the server: `projects` is the list, `project` alone swaps the primary.
          let ids: string[] | undefined;
          if (projects !== undefined) ids = project ? [project, ...projects.filter((p) => p !== project)] : projects;
          else if (project === null) ids = had.slice(1);
          else if (project !== undefined) ids = had.includes(project) ? [project, ...had.filter((p) => p !== project)] : [project, ...had.slice(1)];
          if (ids) {
            next.projectIds = [...new Set(ids)];
            next.projectId = next.projectIds[0] ?? null;
          }
          if (teams !== undefined) next.teamIds = teams;
          if (data.status && data.status !== r.status) next.statusChangedAt = new Date().toISOString();
          return next;
        }),
      }));
      return { prev };
    },
    onError: rollback,
    // Body edits come back as one report; anything else may move others too.
    onSuccess: ({ report }, vars) => {
      // A later write to it is on its way: don't put this older answer over it.
      if (busy(`report:${vars.id}`)) return;
      replaceReport(report);
      if (Object.keys(vars.data).some((k) => k !== "body" && k !== "title")) void refresh();
    },
  });

  const deleteReport = useMutation({
    mutationFn: (id: string) => reportsApi.remove(id),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: REPORTS_KEY });
      return { prev: patchCache((d) => ({ ...d, reports: d.reports.filter((r) => r.id !== id) })) };
    },
    onError: rollback,
    onSettled: refresh,
  });

  // ---- Extra markdown tabs on a report -------------------------------------
  const patchPages = (reportId: string, fn: (pages: ReportPage[]) => ReportPage[]) =>
    patchCache((d) => ({
      ...d,
      reports: d.reports.map((r) => (r.id === reportId ? { ...r, pages: fn(r.pages ?? []) } : r)),
    }));

  const addPage = useMutation({
    mutationFn: ({ reportId, title, body }: { reportId: string; title: string; body?: string }) =>
      reportsApi.addPage(reportId, { title, body }),
    onSuccess: ({ page }, { reportId }) => {
      patchPages(reportId, (pages) => [...pages.filter((p) => p.id !== page.id), page]);
    },
  });
  const updatePage = useMutation({
    mutationFn: ({ reportId, pageId, data }: { reportId: string; pageId: string; data: UpdateReportPageInput }) =>
      reportsApi.updatePage(reportId, pageId, data),
    onMutate: async ({ reportId, pageId, data }) => {
      await qc.cancelQueries({ queryKey: REPORTS_KEY });
      return { prev: patchPages(reportId, (pages) => pages.map((p) => (p.id === pageId ? { ...p, ...data } : p))) };
    },
    onError: rollback,
  });
  const deletePage = useMutation({
    mutationFn: ({ reportId, pageId }: { reportId: string; pageId: string }) => reportsApi.deletePage(reportId, pageId),
    onMutate: async ({ reportId, pageId }) => {
      await qc.cancelQueries({ queryKey: REPORTS_KEY });
      // A deleted pinned page leaves Overview as the readme.
      const prev = patchCache((d) => ({
        ...d,
        reports: d.reports.map((r) =>
          r.id === reportId
            ? {
                ...r,
                pages: (r.pages ?? []).filter((p) => p.id !== pageId),
                pinnedPageId: r.pinnedPageId === pageId ? null : (r.pinnedPageId ?? null),
              }
            : r
        ),
      }));
      return { prev };
    },
    onError: rollback,
  });

  const createProject = useMutation({ mutationFn: reportsApi.createProject, onSettled: refresh });
  const updateProject = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof reportsApi.updateProject>[1] }) =>
      reportsApi.updateProject(id, data),
    onMutate: async ({ id, data }) => ({
      prev: patchCache((d) => ({ ...d, projects: d.projects.map((p) => (p.id === id ? { ...p, ...data } : p)) })),
    }),
    onError: rollback,
    onSettled: refresh,
  });
  const deleteProject = useMutation({
    mutationFn: (id: string) => reportsApi.deleteProject(id),
    onMutate: async (id) => ({
      prev: patchCache((d) => ({
        ...d,
        projects: d.projects.filter((p) => p.id !== id),
        reports: d.reports.map((r) => {
          const projectIds = reportProjectIds(r).filter((p) => p !== id);
          return { ...r, projectIds, projectId: projectIds[0] ?? null };
        }),
      })),
    }),
    onError: rollback,
    onSettled: refresh,
  });

  // Teams: the owner account only (the server says no to anyone else).
  const createTeam = useMutation({ mutationFn: reportsApi.createTeam, onSettled: refresh });
  const updateTeam = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof reportsApi.updateTeam>[1] }) =>
      serial(`team:${id}`, () => {
        const current = qc.getQueryData<ReportsPayload>(REPORTS_KEY)?.teams?.find((t) => t.id === id);
        return reportsApi.updateTeam(id, current && data.members !== undefined ? { ...data, members: current.members } : data);
      }),
    onMutate: async ({ id, data }) => ({
      prev: patchCache((d) => ({ ...d, teams: (d.teams ?? []).map((t) => (t.id === id ? { ...t, ...data } : t)) })),
    }),
    onError: rollback,
    onSettled: (_data, _err, vars) => {
      if (!busy(`team:${vars.id}`)) void refresh();
    },
  });
  const deleteTeam = useMutation({
    mutationFn: (id: string) => reportsApi.deleteTeam(id),
    onMutate: async (id) => ({
      prev: patchCache((d) => ({
        ...d,
        teams: (d.teams ?? []).filter((t) => t.id !== id),
        reports: d.reports.map((r) => ({ ...r, teamIds: reportTeamIds(r).filter((t) => t !== id) })),
      })),
    }),
    onError: rollback,
    onSettled: refresh,
  });

  const data = query.data;
  const newCounts = useMemo(() => {
    const counts = { bug: 0, feature: 0 };
    for (const r of data?.reports ?? []) if (r.status === "new") counts[r.type] += 1;
    return counts;
  }, [data?.reports]);

  return {
    query,
    reports: data?.reports ?? [],
    projects: data?.projects ?? [],
    teams: data?.teams ?? EMPTY_TEAMS,
    users: data?.users ?? [],
    newCounts,
    createReport,
    updateReport,
    deleteReport,
    addPage,
    updatePage,
    deletePage,
    createProject,
    updateProject,
    deleteProject,
    createTeam,
    updateTeam,
    deleteTeam,
  };
}
