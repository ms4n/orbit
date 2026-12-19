import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AssistantScreenContext } from "./assistantApi";

const TEAM_STORAGE_KEY = "orbit.mobile.active_team";
const PINNED_PROJECTS_KEY = "orbit.mobile.pinned_projects";

export type PersonalTaskView =
  | "my-work"
  | "today"
  | "inbox"
  | "upcoming"
  | "waiting"
  | "completed"
  | "trash"
  | `project:${string}`
  | `view:${string}`;

interface WorkspaceContextValue {
  /** Active team id, or null for "All teams" / unassigned. */
  activeTeamId: string | null;
  setActiveTeamId: (id: string | null) => void;
  /** Active sub-view inside the My Work / Personal Tasks tab. */
  taskView: PersonalTaskView;
  setTaskView: (view: PersonalTaskView) => void;
  /** Current screen context forwarded to the Voice Orb assistant. */
  screenContext: AssistantScreenContext;
  setScreenContext: (ctx: AssistantScreenContext) => void;
  /** Locally pinned report project ids. */
  pinnedProjectIds: string[];
  togglePinProject: (id: string) => void;
  /** Global sheets / modals */
  voiceOpen: boolean;
  setVoiceOpen: (open: boolean) => void;
  quickCaptureOpen: boolean;
  setQuickCaptureOpen: (open: boolean) => void;
  newReportOpen: boolean;
  newReportProjectId: string | null;
  openNewReport: (projectId?: string | null) => void;
  closeNewReport: () => void;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [activeTeamId, setActiveTeamIdState] = useState<string | null>(null);
  const [taskView, setTaskView] = useState<PersonalTaskView>("my-work");
  const [screenContext, setScreenContext] = useState<AssistantScreenContext>({});
  const [pinnedProjectIds, setPinnedProjectIds] = useState<string[]>([]);

  const [voiceOpen, setVoiceOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [newReportOpen, setNewReportOpen] = useState(false);
  const [newReportProjectId, setNewReportProjectId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    Promise.all([
      AsyncStorage.getItem(TEAM_STORAGE_KEY).catch(() => null),
      AsyncStorage.getItem(PINNED_PROJECTS_KEY).catch(() => null),
    ]).then(([savedTeam, savedPins]) => {
      if (savedTeam) setActiveTeamIdState(savedTeam);
      if (savedPins) {
        try {
          const parsed = JSON.parse(savedPins);
          if (Array.isArray(parsed)) setPinnedProjectIds(parsed.filter((x) => typeof x === "string"));
        } catch {
          // ignore
        }
      }
    });
  }, []);

  const setActiveTeamId = useCallback((id: string | null) => {
    setActiveTeamIdState(id);
    if (id) AsyncStorage.setItem(TEAM_STORAGE_KEY, id).catch(() => {});
    else AsyncStorage.removeItem(TEAM_STORAGE_KEY).catch(() => {});
  }, []);

  const togglePinProject = useCallback((id: string) => {
    setPinnedProjectIds((prev) => {
      const next = prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id];
      AsyncStorage.setItem(PINNED_PROJECTS_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const openNewReport = useCallback((projectId?: string | null) => {
    setNewReportProjectId(projectId ?? null);
    setNewReportOpen(true);
  }, []);

  const closeNewReport = useCallback(() => {
    setNewReportOpen(false);
    setNewReportProjectId(null);
  }, []);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      activeTeamId,
      setActiveTeamId,
      taskView,
      setTaskView,
      screenContext,
      setScreenContext,
      pinnedProjectIds,
      togglePinProject,
      voiceOpen,
      setVoiceOpen,
      quickCaptureOpen,
      setQuickCaptureOpen,
      newReportOpen,
      newReportProjectId,
      openNewReport,
      closeNewReport,
      searchOpen,
      setSearchOpen,
      drawerOpen,
      setDrawerOpen,
    }),
    [
      activeTeamId,
      setActiveTeamId,
      taskView,
      screenContext,
      pinnedProjectIds,
      togglePinProject,
      voiceOpen,
      quickCaptureOpen,
      newReportOpen,
      newReportProjectId,
      openNewReport,
      closeNewReport,
      searchOpen,
      drawerOpen,
    ]
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return ctx;
}
