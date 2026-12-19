import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { haptics } from "../lib/haptics";
import { SWIPE_SPRING } from "../lib/motion";
import { RADII } from "../theme/tokens";

export interface SwipeActionConfig {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  onTrigger: () => void;
}

interface SwipeableRowProps {
  children: React.ReactNode;
  leftAction?: SwipeActionConfig;
  rightAction?: SwipeActionConfig;
  borderRadius?: number;
}

const THRESHOLD = 74;
const MAX_PULL = 112;

/**
 * 120fps UI-thread swipeable card/row (impossible cleanly in iOS Safari PWA).
 * Vertical scroll stays untouched via activeOffsetX / failOffsetY.
 */
export function SwipeableRow({
  children,
  leftAction,
  rightAction,
  borderRadius = RADII.row,
}: SwipeableRowProps) {
  const translateX = useSharedValue(0);
  const crossedSide = useSharedValue<number>(0); // -1 left, 0 none, 1 right

  const triggerLeft = () => leftAction?.onTrigger();
  const triggerRight = () => rightAction?.onTrigger();

  const pan = Gesture.Pan()
    .activeOffsetX([-14, 14])
    .failOffsetY([-10, 10])
    .onUpdate((e) => {
      let next = e.translationX;
      if (next > 0 && !leftAction) next = 0;
      if (next < 0 && !rightAction) next = 0;
      if (next > MAX_PULL) next = MAX_PULL + (next - MAX_PULL) * 0.2;
      if (next < -MAX_PULL) next = -MAX_PULL + (next + MAX_PULL) * 0.2;
      translateX.value = next;

      const side = next >= THRESHOLD ? 1 : next <= -THRESHOLD ? -1 : 0;
      if (side !== crossedSide.value) {
        crossedSide.value = side;
        if (side !== 0) runOnJS(haptics.medium)();
      }
    })
    .onEnd(() => {
      const side = crossedSide.value;
      crossedSide.value = 0;
      translateX.value = withSpring(0, SWIPE_SPRING);
      if (side === 1 && leftAction) runOnJS(triggerLeft)();
      else if (side === -1 && rightAction) runOnJS(triggerRight)();
    })
    .onFinalize(() => {
      crossedSide.value = 0;
      translateX.value = withSpring(0, SWIPE_SPRING);
    });

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const leftRevealStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [0, 20, THRESHOLD], [0, 0.5, 1], "clamp"),
  }));

  const rightRevealStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [-THRESHOLD, -20, 0], [1, 0.5, 0], "clamp"),
  }));

  return (
    <View style={[styles.container, { borderRadius }]}>
      {leftAction ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.actionBg,
            styles.leftBg,
            { backgroundColor: leftAction.color, borderRadius },
            leftRevealStyle,
          ]}
        >
          <Ionicons name={leftAction.icon} size={18} color="#FFFFFF" />
          <Text style={styles.actionLabel}>{leftAction.label}</Text>
        </Animated.View>
      ) : null}

      {rightAction ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.actionBg,
            styles.rightBg,
            { backgroundColor: rightAction.color, borderRadius },
            rightRevealStyle,
          ]}
        >
          <Text style={styles.actionLabel}>{rightAction.label}</Text>
          <Ionicons name={rightAction.icon} size={18} color="#FFFFFF" />
        </Animated.View>
      ) : null}

      <GestureDetector gesture={pan}>
        <Animated.View style={contentStyle}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "relative",
    overflow: "hidden",
  },
  actionBg: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    gap: 8,
  },
  leftBg: {
    justifyContent: "flex-start",
  },
  rightBg: {
    justifyContent: "flex-end",
  },
  actionLabel: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: -0.1,
  },
});
