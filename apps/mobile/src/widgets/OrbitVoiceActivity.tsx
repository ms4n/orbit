import React from "react";
import { Platform } from "react-native";
import { createLiveActivity } from "expo-widgets";
import { Circle, Ellipse, HStack, Image, Spacer, Text, VStack, ZStack } from "@expo/ui/swift-ui";
import {
  bold,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  padding,
  rotationEffect,
  strokeBorder,
} from "@expo/ui/swift-ui/modifiers";
import type { OrbitVoiceWidgetStatus } from "./voiceWidgetSchema";

export interface OrbitVoiceActivityProps {
  status: OrbitVoiceWidgetStatus;
  handsFree: boolean;
  badge: string;
  headline: string;
  subtitle: string;
}

export const OrbitVoiceActivity = createLiveActivity<OrbitVoiceActivityProps>(
  "OrbitVoiceActivity",
  (props) => {
    "widget";

    const orbitGreenGradient = {
      type: "linearGradient" as const,
      colors: ["#A8F294", "#97CD45", "#659B22", "#497E0D"],
      startPoint: { x: 0.1, y: 0.1 },
      endPoint: { x: 0.72, y: 0.89 },
    };

    const isListening = props.status === "listening";
    const isProcessing = props.status === "processing";
    const isConfirmed = props.status === "confirmed";
    const green = "#B5E668";

    const miniOrb = (size: number) => (
      <ZStack modifiers={[frame({ width: size, height: size })]}>
        <Circle
          modifiers={[
            foregroundStyle(orbitGreenGradient),
            frame({ width: size, height: size }),
          ]}
        />
        <Ellipse
          modifiers={[
            strokeBorder({
              content: "#F5FFFF",
              style: { lineWidth: Math.max(1.2, size * 0.085) },
            }),
            frame({ width: size * 0.72, height: size * 0.36 }),
            rotationEffect(-28),
          ]}
        />
      </ZStack>
    );

    return {
      banner: (
        <HStack spacing={12} modifiers={[padding({ all: 14 })]}>
          {miniOrb(36)}
          <VStack alignment="leading" spacing={3}>
            <HStack spacing={6}>
              <Text modifiers={[font({ size: 12 }), bold(), foregroundStyle(green)]}>
                {props.badge}
              </Text>
              {props.handsFree && isListening ? (
                <Image systemName="lock.fill" size={10} color={green} />
              ) : null}
            </HStack>
            <Text modifiers={[font({ size: 15 }), bold(), foregroundStyle("#EDEDED"), lineLimit(1)]}>
              {props.headline}
            </Text>
            {props.subtitle ? (
              <Text modifiers={[font({ size: 12 }), foregroundStyle("#8E8E93"), lineLimit(1)]}>
                {props.subtitle}
              </Text>
            ) : null}
          </VStack>
          <Spacer />
          {isListening ? (
            <Image systemName="waveform" size={16} color={green} />
          ) : isProcessing ? (
            <Image systemName="sparkles" size={15} color={green} />
          ) : isConfirmed ? (
            <Image systemName="checkmark.circle.fill" size={18} color={green} />
          ) : null}
        </HStack>
      ),
      compactLeading: (
        <HStack spacing={5}>
          {miniOrb(18)}
          {props.handsFree && isListening ? (
            <Image systemName="lock.fill" size={10} color={green} />
          ) : null}
        </HStack>
      ),
      compactTrailing: isListening ? (
        <Image systemName="waveform" size={13} color={green} />
      ) : isProcessing ? (
        <Text modifiers={[font({ size: 11 }), bold(), foregroundStyle(green)]}>Working</Text>
      ) : (
        <Image systemName="checkmark" size={12} color={green} />
      ),
      minimal: miniOrb(16),
      expandedLeading: (
        <HStack spacing={6}>
          {miniOrb(22)}
          <Text modifiers={[font({ size: 12 }), bold(), foregroundStyle(green)]}>
            {props.badge}
          </Text>
        </HStack>
      ),
      expandedTrailing: isListening ? (
        <Image systemName="waveform" size={14} color={green} />
      ) : isConfirmed ? (
        <Image systemName="checkmark" size={13} color={green} />
      ) : (
        <Text modifiers={[font({ size: 11 }), foregroundStyle("#8E8E93")]}>Orbit</Text>
      ),
      expandedCenter: (
        <Text modifiers={[font({ size: 14 }), bold(), foregroundStyle("#EDEDED"), lineLimit(1)]}>
          {props.headline}
        </Text>
      ),
      expandedBottom: (
        <Text modifiers={[font({ size: 12 }), foregroundStyle("#8E8E93"), lineLimit(1)]}>
          {props.subtitle || (isListening ? "Tap to stop and send" : "Orbit Quick Voice")}
        </Text>
      ),
    };
  }
);

let dismissTimer: ReturnType<typeof setTimeout> | null = null;

export async function syncOrbitVoiceLiveActivity(
  props: OrbitVoiceActivityProps,
  deepLinkUrl = "orbit://voice?action=stop"
): Promise<void> {
  if (Platform.OS !== "ios") return;
  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  try {
    const existing = OrbitVoiceActivity.getInstances();
    if (props.status === "idle") {
      for (const inst of existing) {
        await inst.end("immediate").catch(() => {});
      }
      return;
    }

    if (existing.length > 0) {
      for (const inst of existing) {
        await inst.update(props).catch(() => {});
      }
    } else {
      OrbitVoiceActivity.start(props, deepLinkUrl);
    }

    if (props.status === "confirmed") {
      dismissTimer = setTimeout(() => {
        for (const inst of OrbitVoiceActivity.getInstances()) {
          void inst.end("default").catch(() => {});
        }
      }, 6500);
    }
  } catch {
    // Live Activity unavailable in Expo Go or without prebuild.
  }
}
