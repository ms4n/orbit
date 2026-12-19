import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  canUndoActions,
  isReportAction,
  type AssistantAction,
  type AssistantResult,
} from "../lib/assistantApi";

export type OrbitVoiceWidgetStatus = "idle" | "listening" | "processing" | "confirmed";

export interface OrbitVoiceWidgetProps {
  status: OrbitVoiceWidgetStatus;
  handsFree: boolean;
  badge: string;
  headline: string;
  subtitle: string;
  lastAction: string;
  lastWhen: string;
  openUrl: string;
  canUndo: boolean;
}

export const INITIAL_VOICE_WIDGET_PROPS: OrbitVoiceWidgetProps = {
  status: "idle",
  handsFree: false,
  badge: "Ready",
  headline: "Quick add",
  subtitle: "Say a task, bug or update",
  lastAction: "Tap orb to capture by voice",
  lastWhen: "",
  openUrl: "orbit://voice?mode=handsfree",
  canUndo: false,
};

const LAST_VOICE_STATE_KEY = "orbit.mobile.last_voice_widget_state";

export interface PersistedVoiceActionState {
  actions: AssistantAction[];
  summary: string;
  openUrl: string;
  savedAt: string;
}

export async function saveLastVoiceActionState(
  res: AssistantResult,
  summary: string,
  openUrl: string
): Promise<void> {
  if (!res.actions.length) return;
  const payload: PersistedVoiceActionState = {
    actions: res.actions,
    summary,
    openUrl,
    savedAt: new Date().toISOString(),
  };
  await AsyncStorage.setItem(LAST_VOICE_STATE_KEY, JSON.stringify(payload)).catch(() => {});
}

export async function loadLastVoiceActionState(): Promise<PersistedVoiceActionState | null> {
  const raw = await AsyncStorage.getItem(LAST_VOICE_STATE_KEY).catch(() => null);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PersistedVoiceActionState;
    if (!Array.isArray(parsed.actions)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function clearLastVoiceActionState(): Promise<void> {
  await AsyncStorage.removeItem(LAST_VOICE_STATE_KEY).catch(() => {});
}

export function formatShortTime(date = new Date()): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function resolveResultOpenUrl(res: AssistantResult): string {
  const firstReport = res.actions.find(isReportAction);
  if (firstReport && firstReport.type !== "report_deleted") {
    return `orbit://report/${firstReport.reportId}`;
  }
  const firstTask = res.actions.find(
    (a): a is Extract<AssistantAction, { taskId?: string }> => "taskId" in a && Boolean(a.taskId)
  );
  if (firstTask?.taskId) {
    return `orbit://task/${firstTask.taskId}`;
  }
  return "orbit://";
}

export function summarizeAssistantResult(res: AssistantResult): OrbitVoiceWidgetProps {
  const firstReport = res.actions.find(isReportAction);
  const firstTask = res.actions.find(
    (a): a is Extract<AssistantAction, { taskId?: string }> => "taskId" in a && Boolean(a.taskId)
  );
  const openUrl = resolveResultOpenUrl(res);
  const undoable = canUndoActions(res.actions);

  if (firstReport) {
    const verb =
      firstReport.type === "report_created"
        ? "Created"
        : firstReport.type === "report_deleted"
          ? "Deleted"
          : "Updated";
    const badge = `${verb} #${firstReport.number}`;
    return {
      status: "confirmed",
      handsFree: false,
      badge,
      headline: firstReport.title || res.reply || badge,
      subtitle: res.reply || `Board · #${firstReport.number}`,
      lastAction: `#${firstReport.number} · ${firstReport.title}`,
      lastWhen: "now",
      openUrl,
      canUndo: undoable,
    };
  }

  if (firstTask) {
    const verb =
      firstTask.type === "created"
        ? "Added task"
        : firstTask.type === "completed"
          ? "Completed"
          : firstTask.type === "deleted"
            ? "Deleted"
            : "Updated task";
    return {
      status: "confirmed",
      handsFree: false,
      badge: verb,
      headline: firstTask.title || res.reply || verb,
      subtitle: firstTask.scheduledDate ? `Scheduled ${firstTask.scheduledDate}` : res.reply || "My Work",
      lastAction: firstTask.title || verb,
      lastWhen: "now",
      openUrl,
      canUndo: undoable,
    };
  }

  const shortReply = (res.reply || "Done").trim();
  return {
    status: "confirmed",
    handsFree: false,
    badge: res.actions.length > 0 ? "Done" : "Orbit",
    headline: shortReply.slice(0, 60),
    subtitle: res.transcript ? `"${res.transcript.slice(0, 52)}"` : "Action completed",
    lastAction: shortReply.slice(0, 44),
    lastWhen: "now",
    openUrl,
    canUndo: undoable,
  };
}
