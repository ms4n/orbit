import React from "react";
import { Platform } from "react-native";
import { createWidget, type WidgetEnvironment } from "expo-widgets";
import { Box, Column, LinearProgressIndicator, Row, Spacer, Text } from "@expo/ui/jetpack-compose";
import {
  background,
  cornerRadius,
  fillMaxSize,
  fillMaxWidth,
  height,
  openURL,
  padding,
  paddingAll,
  size,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import {
  INITIAL_VOICE_WIDGET_PROPS,
  type OrbitVoiceWidgetProps,
} from "./voiceWidgetSchema";

export const OrbitVoiceWidget = createWidget<OrbitVoiceWidgetProps>(
  "OrbitVoiceWidget",
  (props, environment: WidgetEnvironment) => {
    "widget";

    const isDark = environment?.colorScheme !== "light";
    const bgSurface = isDark ? "#1E1E1E" : "#FFFFFF";
    const textPrimary = isDark ? "#EDEDED" : "#1D1D1F";
    const textSecondary = isDark ? "#8E8E93" : "#86868B";
    const textTertiary = isDark ? "#5E5E62" : "#AEAEB2";
    const greenText = isDark ? "#B5E668" : "#44790C";
    const quietBg = isDark ? "#2C2C2E" : "#EFEFF4";

    const isListening = props.status === "listening";
    const isProcessing = props.status === "processing";
    const isConfirmed = props.status === "confirmed";

    const widgetTapUrl = isListening
      ? "orbit://voice?action=stop"
      : isConfirmed && props.openUrl
        ? props.openUrl
        : "orbit://voice?mode=handsfree";

    const statusColor = isListening || isProcessing || isConfirmed ? greenText : textTertiary;

    return (
      <Row
        verticalAlignment="center"
        modifiers={[
          fillMaxSize(),
          background(bgSurface),
          cornerRadius(22),
          paddingAll(14),
          openURL(widgetTapUrl),
        ]}
      >
        <Column modifiers={[fillMaxSize()]}>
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
            <Text color={textSecondary} style={{ fontSize: 12, fontWeight: "600" }}>
              Orbit
            </Text>
            <Spacer modifiers={[width(5)]} />
            <Text color={statusColor} style={{ fontSize: 12, fontWeight: "500" }} maxLines={1}>
              · {props.badge || "Ready"}
            </Text>
          </Row>

          <Spacer modifiers={[height(10)]} />

          {isConfirmed ? (
            <Column>
              <Text color={textPrimary} style={{ fontSize: 15, fontWeight: "600" }} maxLines={2}>
                {props.headline}
              </Text>
              <Spacer modifiers={[height(2)]} />
              <Text color={textSecondary} style={{ fontSize: 12 }} maxLines={1}>
                {props.subtitle}
              </Text>
              <Spacer modifiers={[height(8)]} />
              <Row verticalAlignment="center">
                <Box
                  contentAlignment="center"
                  modifiers={[
                    background(textPrimary),
                    cornerRadius(999),
                    padding(12, 5, 12, 5),
                    openURL(props.openUrl || "orbit://"),
                  ]}
                >
                  <Text color={bgSurface} style={{ fontSize: 12, fontWeight: "600" }}>
                    Open
                  </Text>
                </Box>
                {props.canUndo ? (
                  <>
                    <Spacer modifiers={[width(6)]} />
                    <Box
                      contentAlignment="center"
                      modifiers={[
                        background(quietBg),
                        cornerRadius(999),
                        padding(12, 5, 12, 5),
                        openURL("orbit://voice?action=undo"),
                      ]}
                    >
                      <Text color={textPrimary} style={{ fontSize: 12, fontWeight: "600" }}>
                        Undo
                      </Text>
                    </Box>
                  </>
                ) : null}
              </Row>
            </Column>
          ) : isListening ? (
            <Column>
              <Text color={textPrimary} style={{ fontSize: 17, fontWeight: "600" }} maxLines={1}>
                {props.handsFree ? "Hands-free" : "Listening"}
              </Text>
              <Spacer modifiers={[height(2)]} />
              <Text color={greenText} style={{ fontSize: 12 }} maxLines={1}>
                {props.subtitle || "Listening until tapped again"}
              </Text>
            </Column>
          ) : isProcessing ? (
            <Column>
              <Text color={textPrimary} style={{ fontSize: 13.5, fontWeight: "500" }} maxLines={2}>
                {props.headline || "Working on it..."}
              </Text>
              <Spacer modifiers={[height(8)]} />
              <LinearProgressIndicator
                color={greenText}
                modifiers={[fillMaxWidth(), height(3), cornerRadius(2)]}
              />
            </Column>
          ) : (
            <Column>
              <Text color={textPrimary} style={{ fontSize: 17, fontWeight: "600" }} maxLines={1}>
                {props.headline || "Quick add"}
              </Text>
              <Spacer modifiers={[height(2)]} />
              <Text color={textSecondary} style={{ fontSize: 12 }} maxLines={1}>
                {props.subtitle || "Say a task, bug or update"}
              </Text>
              {props.lastAction ? (
                <>
                  <Spacer modifiers={[height(8)]} />
                  <Text color={textSecondary} style={{ fontSize: 11.5 }} maxLines={1}>
                    ✓ {props.lastAction}
                  </Text>
                </>
              ) : null}
            </Column>
          )}
        </Column>

        <Spacer modifiers={[width(10)]} />

        {/* Orbit green orb voice trigger */}
        <Box
          contentAlignment="center"
          modifiers={[
            size(56, 56),
            background("#7EB92C"),
            cornerRadius(28),
            openURL("orbit://voice?mode=handsfree"),
          ]}
        >
          <Box
            contentAlignment="center"
            modifiers={[size(36, 18), background("#E9FFE0"), cornerRadius(9)]}
          >
            <Box modifiers={[size(28, 10), background("#7EB92C"), cornerRadius(5)]} />
          </Box>
        </Box>
      </Row>
    );
  },
  INITIAL_VOICE_WIDGET_PROPS
);

export function syncOrbitVoiceWidget(props: OrbitVoiceWidgetProps): void {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  try {
    OrbitVoiceWidget.updateSnapshot(props);
  } catch {
    // Widget target unavailable in Expo Go or without prebuild.
  }
}
