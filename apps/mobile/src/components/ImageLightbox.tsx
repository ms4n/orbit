import React, { useEffect } from "react";
import { Modal, Pressable, Share, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { PANEL_SPRING } from "../lib/motion";

export interface LightboxImage {
  uri: string;
  headers?: Record<string, string>;
  caption?: string;
}

interface ImageLightboxProps {
  image: LightboxImage | null;
  onClose: () => void;
}

export function ImageLightbox({ image, onClose }: ImageLightboxProps) {
  const insets = useSafeAreaInsets();
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);

  useEffect(() => {
    scale.value = 1;
    savedScale.value = 1;
    translateX.value = 0;
    translateY.value = 0;
    savedX.value = 0;
    savedY.value = 0;
  }, [image, scale, savedScale, translateX, translateY, savedX, savedY]);

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = Math.max(0.85, Math.min(4.5, savedScale.value * e.scale));
    })
    .onEnd(() => {
      if (scale.value < 1.02) {
        scale.value = withSpring(1, PANEL_SPRING);
        savedScale.value = 1;
        translateX.value = withSpring(0, PANEL_SPRING);
        translateY.value = withSpring(0, PANEL_SPRING);
        savedX.value = 0;
        savedY.value = 0;
      } else {
        savedScale.value = scale.value;
      }
    });

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      if (savedScale.value > 1.05) {
        translateX.value = savedX.value + e.translationX;
        translateY.value = savedY.value + e.translationY;
      } else {
        translateY.value = e.translationY;
      }
    })
    .onEnd((e) => {
      if (savedScale.value <= 1.05) {
        if (Math.abs(e.translationY) > 110 || Math.abs(e.velocityY) > 900) {
          runOnJS(onClose)();
          return;
        }
        translateY.value = withSpring(0, PANEL_SPRING);
      } else {
        savedX.value = translateX.value;
        savedY.value = translateY.value;
      }
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (savedScale.value > 1.2) {
        scale.value = withSpring(1, PANEL_SPRING);
        savedScale.value = 1;
        translateX.value = withSpring(0, PANEL_SPRING);
        translateY.value = withSpring(0, PANEL_SPRING);
        savedX.value = 0;
        savedY.value = 0;
      } else {
        scale.value = withSpring(2.2, PANEL_SPRING);
        savedScale.value = 2.2;
      }
    });

  const composed = Gesture.Simultaneous(pinch, Gesture.Race(doubleTap, pan));

  const imgStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  if (!image) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.root}>
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <Pressable onPress={onClose} hitSlop={12} style={styles.topBtn}>
            <Ionicons name="close" size={22} color="#FFFFFF" />
          </Pressable>
          <Text numberOfLines={1} style={styles.caption}>
            {image.caption || "Preview"}
          </Text>
          <Pressable
            onPress={() => Share.share({ url: image.uri, message: image.uri }).catch(() => {})}
            hitSlop={12}
            style={styles.topBtn}
          >
            <Ionicons name="share-outline" size={20} color="#FFFFFF" />
          </Pressable>
        </View>

        <GestureDetector gesture={composed}>
          <Animated.View style={[styles.stage, imgStyle]}>
            <Image
              source={{ uri: image.uri, headers: image.headers }}
              style={styles.fullImage}
              contentFit="contain"
            />
          </Animated.View>
        </GestureDetector>

        <View style={[styles.hintBar, { paddingBottom: insets.bottom + 14 }]}>
          <Text style={styles.hintText}>Pinch or double-tap to zoom · Swipe down to close</Text>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.96)",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 10,
    zIndex: 2,
  },
  topBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  caption: {
    flex: 1,
    color: "#EDEDED",
    fontSize: 14,
    fontWeight: "600",
    textAlign: "center",
  },
  stage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  fullImage: {
    width: "100%",
    height: "100%",
  },
  hintBar: {
    alignItems: "center",
    paddingTop: 8,
  },
  hintText: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
  },
});
