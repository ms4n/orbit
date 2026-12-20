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
