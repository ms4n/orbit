import React from "react";
import { Platform } from "react-native";
import { createLiveActivity } from "expo-widgets";
import { HStack, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import { bold, font, foregroundStyle, padding } from "@expo/ui/swift-ui/modifiers";

export interface OrbitFocusActivityProps {
  kind: "task" | "report";
  badge: string;
  title: string;
  subtitle: string;
  statusLabel: string;
  accentHex: string;
}

export const OrbitFocusActivity = createLiveActivity<OrbitFocusActivityProps>(
  "OrbitFocusActivity",
  (props) => {
    "widget";

    return {
      banner: (
        <VStack alignment="leading" spacing={6} modifiers={[padding({ all: 14 })]}>
          <HStack spacing={8}>
            <Text modifiers={[font({ size: 12 }), bold(), foregroundStyle(props.accentHex)]}>
              {props.badge}
            </Text>
            <Spacer />
            <Text modifiers={[font({ size: 12 }), bold(), foregroundStyle("#8E8E93")]}>
              {props.statusLabel}
            </Text>
          </HStack>
          <Text modifiers={[font({ size: 15 }), bold(), foregroundStyle("#EDEDED")]}>
            {props.title}
          </Text>
          {props.subtitle ? (
            <Text modifiers={[font({ size: 12 }), foregroundStyle("#8E8E93")]}>
              {props.subtitle}
            </Text>
          ) : null}
        </VStack>
      ),
      compactLeading: (
        <Text modifiers={[font({ size: 12 }), bold(), foregroundStyle(props.accentHex)]}>
          {props.badge}
        </Text>
      ),
      compactTrailing: (
        <Text modifiers={[font({ size: 12 }), foregroundStyle("#EDEDED")]}>
          {props.statusLabel}
        </Text>
      ),
      minimal: (
        <Text modifiers={[font({ size: 11 }), bold(), foregroundStyle(props.accentHex)]}>
          {props.kind === "report" ? props.badge : "●"}
        </Text>
      ),
      expandedLeading: (
        <Text modifiers={[font({ size: 12 }), bold(), foregroundStyle(props.accentHex)]}>
          {props.badge}
        </Text>
      ),
      expandedTrailing: (
        <Text modifiers={[font({ size: 12 }), foregroundStyle("#8E8E93")]}>
          {props.statusLabel}
        </Text>
      ),
      expandedCenter: (
        <Text modifiers={[font({ size: 14 }), bold(), foregroundStyle("#EDEDED")]}>
          {props.title}
        </Text>
      ),
      expandedBottom: (
        <Text modifiers={[font({ size: 12 }), foregroundStyle("#8E8E93")]}>
          {props.subtitle || "Tracked live in Orbit"}
        </Text>
      ),
    };
  }
);

let activePinnedTargetId: string | null = null;

export async function startOrbitLiveActivity(
  props: OrbitFocusActivityProps,
  deepLinkUrl?: string,
  targetId?: string
): Promise<boolean> {
  if (Platform.OS !== "ios") return false;
  try {
    for (const existing of OrbitFocusActivity.getInstances()) {
      await existing.end("immediate").catch(() => {});
    }
    OrbitFocusActivity.start(props, deepLinkUrl);
    activePinnedTargetId = targetId ?? null;
    return true;
  } catch {
    return false;
  }
}

export async function updateOrbitLiveActivity(
  props: OrbitFocusActivityProps,
  targetId?: string
): Promise<void> {
  if (Platform.OS !== "ios") return;
  if (targetId && activePinnedTargetId && targetId !== activePinnedTargetId) return;
  if (targetId && !activePinnedTargetId) return;
  try {
    for (const existing of OrbitFocusActivity.getInstances()) {
      await existing.update(props).catch(() => {});
    }
  } catch {
    // ignore if unavailable
  }
}

export async function stopOrbitLiveActivity(targetId?: string): Promise<void> {
  if (Platform.OS !== "ios") return;
  if (targetId && activePinnedTargetId && targetId !== activePinnedTargetId) return;
  try {
    for (const existing of OrbitFocusActivity.getInstances()) {
      await existing.end("immediate").catch(() => {});
    }
    activePinnedTargetId = null;
  } catch {
    // ignore
  }
}

export function getActiveLiveActivityCount(): number {
  if (Platform.OS !== "ios") return 0;
  try {
    return OrbitFocusActivity.getInstances().length;
  } catch {
    return 0;
  }
}
