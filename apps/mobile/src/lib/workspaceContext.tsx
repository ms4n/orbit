import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AssistantAttachment, AssistantScreenContext } from "./assistantApi";

export interface ReportDraftPrefill {
  title?: string;
  body?: string;
  /** Pre-picked item type, e.g. "New Bug Report" from the command palette. */
  type?: "bug" | "feature" | "task";
}

export interface VoiceDraftPrefill {
  text?: string;
  attachments?: AssistantAttachment[];
}

export type QuickVoiceCommandType = "start-handsfree" | "stop" | "undo";

export interface QuickVoiceCommand {
  type: QuickVoiceCommandType;
  seq: number;
}

export interface QuickCaptureDraftPrefill {
  text?: string;
  notes?: string;
  /** Pre-picked scheduled date (ISO), e.g. from a calendar day. */
  scheduledDate?: string;
}

const TEAM_STORAGE_KEY = "orbit.mobile.active_team";
const PINNED_PROJECTS_KEY = "orbit.mobile.pinned_projects";

export type PersonalTaskView =
  | "my-work"
  | "all"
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
  voiceDraft: VoiceDraftPrefill | null;
  setVoiceOpen: (open: boolean) => void;
  openVoiceWithDraft: (draft: VoiceDraftPrefill) => void;
  clearVoiceDraft: () => void;
  voiceCommand: QuickVoiceCommand | null;
  triggerVoiceCommand: (type: QuickVoiceCommandType) => void;
  clearVoiceCommand: () => void;
  quickCaptureOpen: boolean;
  quickCaptureDraft: QuickCaptureDraftPrefill | null;
  setQuickCaptureOpen: (open: boolean) => void;
  openQuickCaptureWithDraft: (draft: QuickCaptureDraftPrefill) => void;
  clearQuickCaptureDraft: () => void;
  newReportOpen: boolean;
  newReportProjectId: string | null;
  newReportDraft: ReportDraftPrefill | null;
  openNewReport: (projectId?: string | null, draft?: ReportDraftPrefill | null) => void;
  clearNewReportDraft: () => void;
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
  const [voiceDraft, setVoiceDraft] = useState<VoiceDraftPrefill | null>(null);
  const [voiceCommand, setVoiceCommand] = useState<QuickVoiceCommand | null>(null);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [quickCaptureDraft, setQuickCaptureDraft] = useState<QuickCaptureDraftPrefill | null>(null);
  const [newReportOpen, setNewReportOpen] = useState(false);
  const [newReportProjectId, setNewReportProjectId] = useState<string | null>(null);
  const [newReportDraft, setNewReportDraft] = useState<ReportDraftPrefill | null>(null);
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

  const openVoiceWithDraft = useCallback((draft: VoiceDraftPrefill) => {
    setVoiceDraft(draft);
    setVoiceOpen(true);
  }, []);

  const clearVoiceDraft = useCallback(() => setVoiceDraft(null), []);

  const triggerVoiceCommand = useCallback((type: QuickVoiceCommandType) => {
    setVoiceCommand((prev) => ({ type, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const clearVoiceCommand = useCallback(() => setVoiceCommand(null), []);

  const openQuickCaptureWithDraft = useCallback((draft: QuickCaptureDraftPrefill) => {
    setQuickCaptureDraft(draft);
    setQuickCaptureOpen(true);
  }, []);

  const clearQuickCaptureDraft = useCallback(() => setQuickCaptureDraft(null), []);

  const openNewReport = useCallback(
    (projectId?: string | null, draft?: ReportDraftPrefill | null) => {
      setNewReportProjectId(projectId ?? null);
      setNewReportDraft(draft ?? null);
      setNewReportOpen(true);
    },
    []
  );

  const clearNewReportDraft = useCallback(() => setNewReportDraft(null), []);

  const closeNewReport = useCallback(() => {
    setNewReportOpen(false);
    setNewReportProjectId(null);
    setNewReportDraft(null);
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
      voiceDraft,
      setVoiceOpen,
      openVoiceWithDraft,
      clearVoiceDraft,
      voiceCommand,
      triggerVoiceCommand,
      clearVoiceCommand,
      quickCaptureOpen,
      quickCaptureDraft,
      setQuickCaptureOpen,
      openQuickCaptureWithDraft,
      clearQuickCaptureDraft,
      newReportOpen,
      newReportProjectId,
      newReportDraft,
      openNewReport,
      clearNewReportDraft,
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
      voiceDraft,
      openVoiceWithDraft,
      clearVoiceDraft,
      voiceCommand,
      triggerVoiceCommand,
      clearVoiceCommand,
      quickCaptureOpen,
      quickCaptureDraft,
      openQuickCaptureWithDraft,
      clearQuickCaptureDraft,
      newReportOpen,
      newReportProjectId,
      newReportDraft,
      openNewReport,
      clearNewReportDraft,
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
