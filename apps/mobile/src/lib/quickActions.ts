import { useEffect } from "react";
import { Platform } from "react-native";
import * as QuickActions from "expo-quick-actions";
import { useQuickActionCallback } from "expo-quick-actions/hooks";
import { haptics } from "./haptics";
import { useWorkspace } from "./workspaceContext";

export type OrbitQuickActionId = "voice" | "quick-capture" | "new-report" | "search";

/**
 * Registers iOS/Android home-screen icon long-press shortcuts.
 */
export function registerOrbitQuickActions(): void {
  QuickActions.setItems([
    {
      id: "voice",
      title: "Voice Command",
      subtitle: "Speak to Orbit Assistant",
      icon: Platform.OS === "ios" ? "symbol:waveform" : "audio",
    },
    {
      id: "quick-capture",
      title: "Quick Capture",
      subtitle: "Add a personal task",
      icon: Platform.OS === "ios" ? "symbol:checkmark.circle" : "add",
    },
    {
      id: "new-report",
      title: "File Bug or Feature",
      subtitle: "Create a team report",
      icon: Platform.OS === "ios" ? "symbol:ladybug" : "compose",
    },
    {
      id: "search",
      title: "Search Orbit",
      subtitle: "Tasks, reports & semantic search",
      icon: Platform.OS === "ios" ? "symbol:magnifyingglass" : "search",
    },
  ]).catch(() => {});
}

export function useOrbitQuickActions(enabled: boolean): void {
  const { triggerVoiceCommand, setQuickCaptureOpen, openNewReport, setSearchOpen } = useWorkspace();

  useEffect(() => {
    if (enabled) registerOrbitQuickActions();
  }, [enabled]);

  useQuickActionCallback((action) => {
    if (!enabled) return;
    haptics.light();
    switch (action.id as OrbitQuickActionId) {
      case "voice":
        triggerVoiceCommand("start-handsfree");
        break;
      case "quick-capture":
        setQuickCaptureOpen(true);
        break;
      case "new-report":
        openNewReport(null);
        break;
      case "search":
        setSearchOpen(true);
        break;
    }
  });
}
