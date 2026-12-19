import { useEffect } from "react";
import { AppState } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import {
  getLocalToday,
  type CreateReportCommentInput,
  type CreateReportInput,
  type CreateReportProjectInput,
  type CreateTaskInput,
  type CreateTaskPageInput,
  type UpdateReportInput,
  type UpdateReportPageInput,
  type UpdateReportProjectInput,
  type UpdateTaskInput,
  type UpdateTaskPageInput,
} from "@orbit/shared";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { flushOfflineMutations } from "../lib/offlineQueue";
import { reportsApi } from "../lib/reportsApi";

export const queryKeys = {
  bootstrap: (email?: string | null) => ["bootstrap", email ?? "anon"] as const,
  reports: (email?: string | null) => ["reports", email ?? "anon"] as const,
  task: (id: string, email?: string | null) => ["task", id, email ?? "anon"] as const,
  reportComments: (reportId: string, pageId?: string) =>
    ["reportComments", reportId, pageId ?? "overview"] as const,
  tokens: (email?: string | null) => ["tokens", email ?? "anon"] as const,
};

export function useSyncOnForeground() {
  const queryClient = useQueryClient();
  const { token, user } = useAuth();

  useEffect(() => {
    if (!token) return;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        flushOfflineMutations()
          .then(({ flushed }) => {
            if (flushed > 0) {
              queryClient.invalidateQueries({ queryKey: queryKeys.bootstrap(user?.email) });
              queryClient.invalidateQueries({ queryKey: queryKeys.reports(user?.email) });
            }
          })
          .catch(() => {});
      }
    });
    return () => sub.remove();
  }, [queryClient, token, user?.email]);
}

export function useBootstrap() {
  const { token, user } = useAuth();
  return useQuery({
    queryKey: queryKeys.bootstrap(user?.email),
    queryFn: () => api.getBootstrap(),
    enabled: Boolean(token),
    staleTime: 30_000,
  });
}

export function useReports() {
  const { token, user } = useAuth();
  return useQuery({
    queryKey: queryKeys.reports(user?.email),
    queryFn: () => reportsApi.list(),
    enabled: Boolean(token),
    staleTime: 20_000,
  });
}

export function useTaskDetail(id: string | undefined) {
  const { token, user } = useAuth();
  return useQuery({
    queryKey: queryKeys.task(id ?? "", user?.email),
    queryFn: () => api.getTask(id!),
    enabled: Boolean(token && id),
  });
}

export function useReportComments(reportId: string | undefined, pageId?: string) {
  const { token } = useAuth();
  return useQuery({
    queryKey: queryKeys.reportComments(reportId ?? "", pageId),
    queryFn: () => reportsApi.listComments(reportId!, pageId),
    enabled: Boolean(token && reportId),
  });
}

export function useOrbitMutations() {
  const qc = useQueryClient();
  const { user } = useAuth();

  const invalidateTasks = () => {
    qc.invalidateQueries({ queryKey: queryKeys.bootstrap(user?.email) });
  };
  const invalidateReports = () => {
    qc.invalidateQueries({ queryKey: queryKeys.reports(user?.email) });
  };

  const createTask = useMutation({
    mutationFn: (input: CreateTaskInput) => api.createTask(input),
    onSuccess: () => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      invalidateTasks();
    },
  });

  const updateTask = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateTaskInput }) => api.updateTask(id, patch),
    onSuccess: (_data, vars) => {
      invalidateTasks();
      qc.invalidateQueries({ queryKey: queryKeys.task(vars.id, user?.email) });
    },
  });

  const toggleCompleteTask = useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      completed ? api.reopenTask(id) : api.completeTask(id, getLocalToday()),
    onSuccess: (_data, vars) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      invalidateTasks();
      qc.invalidateQueries({ queryKey: queryKeys.task(vars.id, user?.email) });
    },
  });

  const deleteTask = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
    onSuccess: () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      invalidateTasks();
    },
  });

  const restoreTask = useMutation({
    mutationFn: (id: string) => api.restoreTask(id),
    onSuccess: () => invalidateTasks(),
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
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      invalidateReports();
    },
  });

  const updateReport = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateReportInput }) =>
      reportsApi.update(id, patch),
    onSuccess: () => invalidateReports(),
  });

  const deleteReport = useMutation({
    mutationFn: (id: string) => reportsApi.remove(id),
    onSuccess: () => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      invalidateReports();
    },
  });

  const addReportPage = useMutation({
    mutationFn: ({ reportId, input }: { reportId: string; input: { title: string; body?: string } }) =>
      reportsApi.addPage(reportId, input),
    onSuccess: () => invalidateReports(),
  });

  const updateReportPage = useMutation({
    mutationFn: ({ reportId, pageId, input }: { reportId: string; pageId: string; input: UpdateReportPageInput }) =>
      reportsApi.updatePage(reportId, pageId, input),
    onSuccess: () => invalidateReports(),
  });

  const deleteReportPage = useMutation({
    mutationFn: ({ reportId, pageId }: { reportId: string; pageId: string }) =>
      reportsApi.deletePage(reportId, pageId),
    onSuccess: () => invalidateReports(),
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
    onSuccess: () => invalidateReports(),
  });

  const updateReportProject = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateReportProjectInput }) =>
      reportsApi.updateProject(id, patch),
    onSuccess: () => invalidateReports(),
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
    deleteReportComment,
    createReportProject,
    updateReportProject,
  };
}
