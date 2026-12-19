import React from "react";
import { Platform } from "react-native";
import { createWidget, type WidgetEnvironment } from "expo-widgets";
import { HStack, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  bold,
  containerBackground,
  font,
  foregroundStyle,
  lineLimit,
  padding,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { getLocalToday, type BootstrapPayload, type ReportsPayload } from "@orbit/shared";

export interface OrbitWidgetItem {
  badge: string;
  title: string;
}

export interface OrbitTodayWidgetProps {
  todayCount: number;
  assignedCount: number;
  items: OrbitWidgetItem[];
  updatedLabel: string;
}

const INITIAL_PROPS: OrbitTodayWidgetProps = {
  todayCount: 0,
  assignedCount: 0,
  items: [{ badge: "ORBIT", title: "Open Orbit to sync today's work" }],
  updatedLabel: "Just now",
};

export const OrbitTodayWidget = createWidget<OrbitTodayWidgetProps>(
  "OrbitTodayWidget",
  (props, environment: WidgetEnvironment) => {
    "widget";

    const isDark = environment?.colorScheme !== "light";
    const bgSurface = isDark ? "#1E1E1E" : "#FFFFFF";
    const textPrimary = isDark ? "#EDEDED" : "#1D1D1F";
    const textSecondary = isDark ? "#8E8E93" : "#86868B";
    const textTertiary = isDark ? "#5E5E62" : "#AEAEB2";
    const greenText = isDark ? "#B5E668" : "#44790C";
    const topItems = (props.items ?? []).slice(0, 3);

    return (
      <VStack
        alignment="leading"
        spacing={6}
        modifiers={[
          padding({ all: 13 }),
          containerBackground(bgSurface, "widget"),
          widgetURL("orbit://"),
        ]}
      >
        <HStack spacing={6}>
          <Text modifiers={[font({ size: 13 }), bold(), foregroundStyle(greenText)]}>
            Orbit
          </Text>
          <Spacer />
          <Text modifiers={[font({ size: 11 }), foregroundStyle(textSecondary)]}>
            {props.todayCount} today · {props.assignedCount} team
          </Text>
        </HStack>

        {topItems.length === 0 ? (
          <Text modifiers={[font({ size: 13 }), foregroundStyle(greenText)]}>
            All clear for today
          </Text>
        ) : (
          topItems.map((item, idx) => (
            <HStack key={`${idx}-${item.badge}`} spacing={6}>
              <Text modifiers={[font({ size: 11 }), bold(), foregroundStyle(textSecondary)]}>
                {item.badge}
              </Text>
              <Text modifiers={[font({ size: 13 }), foregroundStyle(textPrimary), lineLimit(1)]}>
                {item.title}
              </Text>
            </HStack>
          ))
        )}

        <Spacer />
        <Text modifiers={[font({ size: 10 }), foregroundStyle(textTertiary)]}>
          Updated {props.updatedLabel}
        </Text>
      </VStack>
    );
  },
  INITIAL_PROPS
);

export function syncOrbitTodayWidget(
  bootstrap?: BootstrapPayload,
  reports?: ReportsPayload,
  userEmail?: string | null
): void {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  if (!bootstrap && !reports) return;

  const today = getLocalToday();
  const dueTasks = (bootstrap?.tasks ?? []).filter(
    (t) => !t.deletedAt && t.status === "open" && t.scheduledDate !== null && t.scheduledDate <= today
  );

  const email = userEmail?.toLowerCase();
  const assignedReports = email
    ? (reports?.reports ?? []).filter(
        (r) => r.status !== "done" && r.owners.some((o) => o.toLowerCase() === email)
      )
    : [];

  const items: OrbitWidgetItem[] = [
    ...dueTasks.slice(0, 2).map((t) => ({
      badge: `P${t.priority}`,
      title: t.title.slice(0, 44),
    })),
    ...assignedReports.slice(0, 2).map((r) => ({
      badge: `#${r.number}`,
      title: r.title.slice(0, 44),
    })),
  ].slice(0, 3);

  const now = new Date();
  const updatedLabel = `${String(now.getHours()).padStart(2, "0")}:${String(
    now.getMinutes()
  ).padStart(2, "0")}`;

  try {
    OrbitTodayWidget.updateSnapshot({
      todayCount: dueTasks.length,
      assignedCount: assignedReports.length,
      items,
      updatedLabel,
    });
  } catch {
    // Widget target isn't present in Expo Go / simulator without prebuild.
  }
}
