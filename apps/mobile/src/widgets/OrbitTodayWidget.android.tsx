import React from "react";
import { Platform } from "react-native";
import { createWidget, type WidgetEnvironment } from "expo-widgets";
import { Box, Column, Row, Spacer, Text } from "@expo/ui/jetpack-compose";
import {
  background,
  cornerRadius,
  fillMaxSize,
  height,
  openURL,
  paddingAll,
  size,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import { getLocalToday, type BootstrapPayload, type ReportsPayload } from "@orbit/shared";
import type { OrbitTodayWidgetProps, OrbitWidgetItem } from "./OrbitTodayWidget";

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
      <Column
        modifiers={[
          fillMaxSize(),
          background(bgSurface),
          cornerRadius(22),
          paddingAll(14),
          openURL("orbit://"),
        ]}
      >
        <Row verticalAlignment="center">
          <Box
            contentAlignment="center"
            modifiers={[size(16, 16), background("#7EB92C"), cornerRadius(4)]}
          >
            <Text color="#F5FFFF" style={{ fontSize: 10, fontWeight: "bold" }}>
              O
            </Text>
          </Box>
          <Spacer modifiers={[width(6)]} />
          <Text color={textPrimary} style={{ fontSize: 13, fontWeight: "bold" }}>
            Orbit
          </Text>
          <Spacer modifiers={[width(8)]} />
          <Text color={textSecondary} style={{ fontSize: 11 }} maxLines={1}>
            {props.todayCount} today · {props.assignedCount} team
          </Text>
        </Row>

        <Spacer modifiers={[height(8)]} />

        {topItems.length === 0 ? (
          <Text color={greenText} style={{ fontSize: 13, fontWeight: "500" }}>
            All clear for today
          </Text>
        ) : (
          topItems.map((item, idx) => (
            <Row key={`${idx}-${item.badge}`} verticalAlignment="center">
              <Text color={textSecondary} style={{ fontSize: 11, fontWeight: "bold" }}>
                {item.badge}
              </Text>
              <Spacer modifiers={[width(6)]} />
              <Text color={textPrimary} style={{ fontSize: 13 }} maxLines={1}>
                {item.title}
              </Text>
            </Row>
          ))
        )}

        <Spacer modifiers={[height(8)]} />
        <Text color={textTertiary} style={{ fontSize: 10 }}>
          Updated {props.updatedLabel}
        </Text>
      </Column>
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
    // Widget target isn't present in Expo Go / emulator without prebuild.
  }
}
