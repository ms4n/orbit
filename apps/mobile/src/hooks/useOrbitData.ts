import { useEffect, useState } from "react";
import { Alert, AppState } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getLocalToday,
  type BootstrapPayload,
  type CreateReportCommentInput,
  type CreateReportInput,
  type CreateReportProjectInput,
  type CreateTaskInput,
  type CreateTaskPageInput,
  type ReportsPayload,
  type TaskDetail,
  type UpdateReportInput,
  type UpdateReportPageInput,
  type UpdateReportProjectInput,
  type UpdateTaskInput,
  type UpdateTaskPageInput,
} from "@orbit/shared";
import { ConflictError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { haptics } from "../lib/haptics";
import { flushOfflineMutations, subscribeOfflineQueue } from "../lib/offlineQueue";
import {
  readCachedBootstrap,
  readCachedReports,
  writeCachedBootstrap,
  writeCachedReports,
} from "../lib/queryCache";
import { reportsApi } from "../lib/reportsApi";

export const queryKeys = {
  bootstrap: (email?: string | null) => ["bootstrap", email ?? "anon"] as const,
  reports: (email?: string | null) => ["reports", email ?? "anon"] as const,
  task: (id: string, email?: string | null) => ["task", id, email ?? "anon"] as const,
  report: (ref: string, email?: string | null) => ["report", ref, email ?? "anon"] as const,
  reportComments: (reportId: string, pageId?: string) =>
    ["reportComments", reportId, pageId ?? "overview"] as const,
  tokens: (email?: string | null) => ["tokens", email ?? "anon"] as const,
};

export function useInstantCacheAndSync() {
  const queryClient = useQueryClient();
  const { ready, token, user } = useAuth();
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    return subscribeOfflineQueue(setPendingCount);
  }, []);

  useEffect(() => {
    const email = user?.email;
    if (!ready || !token || !email) return;

    let cancelled = false;
    Promise.all([readCachedBootstrap(email), readCachedReports(email)])
      .then(([boot, reps]) => {
        if (cancelled) return;
        if (boot && !queryClient.getQueryData(queryKeys.bootstrap(email))) {
          queryClient.setQueryData(queryKeys.bootstrap(email), boot);
        }
        if (reps && !queryClient.getQueryData(queryKeys.reports(email))) {
          queryClient.setQueryData(queryKeys.reports(email), reps);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [queryClient, ready, token, user?.email]);

  useEffect(() => {
    if (!ready || !token || !user?.email) return;
    const sync = () => {
      flushOfflineMutations()
        .then(({ flushed }) => {
          if (flushed > 0) {
            queryClient.invalidateQueries({ queryKey: queryKeys.bootstrap(user.email) });
            queryClient.invalidateQueries({ queryKey: queryKeys.reports(user.email) });
          }
        })
        .catch(() => {});
    };

    sync();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") sync();
    });
    return () => sub.remove();
  }, [queryClient, ready, token, user?.email]);

  return {
    pendingCount,
    refreshPendingCount: () => {
      flushOfflineMutations().catch(() => {});
    },
  };
}

export function useBootstrap() {
  const { ready, token, user } = useAuth();
  return useQuery({
    queryKey: queryKeys.bootstrap(user?.email),
    queryFn: async () => {
      const data = await api.getBootstrap();
      if (user?.email) writeCachedBootstrap(user.email, data).catch(() => {});
      return data;
    },
    enabled: Boolean(ready && token && user?.email),
    staleTime: 25_000,
    gcTime: 1000 * 60 * 60 * 24,
  });
}

export function useReports() {
  const { ready, token, user } = useAuth();
  return useQuery({
    queryKey: queryKeys.reports(user?.email),
    queryFn: async () => {
      const data = await reportsApi.list();
      if (user?.email) writeCachedReports(user.email, data).catch(() => {});
      return data;
    },
    enabled: Boolean(ready && token && user?.email),
    staleTime: 20_000,
    gcTime: 1000 * 60 * 60 * 24,
  });
}

export function useReportByRef(ref: string | undefined, enabled = true) {
  const { ready, token, user } = useAuth();
  return useQuery({
    queryKey: queryKeys.report(ref ?? "", user?.email),
    queryFn: () => reportsApi.get(ref!),
    enabled: Boolean(ready && token && user?.email && ref && enabled),
  });
}

export function useTaskDetail(id: string | undefined) {
  const { ready, token, user } = useAuth();
  return useQuery({
    queryKey: queryKeys.task(id ?? "", user?.email),
    queryFn: () => api.getTask(id!),
    enabled: Boolean(ready && token && user?.email && id),
  });
}

export function useReportComments(reportId: string | undefined, pageId?: string) {
  const { ready, token, user } = useAuth();
  return useQuery({
    queryKey: queryKeys.reportComments(reportId ?? "", pageId),
    queryFn: () => reportsApi.listComments(reportId!, pageId),
    enabled: Boolean(ready && token && user?.email && reportId),
  });
}

export function useOrbitMutations() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const bootKey = queryKeys.bootstrap(user?.email);
  const reportsKey = queryKeys.reports(user?.email);

  const invalidateTasks = () => {
    qc.invalidateQueries({ queryKey: bootKey });
  };
  const invalidateReports = () => {
    qc.invalidateQueries({ queryKey: reportsKey });
  };

  const createTask = useMutation({
    mutationFn: (input: CreateTaskInput) => api.createTask(input),
    onSuccess: () => {
      haptics.success();
      invalidateTasks();
    },
  });

  const updateTask = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateTaskInput }) => api.updateTask(id, patch),
    onMutate: async ({ id, patch }) => {
      const taskKey = queryKeys.task(id, user?.email);
      await Promise.all([
        qc.cancelQueries({ queryKey: bootKey }),
        qc.cancelQueries({ queryKey: taskKey }),
      ]);
      const prevBoot = qc.getQueryData<BootstrapPayload>(bootKey);
      const prevTask = qc.getQueryData<{ task: TaskDetail }>(taskKey);
      const now = new Date().toISOString();

      const applyPatch = <T extends { version: number; updatedAt: string }>(t: T): T => ({
        ...t,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.scheduledDate !== undefined ? { scheduledDate: patch.scheduledDate } : {}),
        ...(patch.scheduledTime !== undefined ? { scheduledTime: patch.scheduledTime } : {}),
        ...(patch.deadline !== undefined ? { deadline: patch.deadline } : {}),
        ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
        ...(patch.categoryId !== undefined ? { categoryId: patch.categoryId } : {}),
        ...(patch.externalUrl !== undefined ? { externalUrl: patch.externalUrl } : {}),
        // Bump optimistic version so rapid back-to-back edits stay in sync.
        version: t.version + 1,
        updatedAt: now,
      });

      if (prevBoot) {
        qc.setQueryData<BootstrapPayload>(bootKey, {
          ...prevBoot,
          tasks: prevBoot.tasks.map((t) => (t.id === id ? applyPatch(t) : t)),
        });
      }
      if (prevTask) {
        qc.setQueryData<{ task: TaskDetail }>(taskKey, {
          task: applyPatch(prevTask.task),
        });
      }
      return { prevBoot, prevTask, taskKey };
    },
    onError: (err, vars, ctx) => {
      if (ctx?.prevBoot) qc.setQueryData(bootKey, ctx.prevBoot);
      if (ctx?.prevTask && ctx.taskKey) qc.setQueryData(ctx.taskKey, ctx.prevTask);

      if (err instanceof ConflictError) {
        haptics.warning();
        Alert.alert(
          "Modified on another device",
          "This task changed elsewhere while you were editing it.",
          [
            {
              text: "Reload latest",
              onPress: () => {
                invalidateTasks();
                qc.invalidateQueries({ queryKey: queryKeys.task(vars.id, user?.email) });
              },
            },
            {
              text: "Overwrite with mine",
              style: "destructive",
              onPress: () => {
                const { version: _drop, ...withoutVersion } = vars.patch;
                api
                  .updateTask(vars.id, withoutVersion)
                  .then(() => {
                    invalidateTasks();
                    qc.invalidateQueries({ queryKey: queryKeys.task(vars.id, user?.email) });
                  })
                  .catch(() => {});
              },
            },
          ]
        );
      }
    },
    onSettled: (_data, _err, vars) => {
      invalidateTasks();
      qc.invalidateQueries({ queryKey: queryKeys.task(vars.id, user?.email) });
    },
  });

  const toggleCompleteTask = useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      completed ? api.reopenTask(id) : api.completeTask(id, getLocalToday()),
    onMutate: async ({ id, completed }) => {
      haptics.success();
      const taskKey = queryKeys.task(id, user?.email);
      await Promise.all([
        qc.cancelQueries({ queryKey: bootKey }),
        qc.cancelQueries({ queryKey: taskKey }),
      ]);
      const prevBoot = qc.getQueryData<BootstrapPayload>(bootKey);
      const prevTask = qc.getQueryData<{ task: TaskDetail }>(taskKey);
      const now = new Date().toISOString();

      if (prevBoot) {
        qc.setQueryData<BootstrapPayload>(bootKey, {
          ...prevBoot,
          tasks: prevBoot.tasks.map((t) =>
            t.id === id
              ? {
                  ...t,
                  status: completed ? "open" : "completed",
                  completedAt: completed ? null : now,
                  version: t.version + 1,
                  updatedAt: now,
                }
              : t
          ),
        });
      }
      if (prevTask) {
        qc.setQueryData<{ task: TaskDetail }>(taskKey, {
          task: {
            ...prevTask.task,
            status: completed ? "open" : "completed",
            completedAt: completed ? null : now,
            version: prevTask.task.version + 1,
            updatedAt: now,
          },
        });
      }
      return { prevBoot, prevTask, taskKey };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prevBoot) qc.setQueryData(bootKey, ctx.prevBoot);
      if (ctx?.prevTask && ctx.taskKey) qc.setQueryData(ctx.taskKey, ctx.prevTask);
    },
    onSettled: (_data, _err, vars) => {
      invalidateTasks();
      qc.invalidateQueries({ queryKey: queryKeys.task(vars.id, user?.email) });
    },
  });

  const deleteTask = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
    onMutate: async (id) => {
      haptics.warning();
      await qc.cancelQueries({ queryKey: bootKey });
      const prev = qc.getQueryData<BootstrapPayload>(bootKey);
      if (prev) {
        const now = new Date().toISOString();
        qc.setQueryData<BootstrapPayload>(bootKey, {
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === id ? { ...t, deletedAt: now } : t)),
        });
      }
      return { prev };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(bootKey, ctx.prev);
    },
    onSettled: () => invalidateTasks(),
  });

  const restoreTask = useMutation({
    mutationFn: (id: string) => api.restoreTask(id),
    onMutate: async (id) => {
      haptics.light();
      await qc.cancelQueries({ queryKey: bootKey });
      const prev = qc.getQueryData<BootstrapPayload>(bootKey);
      if (prev) {
        qc.setQueryData<BootstrapPayload>(bootKey, {
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === id ? { ...t, deletedAt: null } : t)),
        });
      }
      return { prev };
    },
    onError: (_err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(bootKey, ctx.prev);
    },
    onSettled: () => invalidateTasks(),
  });

  const addTaskPage = useMutation({
    mutationFn: ({ taskId, input }: { taskId: string; input: CreateTaskPageInput }) =>
      api.addTaskPage(taskId, input),
    onSuccess: (_data, vars) => {
      invalidateTasks();
      qc.invalidateQueries({ queryKey: queryKeys.task(vars.taskId, user?.email) });
    },
  });

  const updateTaskPage = useMutation({
    mutationFn: ({ taskId, pageId, input }: { taskId: string; pageId: string; input: UpdateTaskPageInput }) =>
      api.updateTaskPage(taskId, pageId, input),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: queryKeys.task(vars.taskId, user?.email) });
    },
  });

  const deleteTaskPage = useMutation({
    mutationFn: ({ taskId, pageId }: { taskId: string; pageId: string }) =>
      api.deleteTaskPage(taskId, pageId),
    onSuccess: (_data, vars) => {
      invalidateTasks();
      qc.invalidateQueries({ queryKey: queryKeys.task(vars.taskId, user?.email) });
    },
  });

  const createReport = useMutation({
    mutationFn: (input: Partial<CreateReportInput> & Pick<CreateReportInput, "type" | "title">) =>
      reportsApi.create(input),
    onSuccess: () => {
      haptics.success();
      invalidateReports();
    },
  });

  const updateReport = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateReportInput }) =>
      reportsApi.update(id, patch),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: reportsKey });
      const prev = qc.getQueryData<ReportsPayload>(reportsKey);
      if (prev) {
        const now = new Date().toISOString();
        qc.setQueryData<ReportsPayload>(reportsKey, {
          ...prev,
          reports: prev.reports.map((r) =>
            r.id === id
              ? {
                  ...r,
                  ...(patch.title !== undefined ? { title: patch.title } : {}),
                  ...(patch.body !== undefined ? { body: patch.body } : {}),
                  ...(patch.status !== undefined ? { status: patch.status, statusChangedAt: now } : {}),
                  ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
                  ...(patch.needsInfo !== undefined ? { needsInfo: patch.needsInfo } : {}),
                  ...(patch.target !== undefined ? { target: patch.target } : {}),
                  ...(patch.hiddenFromPublic !== undefined ? { hiddenFromPublic: patch.hiddenFromPublic } : {}),
                  ...(patch.owners !== undefined ? { owners: patch.owners } : {}),
                  ...(patch.pinnedPageId !== undefined ? { pinnedPageId: patch.pinnedPageId } : {}),
                  updatedAt: now,
                }
              : r
          ),
        });
      }
      return { prev };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(reportsKey, ctx.prev);
      haptics.error();
      Alert.alert("Update failed", err instanceof Error ? err.message : "You may not have edit access.");
    },
    onSettled: (_data, _err, vars) => {
      invalidateReports();
      qc.invalidateQueries({ queryKey: queryKeys.report(vars.id, user?.email) });
    },
  });

  const deleteReport = useMutation({
    mutationFn: (id: string) => reportsApi.remove(id),
    onMutate: async (id) => {
      haptics.warning();
      await qc.cancelQueries({ queryKey: reportsKey });
      const prev = qc.getQueryData<ReportsPayload>(reportsKey);
      if (prev) {
        qc.setQueryData<ReportsPayload>(reportsKey, {
          ...prev,
          reports: prev.reports.filter((r) => r.id !== id),
        });
      }
      return { prev };
    },
    onError: (err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(reportsKey, ctx.prev);
      Alert.alert("Couldn't delete", err instanceof Error ? err.message : "Try again.");
    },
    onSettled: () => invalidateReports(),
  });

  const addReportPage = useMutation({
    mutationFn: ({ reportId, input }: { reportId: string; input: { title: string; body?: string } }) =>
      reportsApi.addPage(reportId, input),
    onSuccess: (_data, vars) => {
      invalidateReports();
      qc.invalidateQueries({ queryKey: queryKeys.report(vars.reportId, user?.email) });
    },
  });

  const updateReportPage = useMutation({
    mutationFn: ({ reportId, pageId, input }: { reportId: string; pageId: string; input: UpdateReportPageInput }) =>
      reportsApi.updatePage(reportId, pageId, input),
    onSuccess: (_data, vars) => {
      invalidateReports();
      qc.invalidateQueries({ queryKey: queryKeys.report(vars.reportId, user?.email) });
    },
  });

  const deleteReportPage = useMutation({
    mutationFn: ({ reportId, pageId }: { reportId: string; pageId: string }) =>
      reportsApi.deletePage(reportId, pageId),
    onSuccess: (_data, vars) => {
      invalidateReports();
      qc.invalidateQueries({ queryKey: queryKeys.report(vars.reportId, user?.email) });
    },
  });

  const addReportComment = useMutation({
    mutationFn: ({ reportId, input }: { reportId: string; input: CreateReportCommentInput }) =>
      reportsApi.addComment(reportId, input),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({
        queryKey: queryKeys.reportComments(vars.reportId, vars.input.pageId ?? undefined),
      });
      invalidateReports();
    },
  });

  const updateReportComment = useMutation({
    mutationFn: ({ reportId, commentId, body, pageId }: { reportId: string; commentId: string; body: string; pageId?: string }) =>
      reportsApi.updateComment(reportId, commentId, body),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: queryKeys.reportComments(vars.reportId, vars.pageId) });
    },
  });

  const deleteReportComment = useMutation({
    mutationFn: ({ reportId, commentId, pageId }: { reportId: string; commentId: string; pageId?: string }) =>
      reportsApi.deleteComment(reportId, commentId),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: queryKeys.reportComments(vars.reportId, vars.pageId) });
      invalidateReports();
    },
  });

  const createReportProject = useMutation({
    mutationFn: (input: Partial<CreateReportProjectInput> & Pick<CreateReportProjectInput, "name">) =>
      reportsApi.createProject(input),
    onSuccess: () => {
      haptics.success();
      invalidateReports();
    },
  });

  const updateReportProject = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateReportProjectInput }) =>
      reportsApi.updateProject(id, patch),
    onMutate: async ({ id, patch }) => {
      haptics.light();
      await qc.cancelQueries({ queryKey: reportsKey });
      const prev = qc.getQueryData<ReportsPayload>(reportsKey);
      if (prev) {
        qc.setQueryData<ReportsPayload>(reportsKey, {
          ...prev,
          projects: prev.projects.map((p) =>
            p.id === id
              ? {
                  ...p,
                  ...(patch.name !== undefined ? { name: patch.name } : {}),
                  ...(patch.color !== undefined ? { color: patch.color } : {}),
                  ...(patch.isPublic !== undefined ? { isPublic: patch.isPublic } : {}),
                }
              : p
          ),
        });
      }
      return { prev };
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(reportsKey, ctx.prev);
      Alert.alert("Couldn't update project", err instanceof Error ? err.message : "Try again.");
    },
    onSettled: () => invalidateReports(),
  });

  return {
    invalidateAll: () => {
      invalidateTasks();
      invalidateReports();
    },
    createTask,
    updateTask,
    toggleCompleteTask,
    deleteTask,
    restoreTask,
    addTaskPage,
    updateTaskPage,
    deleteTaskPage,
    createReport,
    updateReport,
    deleteReport,
    addReportPage,
    updateReportPage,
    deleteReportPage,
    addReportComment,
    updateReportComment,
    deleteReportComment,
    createReportProject,
    updateReportProject,
  };
}
