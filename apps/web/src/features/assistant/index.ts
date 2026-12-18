/** Voice + text command assistant. The AI provider lives server-side (apps/worker/src/assistant). */
export { VoiceDock, type VoiceDockHandle, type AttachedReport } from "./VoiceDock";
export type { AssistantResult, AssistantAction } from "./api";
export { isReportAction, isWorkspaceAction } from "./api";
export { assistantUndo } from "./undo";
