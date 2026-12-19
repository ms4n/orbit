import React from "react";
import { Platform } from "react-native";
import { createWidget, type WidgetEnvironment } from "expo-widgets";
import {
  Circle,
  Ellipse,
  HStack,
  Image,
  Link,
  RoundedRectangle,
  Spacer,
  Text,
  VStack,
  ZStack,
} from "@expo/ui/swift-ui";
import {
  background,
  bold,
  containerBackground,
  cornerRadius,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  opacity,
  padding,
  rotationEffect,
  strokeBorder,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import {
  INITIAL_VOICE_WIDGET_PROPS,
  type OrbitVoiceWidgetProps,
} from "./voiceWidgetSchema";

export const OrbitVoiceWidget = createWidget<OrbitVoiceWidgetProps>(
  "OrbitVoiceWidget",
  (props, environment: WidgetEnvironment) => {
    "widget";

    const orbitGreenGradient = {
      type: "linearGradient" as const,
      colors: ["#A8F294", "#A3E67A", "#97CD45", "#659B22", "#497E0D"],
      startPoint: { x: 0.1, y: 0.1 },
      endPoint: { x: 0.72, y: 0.89 },
    };

    const isDark = environment?.colorScheme !== "light";
    const family = environment?.widgetFamily ?? "systemMedium";

    const bgSurface = isDark ? "#1E1E1E" : "#FFFFFF";
    const textPrimary = isDark ? "#EDEDED" : "#1D1D1F";
    const textSecondary = isDark ? "#8E8E93" : "#86868B";
    const textTertiary = isDark ? "#5E5E62" : "#AEAEB2";
    const greenText = isDark ? "#B5E668" : "#44790C";
    const quietBg = isDark ? "#2C2C2E" : "#EFEFF4";

    const isListening = props.status === "listening";
    const isProcessing = props.status === "processing";
    const isConfirmed = props.status === "confirmed";
    const tapUrl = isListening
      ? "orbit://voice?action=stop"
      : isConfirmed && props.openUrl
        ? props.openUrl
        : "orbit://voice?mode=handsfree";

    const brandMark = (
      <ZStack modifiers={[frame({ width: 17, height: 17 })]}>
        <RoundedRectangle
          cornerRadius={4.5}
          modifiers={[foregroundStyle(orbitGreenGradient), frame({ width: 17, height: 17 })]}
        />
        <Ellipse
          modifiers={[
            strokeBorder({ content: "#F5FFFF", style: { lineWidth: 1.2 } }),
            frame({ width: 11.5, height: 5.8 }),
            rotationEffect(-28),
          ]}
        />
      </ZStack>
    );

    const orbitOrb = (size: number) => (
      <ZStack modifiers={[frame({ width: size, height: size })]}>
        <Circle
          modifiers={[
            foregroundStyle(orbitGreenGradient),
            frame({ width: size, height: size }),
          ]}
        />
        {isProcessing ? (
          <Ellipse
            modifiers={[
              strokeBorder({
                content: "#DDFFF1",
                style: { lineWidth: Math.max(2, size * 0.06) },
              }),
              frame({ width: size * 0.78, height: size * 0.24 }),
              rotationEffect(-28),
              opacity(0.32),
            ]}
          />
        ) : null}
        <Ellipse
          modifiers={[
            strokeBorder({
              content: "#F5FFFF",
              style: { lineWidth: Math.max(2.4, size * 0.082) },
            }),
            frame({ width: size * 0.74, height: size * 0.37 }),
            rotationEffect(isListening ? 18 : -28),
            opacity(0.86),
          ]}
        />
      </ZStack>
    );

    // Lock Screen circular quick-voice launcher
    if (family === "accessoryCircular") {
      return (
        <ZStack
          modifiers={[
            containerBackground("clear", "widget"),
            widgetURL("orbit://voice?mode=handsfree"),
          ]}
        >
          {orbitOrb(44)}
        </ZStack>
      );
    }

    // Small 2x2 Home Screen widget
    if (family === "systemSmall") {
      return (
        <VStack
          alignment="leading"
          spacing={6}
          modifiers={[
            padding({ all: 14 }),
            containerBackground(bgSurface, "widget"),
            widgetURL(tapUrl),
          ]}
        >
          <HStack spacing={6}>
            {brandMark}
            <Spacer />
            <Text
              modifiers={[
                font({ size: 11, weight: "semibold" }),
                foregroundStyle(isListening || isConfirmed || isProcessing ? greenText : textTertiary),
                lineLimit(1),
              ]}
            >
              {props.badge || "Ready"}
            </Text>
          </HStack>

          {isConfirmed ? (
            <>
              <Spacer />
              <Text
                modifiers={[
                  font({ size: 14, weight: "semibold" }),
                  foregroundStyle(textPrimary),
                  lineLimit(2),
                ]}
              >
                {props.headline}
              </Text>
              <Text
                modifiers={[
                  font({ size: 11.5 }),
                  foregroundStyle(textSecondary),
                  lineLimit(1),
                ]}
              >
                {props.subtitle}
              </Text>
              <Spacer />
              <HStack spacing={6}>
                <Link destination={props.openUrl || "orbit://"}>
                  <Text
                    modifiers={[
                      font({ size: 11.5, weight: "semibold" }),
                      foregroundStyle(bgSurface),
                      padding({ horizontal: 10, vertical: 5 }),
                      background(textPrimary),
                      cornerRadius(999),
                    ]}
                  >
                    Open
                  </Text>
                </Link>
                {props.canUndo ? (
                  <Link destination="orbit://voice?action=undo">
                    <Text
                      modifiers={[
                        font({ size: 11.5, weight: "semibold" }),
                        foregroundStyle(textPrimary),
                        padding({ horizontal: 10, vertical: 5 }),
                        background(quietBg),
                        cornerRadius(999),
                      ]}
                    >
                      Undo
                    </Text>
                  </Link>
                ) : null}
              </HStack>
            </>
          ) : (
            <>
              <Spacer />
              <HStack>
                <Spacer />
                {orbitOrb(56)}
                <Spacer />
              </HStack>
              <Spacer />
              <VStack alignment="leading" spacing={1}>
                <Text
                  modifiers={[
                    font({ size: 13.5, weight: "semibold" }),
                    foregroundStyle(textPrimary),
                    lineLimit(1),
                  ]}
                >
                  {isListening ? "Listening" : isProcessing ? "Working on it" : props.headline}
                </Text>
                <Text
                  modifiers={[
                    font({ size: 11.5 }),
                    foregroundStyle(textSecondary),
                    lineLimit(1),
                  ]}
                >
                  {isListening ? "Tap to finish" : isProcessing ? "Filing action" : "Tap to speak"}
                </Text>
              </VStack>
            </>
          )}
        </VStack>
      );
    }

    // Medium 4x2 Home Screen widget
    return (
      <HStack
        alignment="center"
        spacing={14}
        modifiers={[
          padding({ all: 15 }),
          containerBackground(bgSurface, "widget"),
          widgetURL(tapUrl),
        ]}
      >
        <VStack alignment="leading" spacing={4}>
          <HStack spacing={6}>
            {brandMark}
            <Text modifiers={[font({ size: 12, weight: "semibold" }), foregroundStyle(textSecondary)]}>
              Orbit
            </Text>
            <Text modifiers={[font({ size: 12 }), foregroundStyle(textTertiary)]}>·</Text>
            <Text
              modifiers={[
                font({ size: 12, weight: "medium" }),
                foregroundStyle(isListening || isConfirmed || isProcessing ? greenText : textTertiary),
                lineLimit(1),
              ]}
            >
              {props.badge || "Ready"}
            </Text>
          </HStack>

          <Spacer />

          {isConfirmed ? (
            <VStack alignment="leading" spacing={4}>
              <Text
                modifiers={[
                  font({ size: 15, weight: "semibold" }),
                  foregroundStyle(textPrimary),
                  lineLimit(2),
                ]}
              >
                {props.headline}
              </Text>
              <Text
                modifiers={[
                  font({ size: 12 }),
                  foregroundStyle(textSecondary),
                  lineLimit(1),
                ]}
              >
                {props.subtitle}
              </Text>
              <HStack spacing={6} modifiers={[padding({ top: 4 })]}>
                <Link destination={props.openUrl || "orbit://"}>
                  <Text
                    modifiers={[
                      font({ size: 12, weight: "semibold" }),
                      foregroundStyle(bgSurface),
                      padding({ horizontal: 12, vertical: 5 }),
                      background(textPrimary),
                      cornerRadius(999),
                    ]}
                  >
                    Open
                  </Text>
                </Link>
                {props.canUndo ? (
                  <Link destination="orbit://voice?action=undo">
                    <Text
                      modifiers={[
                        font({ size: 12, weight: "semibold" }),
                        foregroundStyle(textPrimary),
                        padding({ horizontal: 12, vertical: 5 }),
                        background(quietBg),
                        cornerRadius(999),
                      ]}
                    >
                      Undo
                    </Text>
                  </Link>
                ) : null}
              </HStack>
            </VStack>
          ) : isListening ? (
            <VStack alignment="leading" spacing={4}>
              <HStack spacing={6}>
                <Image systemName="waveform" size={16} color={greenText} />
                <Text modifiers={[font({ size: 17 }), bold(), foregroundStyle(textPrimary)]}>
                  {props.handsFree ? "Hands-free" : "Listening"}
                </Text>
              </HStack>
              <Text modifiers={[font({ size: 12.5 }), foregroundStyle(textSecondary), lineLimit(1)]}>
                {props.subtitle || "Listening until tapped again"}
              </Text>
            </VStack>
          ) : isProcessing ? (
            <VStack alignment="leading" spacing={4}>
              <Text
                modifiers={[
                  font({ size: 13.5, weight: "medium" }),
                  foregroundStyle(textPrimary),
                  lineLimit(2),
                ]}
              >
                {props.headline || "Working on it..."}
              </Text>
              <Text modifiers={[font({ size: 12 }), foregroundStyle(greenText), lineLimit(1)]}>
                {props.subtitle || "Filing in Orbit"}
              </Text>
            </VStack>
          ) : (
            <VStack alignment="leading" spacing={2}>
              <Text modifiers={[font({ size: 17, weight: "semibold" }), foregroundStyle(textPrimary)]}>
                {props.headline || "Quick add"}
              </Text>
              <Text modifiers={[font({ size: 12.5 }), foregroundStyle(textSecondary), lineLimit(1)]}>
                {props.subtitle || "Say a task, bug or update"}
              </Text>
              {props.lastAction ? (
                <HStack spacing={5} modifiers={[padding({ top: 6 })]}>
                  <Image systemName="checkmark" size={10} color={greenText} />
                  <Text modifiers={[font({ size: 11.5 }), foregroundStyle(textSecondary), lineLimit(1)]}>
                    {props.lastAction}
                  </Text>
                  {props.lastWhen ? (
                    <Text modifiers={[font({ size: 11 }), foregroundStyle(textTertiary)]}>
                      {props.lastWhen}
                    </Text>
                  ) : null}
                </HStack>
              ) : null}
            </VStack>
          )}
        </VStack>

        <Spacer />

        <Link destination="orbit://voice?mode=handsfree">
          {orbitOrb(60)}
        </Link>
      </HStack>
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
