import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import * as Crypto from "expo-crypto";
import type { Tabs } from "expo-router";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BlurView } from "expo-blur";
import { GlassContainer, GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { Ionicons } from "@expo/vector-icons";
import { AudioModule, RecordingPresets, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useOrbitMutations } from "../hooks/useOrbitData";
import {
  canUndoActions,
  isReportAction,
  sendAssistantVoice,
  undoAssistantActions,
  type AssistantResult,
} from "../lib/assistantApi";
import { haptics } from "../lib/haptics";
import { INDICATOR_SPRING, PRESS_SPRING } from "../lib/motion";
import { saveVoiceBackup } from "../lib/voiceBackup";
import { useWorkspace } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";
import { BoardDockIcon, MyWorkDockIcon, OrbitOrbSvg, ProjectsDockIcon } from "./OrbitIcons";

type OrbitTabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>>[0];

const TABS = [
  { name: "index", href: "/(tabs)" as const, label: "Board", Icon: BoardDockIcon },
  { name: "my-work", href: "/(tabs)/my-work" as const, label: "My Work", Icon: MyWorkDockIcon },
  { name: "projects", href: "/(tabs)/projects" as const, label: "Projects", Icon: ProjectsDockIcon },
] as const;

const PAD = 5;
const CANCEL_SLIDE_PX = -72;
const MAX_HOLD_SECONDS = 60;
const WARN_HOLD_SECONDS = 50;

function formatMmSs(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function OrbitDock({ state }: OrbitTabBarProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme, mode } = useOrbitTheme();
  const { setVoiceOpen, screenContext } = useWorkspace();
  const { invalidateAll } = useOrbitMutations();

  // Sliding dock indicator state (UI-thread 120fps)
  const [slotWidth, setSlotWidth] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const slotWidthSV = useSharedValue(0);
  const pillX = useSharedValue(0);
  const pillScale = useSharedValue(1);
  const lastCrossedSV = useSharedValue(state.index);

  // Hold-to-Talk Voice Orb state
  const [holdingVoice, setHoldingVoice] = useState(false);
  const [cancellingVoice, setCancellingVoice] = useState(false);
  const [sendingVoice, setSendingVoice] = useState(false);
  const [quickToast, setQuickToast] = useState<AssistantResult | null>(null);
  const [undoingToast, setUndoingToast] = useState(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdWantedRef = useRef(false);
  const recordingActiveRef = useRef(false);
  const cancellingRef = useRef(false);
  const warned50Ref = useRef(false);

  const orbScale = useSharedValue(1);
  const auraScale = useSharedValue(1);
  const auraOpacity = useSharedValue(0);

  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
  });
  const recorderState = useAudioRecorderState(recorder, 80);

  // Sync pill indicator when active tab changes externally
  useEffect(() => {
    if (slotWidth <= 0) return;
    pillX.value = withSpring(state.index * slotWidth, INDICATOR_SPRING);
    lastCrossedSV.value = state.index;
  }, [state.index, slotWidth, pillX, lastCrossedSV]);

  // Live audio metering drives the glowing Voice Orb aura on the UI thread
  useEffect(() => {
    if (!holdingVoice) {
      auraScale.value = withTiming(1, { duration: 160 });
      auraOpacity.value = withTiming(0, { duration: 160 });
      return;
    }
    const db = typeof recorderState.metering === "number" ? recorderState.metering : -50;
    const norm = Math.max(0, Math.min(1, (db + 55) / 50));
    auraScale.value = withSpring(1.16 + norm * 0.42, PRESS_SPRING);
    auraOpacity.value = withTiming(0.28 + norm * 0.45, { duration: 90 });
  }, [holdingVoice, recorderState.metering, auraScale, auraOpacity]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = useCallback((res: AssistantResult) => {
    setQuickToast(res);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setQuickToast(null), 6500);
  }, []);

  const navigateToIndex = useCallback(
    (index: number) => {
      const target = TABS[index];
      if (!target || state.index === index) return;
      router.navigate(target.href);
    },
    [router, state.index]
  );

  const onTabHoverChange = useCallback((idx: number | null) => {
    setHoverIndex(idx);
    if (idx !== null) haptics.select();
  }, []);

  const onPillLayout = (e: LayoutChangeEvent) => {
    const inner = Math.max(0, e.nativeEvent.layout.width - PAD * 2);
    const nextSlot = inner / TABS.length;
    setSlotWidth(nextSlot);
    slotWidthSV.value = nextSlot;
    pillX.value = state.index * nextSlot;
  };

  // Interactive slide-to-switch gesture across the 3-tab dock
  const panDockGesture = Gesture.Pan()
    .minDistance(5)
    .onBegin(() => {
      pillScale.value = withSpring(1.04, PRESS_SPRING);
    })
    .onUpdate((e) => {
      const slot = slotWidthSV.value;
      if (slot <= 0) return;
      const clamped = Math.max(0, Math.min((TABS.length - 1) * slot, e.x - PAD - slot / 2));
      pillX.value = clamped;
      const nearest = Math.round(clamped / slot);
      if (nearest !== lastCrossedSV.value) {
        lastCrossedSV.value = nearest;
        runOnJS(onTabHoverChange)(nearest);
      }
    })
    .onEnd(() => {
      const slot = slotWidthSV.value;
      if (slot <= 0) return;
      const idx = Math.max(0, Math.min(TABS.length - 1, Math.round(pillX.value / slot)));
      pillX.value = withSpring(idx * slot, INDICATOR_SPRING);
      pillScale.value = withSpring(1, PRESS_SPRING);
      runOnJS(setHoverIndex)(null);
      runOnJS(navigateToIndex)(idx);
    })
    .onFinalize(() => {
      pillScale.value = withSpring(1, PRESS_SPRING);
      runOnJS(setHoverIndex)(null);
    });

  const tapDockGesture = Gesture.Tap().onEnd((e) => {
    const slot = slotWidthSV.value;
    if (slot <= 0) return;
    const idx = Math.max(0, Math.min(TABS.length - 1, Math.floor((e.x - PAD) / slot)));
    pillX.value = withSpring(idx * slot, INDICATOR_SPRING);
    runOnJS(haptics.light)();
    runOnJS(navigateToIndex)(idx);
  });

  const dockGesture = Gesture.Race(panDockGesture, tapDockGesture);

  // Hold-to-Talk Voice Orb callbacks
  const startHoldRecording = useCallback(async () => {
    if (sendingVoice || holdWantedRef.current) return;
    holdWantedRef.current = true;
    cancellingRef.current = false;
    warned50Ref.current = false;
    setCancellingVoice(false);

    // Check existing permission first so we never launch an OS dialog mid-hold.
    const existing = await AudioModule.getRecordingPermissionsAsync();
    if (!existing.granted) {
      holdWantedRef.current = false;
      const req = await AudioModule.requestRecordingPermissionsAsync();
      if (!req.granted) {
        Alert.alert(
          "Microphone access needed",
          "Allow microphone access in Settings to use Orbit Hold-to-Talk.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Open Settings", onPress: () => Linking.openSettings().catch(() => {}) },
          ]
        );
      }
      return;
    }

    // Finger may have already released while checking permissions.
    if (!holdWantedRef.current) return;

    try {
      await AudioModule.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (!holdWantedRef.current) {
        await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
        return;
      }
      recorder.record();
      recordingActiveRef.current = true;
      setHoldingVoice(true);
      haptics.heavy();
    } catch {
      holdWantedRef.current = false;
      recordingActiveRef.current = false;
      setHoldingVoice(false);
      await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    }
  }, [recorder, sendingVoice]);

  const updateHoldCancel = useCallback((cancel: boolean) => {
    if (cancellingRef.current === cancel) return;
    cancellingRef.current = cancel;
    setCancellingVoice(cancel);
    if (cancel) haptics.warning();
    else haptics.select();
  }, []);

  const finishHoldRecording = useCallback(async () => {
    const wasWanted = holdWantedRef.current;
    holdWantedRef.current = false;
    if (!wasWanted && !recordingActiveRef.current) return;

    const wasRecording = recordingActiveRef.current;
    recordingActiveRef.current = false;
    const shouldCancel = cancellingRef.current;
    setHoldingVoice(false);
    setCancellingVoice(false);
    cancellingRef.current = false;

    if (!wasRecording) return;

    try {
      await recorder.stop();
    } finally {
      // Reset iOS audio routing so subsequent playback uses speaker instead of earpiece.
      await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    }

    if (shouldCancel) {
      haptics.error();
      return;
    }

    const uri = recorder.uri;
    if (!uri) return;
    const idemKey = Crypto.randomUUID();
    setSendingVoice(true);
    try {
      const res = await sendAssistantVoice(uri, screenContext, "audio/m4a", idemKey);
      invalidateAll();
      haptics.success();
      showToast(res);
    } catch (err) {
      haptics.error();
      await saveVoiceBackup({
        id: idemKey,
        uri,
        idempotencyKey: idemKey,
        screenContext,
        createdAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : "Upload failed",
      });
      showToast({
        transcript: "",
        reply: "Saved recording locally. Tap the orb to retry.",
        actions: [],
      });
    } finally {
      setSendingVoice(false);
    }
  }, [invalidateAll, recorder, screenContext, showToast]);

  // Auto-warn at 50s and auto-stop at 60s to match Orbit web's voice cap.
  const recSec = Math.floor((recorderState.durationMillis ?? 0) / 1000);
  useEffect(() => {
    if (!holdingVoice) return;
    if (recSec >= WARN_HOLD_SECONDS && !warned50Ref.current) {
      warned50Ref.current = true;
      haptics.warning();
    }
    if (recSec >= MAX_HOLD_SECONDS) {
      void finishHoldRecording();
    }
  }, [holdingVoice, recSec, finishHoldRecording]);

  const openVoiceSheet = useCallback(() => {
    haptics.medium();
    setVoiceOpen(true);
  }, [setVoiceOpen]);

  const orbTap = Gesture.Tap()
    .maxDuration(240)
    .onBegin(() => {
      orbScale.value = withSpring(0.92, PRESS_SPRING);
    })
    .onEnd(() => {
      orbScale.value = withSpring(1, PRESS_SPRING);
      runOnJS(openVoiceSheet)();
    })
    .onFinalize(() => {
      orbScale.value = withSpring(1, PRESS_SPRING);
    });

  const orbHold = Gesture.Pan()
    .activateAfterLongPress(250)
    .onStart(() => {
      orbScale.value = withSpring(1.12, PRESS_SPRING);
      runOnJS(startHoldRecording)();
    })
    .onUpdate((e) => {
      runOnJS(updateHoldCancel)(e.translationX < CANCEL_SLIDE_PX);
    })
    .onFinalize(() => {
      orbScale.value = withSpring(1, PRESS_SPRING);
      runOnJS(finishHoldRecording)();
    });

  const orbGesture = Gesture.Exclusive(orbHold, orbTap);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pillX.value }, { scale: pillScale.value }],
  }));

  const orbAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: orbScale.value }],
  }));

  const auraStyle = useAnimatedStyle(() => ({
    transform: [{ scale: auraScale.value }],
    opacity: auraOpacity.value,
  }));

  const shownIndex = hoverIndex ?? state.index;
  const useLiquidGlass = isLiquidGlassAvailable();

  const dockBarContent = (
    <>
      {!useLiquidGlass ? (
        <>
          <BlurView
            intensity={mode === "dark" ? 68 : 75}
            tint={mode === "dark" ? "dark" : "light"}
            style={StyleSheet.absoluteFill}
          />
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor:
                  mode === "dark" ? "rgba(24,24,26,0.52)" : "rgba(255,255,255,0.62)",
              },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.specularRim,
              {
                borderTopColor:
                  mode === "dark" ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.85)",
              },
            ]}
          />
        </>
      ) : null}

      {slotWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.indicator,
            {
              width: slotWidth,
              backgroundColor:
                mode === "dark" ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.065)",
              borderColor:
                mode === "dark" ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.05)",
            },
            indicatorStyle,
          ]}
        />
      ) : null}

      <View style={styles.tabsRow}>
        {TABS.map((tab, idx) => {
          const active = shownIndex === idx;
          const Icon = tab.Icon;
          return (
            <View
              key={tab.name}
              accessible
              accessibilityRole="tab"
              accessibilityLabel={tab.label}
              accessibilityState={{ selected: active }}
              style={styles.tabSlot}
            >
              <Icon active={active} size={23} />
              <Text
                numberOfLines={1}
                style={[
                  styles.tabLabel,
                  { color: active ? theme.textPrimary : theme.textSecondary },
                  active && styles.tabLabelActive,
                ]}
              >
                {tab.label}
              </Text>
            </View>
          );
        })}
      </View>
    </>
  );

  const orbInnerContent = (
    <>
      {!useLiquidGlass ? (
        <>
          <BlurView
            intensity={mode === "dark" ? 65 : 75}
            tint={mode === "dark" ? "dark" : "light"}
            style={StyleSheet.absoluteFill}
          />
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor:
                  mode === "dark" ? "rgba(24,24,28,0.5)" : "rgba(255,255,255,0.62)",
              },
            ]}
          />
        </>
      ) : null}
      {sendingVoice ? (
        <ActivityIndicator size="small" color="#7DD3FC" />
      ) : (
        <OrbitOrbSvg size={42} />
      )}
    </>
  );

  const dockRowChildren = (
    <>
      <GestureDetector gesture={dockGesture}>
        {useLiquidGlass ? (
          <GlassView
            onLayout={onPillLayout}
            glassEffectStyle="regular"
            colorScheme={mode}
            isInteractive
            style={[styles.pillOuter, { borderColor: "transparent" }]}
          >
            {dockBarContent}
          </GlassView>
        ) : (
          <View
            onLayout={onPillLayout}
            style={[styles.pillOuter, { borderColor: theme.borderStrong }]}
          >
            {dockBarContent}
          </View>
        )}
      </GestureDetector>

      {/* Floating Voice Orb: Tap to open sheet, Hold to talk immediately */}
      <GestureDetector gesture={orbGesture}>
        <Animated.View
          accessible
          accessibilityRole="button"
          accessibilityLabel="Orbit Voice Assistant. Tap to open, press and hold to talk."
          style={[styles.orbWrap, orbAnimStyle]}
        >
          <Animated.View
            pointerEvents="none"
            style={[
              styles.orbAura,
              {
                backgroundColor: cancellingVoice ? theme.p1Urgent : "#4F7DFF",
              },
              auraStyle,
            ]}
          />
          {useLiquidGlass ? (
            <GlassView
              glassEffectStyle="regular"
              colorScheme={mode}
              isInteractive
              tintColor={holdingVoice ? (cancellingVoice ? theme.p1Urgent : "#4F7DFF") : undefined}
              style={[
                styles.orbShell,
                {
                  borderColor: holdingVoice
                    ? cancellingVoice
                      ? theme.p1Urgent
                      : "#7DD3FC"
                    : "transparent",
                },
              ]}
            >
              {orbInnerContent}
            </GlassView>
          ) : (
            <View
              style={[
                styles.orbShell,
                {
                  borderColor: holdingVoice
                    ? cancellingVoice
                      ? theme.p1Urgent
                      : "#7DD3FC"
                    : theme.borderStrong,
                },
              ]}
            >
              {orbInnerContent}
            </View>
          )}
        </Animated.View>
      </GestureDetector>
    </>
  );

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.outer,
        {
          paddingBottom: Math.max(insets.bottom, 12),
        },
      ]}
    >
      {/* Floating HUD while holding the Voice Orb or right after a quick voice command */}
      {holdingVoice || sendingVoice ? (
        <View
          style={[
            styles.hudPill,
            {
              backgroundColor: cancellingVoice
                ? "rgba(255,69,58,0.92)"
                : mode === "dark"
                  ? "rgba(28,28,32,0.94)"
                  : "rgba(255,255,255,0.95)",
              borderColor: cancellingVoice ? theme.p1Urgent : theme.borderStrong,
            },
          ]}
        >
          {sendingVoice ? (
            <>
              <ActivityIndicator size="small" color={theme.focusRing} />
              <Text style={[styles.hudText, { color: theme.textPrimary }]}>
                Orbit is working on that...
              </Text>
            </>
          ) : (
            <>
              <View
                style={[
                  styles.recDot,
                  { backgroundColor: cancellingVoice ? "#FFFFFF" : theme.p1Urgent },
                ]}
              />
              <Text
                style={[
                  styles.hudText,
                  { color: cancellingVoice ? "#FFFFFF" : theme.textPrimary },
                ]}
              >
                {cancellingVoice
                  ? "Release to cancel"
                  : `Listening ${formatMmSs(recSec)} · Slide left to cancel`}
              </Text>
            </>
          )}
        </View>
      ) : quickToast ? (
        <Pressable
          onPress={() => {
            const firstReport = quickToast.actions.find(isReportAction);
            if (firstReport && firstReport.type !== "report_deleted") {
              setQuickToast(null);
              router.push(`/report/${firstReport.reportId}`);
              return;
            }
            const firstTask = quickToast.actions.find(
              (a): a is Extract<typeof a, { taskId?: string }> => "taskId" in a && Boolean(a.taskId)
            );
            if (firstTask?.taskId) {
              setQuickToast(null);
              router.push(`/task/${firstTask.taskId}`);
              return;
            }
            setQuickToast(null);
          }}
          style={[
            styles.toastCard,
            {
              backgroundColor: theme.bgElevated,
              borderColor: theme.borderStrong,
            },
          ]}
        >
          <OrbitOrbSvg size={22} />
          <Text numberOfLines={2} style={[styles.toastText, { color: theme.textPrimary }]}>
            {quickToast.reply}
          </Text>
          {canUndoActions(quickToast.actions) ? (
            <Pressable
              disabled={undoingToast}
              onPress={async () => {
                setUndoingToast(true);
                await undoAssistantActions(quickToast.actions).catch(() => {});
                invalidateAll();
                setUndoingToast(false);
                setQuickToast(null);
              }}
              hitSlop={8}
            >
              <Text style={[styles.undoBtn, { color: theme.focusRing }]}>Undo</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={() => setQuickToast(null)} hitSlop={8}>
            <Ionicons name="close" size={16} color={theme.textSecondary} />
          </Pressable>
        </Pressable>
      ) : null}

      {useLiquidGlass ? (
        <GlassContainer spacing={12} pointerEvents="box-none" style={styles.row}>
          {dockRowChildren}
        </GlassContainer>
      ) : (
        <View pointerEvents="box-none" style={styles.row}>
          {dockRowChildren}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 14,
    paddingTop: 8,
    gap: 10,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  pillOuter: {
    flex: 1,
    height: 62,
    borderRadius: RADII.pill,
    borderWidth: 1,
    overflow: "hidden",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.34,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12,
  },
  specularRim: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: RADII.pill,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  indicator: {
    position: "absolute",
    left: PAD,
    top: PAD,
    bottom: PAD,
    borderRadius: RADII.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabsRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: PAD,
  },
  tabSlot: {
    flex: 1,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  tabLabel: {
    fontSize: 10.5,
    fontWeight: "500",
    letterSpacing: -0.1,
  },
  tabLabelActive: {
    fontWeight: "600",
  },
  orbWrap: {
    width: 62,
    height: 62,
    alignItems: "center",
    justifyContent: "center",
  },
  orbAura: {
    position: "absolute",
    width: 62,
    height: 62,
    borderRadius: 31,
  },
  orbShell: {
    width: 62,
    height: 62,
    borderRadius: 31,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#4F7DFF",
    shadowOpacity: 0.38,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  hudPill: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    height: 36,
    borderRadius: RADII.pill,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  recDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  hudText: {
    fontSize: 13,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  toastCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  toastText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
  },
  undoBtn: {
    fontSize: 13,
    fontWeight: "700",
    paddingHorizontal: 4,
  },
});
