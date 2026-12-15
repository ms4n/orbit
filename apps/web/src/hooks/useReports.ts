import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Report, ReportPage, ReportsPayload, UpdateReportInput, UpdateReportPageInput } from "@orbit/shared";
import { reportsApi } from "../lib/reportsApi";

export const REPORTS_KEY = ["orbit", "reports"] as const;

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
    mutationFn: ({ id, data }: { id: string; data: UpdateReportInput }) => reportsApi.update(id, data),
    onMutate: async ({ id, data }) => {
      await qc.cancelQueries({ queryKey: REPORTS_KEY });
      const prev = patchCache((d) => ({
        ...d,
        reports: d.reports.map((r) => {
          if (r.id !== id) return r;
          const { project, ...rest } = data;
          const next: Report = { ...r, ...rest } as Report;
          if (project !== undefined) next.projectId = project;
          if (data.status && data.status !== r.status) next.statusChangedAt = new Date().toISOString();
          return next;
        }),
      }));
      return { prev };
    },
    onError: rollback,
    // Body edits come back as one report; anything else may move others too.
    onSuccess: ({ report }, vars) => {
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
        reports: d.reports.map((r) => (r.projectId === id ? { ...r, projectId: null } : r)),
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
  };
}
