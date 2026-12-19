import { useEffect, useRef } from "react";
import { View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useWorkspace } from "../src/lib/workspaceContext";
import { useOrbitTheme } from "../src/theme/ThemeProvider";

/**
 * Deep-link target for Home Screen Quick-Voice Widgets (iOS & Android) and Dynamic Island:
 * - orbit://voice?mode=handsfree  -> starts Hands-Free capture on the dock immediately
 * - orbit://voice?action=stop     -> stops active recording and files the command
 * - orbit://voice?action=undo     -> undoes the last voice action and updates the widget
 */
export default function VoiceDeepLinkRoute() {
  const router = useRouter();
  const { theme } = useOrbitTheme();
  const { triggerVoiceCommand } = useWorkspace();
  const params = useLocalSearchParams<{ mode?: string; action?: string }>();
  const handledRef = useRef(false);

  useEffect(() => {
    if (handledRef.current) return;
    handledRef.current = true;

    if (params.action === "undo") {
      triggerVoiceCommand("undo");
    } else if (params.action === "stop") {
      triggerVoiceCommand("stop");
    } else {
      triggerVoiceCommand("start-handsfree");
    }
    router.replace("/(tabs)");
  }, [params.action, params.mode, router, triggerVoiceCommand]);

  return <View style={{ flex: 1, backgroundColor: theme.bgCanvas }} />;
}
