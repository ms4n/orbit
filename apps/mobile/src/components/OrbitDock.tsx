import React, { useCallback, useEffect, useRef, useState } from "react";
import {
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
  type AssistantAction,
  type AssistantResult,
} from "../lib/assistantApi";
import { haptics } from "../lib/haptics";
import { INDICATOR_SPRING, PRESS_SPRING } from "../lib/motion";
import { saveVoiceBackup } from "../lib/voiceBackup";
import { useWorkspace } from "../lib/workspaceContext";
import { useOrbitTheme } from "../theme/ThemeProvider";
import { RADII } from "../theme/tokens";
import { syncOrbitVoiceLiveActivity } from "../widgets/OrbitVoiceActivity";
import { syncOrbitVoiceWidget } from "../widgets/OrbitVoiceWidget";
import {
  INITIAL_VOICE_WIDGET_PROPS,
  clearLastVoiceActionState,
  loadLastVoiceActionState,
  resolveResultOpenUrl,
  saveLastVoiceActionState,
  summarizeAssistantResult,
} from "../widgets/voiceWidgetTypes";
import { BoardDockIcon, MyWorkDockIcon, ProjectsDockIcon } from "./OrbitIcons";
import { OrbitOrb, VoiceGlow, VoiceThinkBars, type OrbPhase } from "./OrbitOrb";

type OrbitTabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>>[0];

const TABS = [
  { name: "index", href: "/(tabs)" as const, label: "Board", Icon: BoardDockIcon },
  { name: "my-work", href: "/(tabs)/my-work" as const, label: "My Work", Icon: MyWorkDockIcon },
  { name: "projects", href: "/(tabs)/projects" as const, label: "Projects", Icon: ProjectsDockIcon },
] as const;

const PAD = 5;
const CANCEL_SLIDE_PX = -72;
const MAX_PTT_SECONDS = 60;
const WARN_PTT_SECONDS = 50;
const MAX_HANDSFREE_SECONDS = 120;
const WARN_HANDSFREE_SECONDS = 105;

type VoiceCaptureMode = "idle" | "ptt" | "handsfree";

function formatMmSs(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function OrbitDock({ state }: OrbitTabBarProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme, mode } = useOrbitTheme();
  const { setVoiceOpen, screenContext, voiceCommand, clearVoiceCommand } = useWorkspace();
  const { invalidateAll } = useOrbitMutations();

  const isDark = mode === "dark";
  const voiceGreen = isDark ? "#B5E668" : "#44790C";
  const voiceGreenTint = isDark ? "rgba(151, 205, 69, 0.18)" : "rgba(74, 127, 14, 0.12)";

  // Sliding dock indicator state (UI-thread 120fps)
  const [slotWidth, setSlotWidth] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const slotWidthSV = useSharedValue(0);
  const pillX = useSharedValue(0);
  const pillScale = useSharedValue(1);
  const lastCrossedSV = useSharedValue(state.index);

  // Voice capture state: idle | ptt (Push-to-Talk) | handsfree (Double-tap / widget locked)
  const [voiceMode, setVoiceMode] = useState<VoiceCaptureMode>("idle");
  const [cancellingVoice, setCancellingVoice] = useState(false);
  const [sendingVoice, setSendingVoice] = useState(false);
  const [quickToast, setQuickToast] = useState<AssistantResult | null>(null);
  const [undoingToast, setUndoingToast] = useState(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captureWantedRef = useRef<VoiceCaptureMode>("idle");
  const recordingActiveRef = useRef(false);
  const cancellingRef = useRef(false);
  const warnedCapRef = useRef(false);
  const lastTapUpAtRef = useRef(0);
  const lastSummaryRef = useRef<{ summary: string; openUrl: string }>({
    summary: "Tap orb to capture by voice",
    openUrl: "orbit://voice?mode=handsfree",
  });

  const orbScale = useSharedValue(1);
  const micLevel = useSharedValue(0);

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

  // Hydrate last confirmed action summary for widget idle footer
  useEffect(() => {
    loadLastVoiceActionState()
      .then((saved) => {
        if (saved?.summary) {
          lastSummaryRef.current = { summary: saved.summary, openUrl: saved.openUrl };
        }
      })
      .catch(() => {});
  }, []);

  // Live audio metering drives the soft bottom green VoiceGlow on the UI thread
  useEffect(() => {
    if (voiceMode === "idle") {
      micLevel.value = withTiming(0, { duration: 180 });
      return;
    }
    const db = typeof recorderState.metering === "number" ? recorderState.metering : -50;
    const norm = Math.max(0, Math.min(1, (db + 55) / 50));
    micLevel.value = withTiming(norm, { duration: 90 });
  }, [voiceMode, recorderState.metering, micLevel]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = useCallback((res: AssistantResult) => {
    setQuickToast(res);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setQuickToast(null), 7000);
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

  // Unified voice capture start (supports both Push-to-Talk and Hands-Free Lock)
  const startVoiceCapture = useCallback(
    async (requestedMode: "ptt" | "handsfree") => {
      if (sendingVoice || captureWantedRef.current !== "idle") return;

      // Double-tap-and-hold automatically promotes a hold right after a tap into Hands-Free Lock.
      const effectiveMode: "ptt" | "handsfree" =
        requestedMode === "ptt" && Date.now() - lastTapUpAtRef.current < 380
          ? "handsfree"
          : requestedMode;

      captureWantedRef.current = effectiveMode;
      cancellingRef.current = false;
      warnedCapRef.current = false;
      setCancellingVoice(false);
      setQuickToast(null);

      // Check existing permission first so we never launch an OS dialog mid-hold.
      const existing = await AudioModule.getRecordingPermissionsAsync();
      if (!existing.granted) {
        captureWantedRef.current = "idle";
        const req = await AudioModule.requestRecordingPermissionsAsync();
        if (!req.granted) {
          Alert.alert(
            "Microphone access needed",
            "Allow microphone access in Settings to use Orbit Quick Voice.",
            [
              { text: "Cancel", style: "cancel" },
              { text: "Open Settings", onPress: () => Linking.openSettings().catch(() => {}) },
            ]
          );
        }
        return;
      }

      const isCancelledBeforeStart = () => captureWantedRef.current === "idle";
      if (isCancelledBeforeStart()) return;

      try {
        await AudioModule.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync();
        if (isCancelledBeforeStart()) {
          await AudioModule.setAudioModeAsync({
            allowsRecording: false,
            playsInSilentMode: true,
          }).catch(() => {});
          return;
        }
        recorder.record();
        recordingActiveRef.current = true;
        setVoiceMode(effectiveMode);
        if (effectiveMode === "handsfree") {
          haptics.success();
        } else {
          haptics.heavy();
        }

        const isHF = effectiveMode === "handsfree";
        syncOrbitVoiceWidget({
          ...INITIAL_VOICE_WIDGET_PROPS,
          status: "listening",
          handsFree: isHF,
          badge: isHF ? "Hands-free" : "Listening",
          headline: isHF ? "Hands-free" : "Listening",
          subtitle: isHF ? "Listening until tapped again" : "Release to send",
          lastAction: lastSummaryRef.current.summary,
          openUrl: "orbit://voice?action=stop",
        });
        void syncOrbitVoiceLiveActivity(
          {
            status: "listening",
            handsFree: isHF,
            badge: isHF ? "Hands-free" : "Listening",
            headline: "Listening...",
            subtitle: isHF ? "Tap orb or Dynamic Island to finish" : "Release to send",
          },
          "orbit://voice?action=stop"
        );
      } catch {
        captureWantedRef.current = "idle";
        recordingActiveRef.current = false;
        setVoiceMode("idle");
        await AudioModule.setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => {});
      }
    },
    [recorder, sendingVoice]
  );

  const updateHoldCancel = useCallback((cancel: boolean) => {
    if (captureWantedRef.current !== "ptt") return;
    if (cancellingRef.current === cancel) return;
    cancellingRef.current = cancel;
    setCancellingVoice(cancel);
    if (cancel) haptics.warning();
    else haptics.select();
  }, []);

  const finishVoiceCapture = useCallback(
    async (forceCancel = false) => {
      const wasWanted = captureWantedRef.current !== "idle";
      captureWantedRef.current = "idle";
      if (!wasWanted && !recordingActiveRef.current) return;

      const wasRecording = recordingActiveRef.current;
      recordingActiveRef.current = false;
      const shouldCancel = forceCancel || cancellingRef.current;
      setVoiceMode("idle");
      setCancellingVoice(false);
      cancellingRef.current = false;

      if (!wasRecording) return;

      try {
        await recorder.stop();
      } finally {
        // Reset iOS audio routing so subsequent playback uses speaker instead of earpiece.
        await AudioModule.setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => {});
      }

      if (shouldCancel) {
        haptics.error();
        syncOrbitVoiceWidget({
          ...INITIAL_VOICE_WIDGET_PROPS,
          lastAction: lastSummaryRef.current.summary,
          openUrl: lastSummaryRef.current.openUrl,
        });
        void syncOrbitVoiceLiveActivity({
          status: "idle",
          handsFree: false,
          badge: "Ready",
          headline: "Quick add",
          subtitle: "",
        });
        return;
      }

      const uri = recorder.uri;
      if (!uri) return;
      const idemKey = Crypto.randomUUID();
      setSendingVoice(true);

      syncOrbitVoiceWidget({
        ...INITIAL_VOICE_WIDGET_PROPS,
        status: "processing",
        badge: "Working",
        headline: "Working on it...",
        subtitle: "Filing action in Orbit",
        lastAction: lastSummaryRef.current.summary,
      });
      void syncOrbitVoiceLiveActivity(
        {
          status: "processing",
          handsFree: false,
          badge: "Working",
          headline: "Working on it",
          subtitle: "Transcribing and filing action",
        },
        "orbit://"
      );

      try {
        const res = await sendAssistantVoice(uri, screenContext, "audio/m4a", idemKey);
        invalidateAll();
        haptics.success();
        showToast(res);

        const widgetProps = summarizeAssistantResult(res);
        lastSummaryRef.current = {
          summary: widgetProps.lastAction,
          openUrl: widgetProps.openUrl,
        };
        await saveLastVoiceActionState(res, widgetProps.lastAction, widgetProps.openUrl);
        syncOrbitVoiceWidget(widgetProps);
        void syncOrbitVoiceLiveActivity(
          {
            status: "confirmed",
            handsFree: false,
            badge: widgetProps.badge,
            headline: widgetProps.headline,
            subtitle: widgetProps.subtitle,
          },
          widgetProps.openUrl
        );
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
        syncOrbitVoiceWidget({
          ...INITIAL_VOICE_WIDGET_PROPS,
          lastAction: "Saved clip offline · Tap to retry",
        });
        void syncOrbitVoiceLiveActivity({
          status: "idle",
          handsFree: false,
          badge: "Saved",
          headline: "Clip saved offline",
          subtitle: "",
        });
      } finally {
        setSendingVoice(false);
      }
    },
    [invalidateAll, recorder, screenContext, showToast]
  );

  const performUndo = useCallback(
    async (explicitActions?: AssistantAction[]) => {
      setUndoingToast(true);
      try {
        let actions = explicitActions;
        if (!actions?.length) {
          const saved = await loadLastVoiceActionState();
          actions = saved?.actions;
        }
        if (actions?.length && canUndoActions(actions)) {
          await undoAssistantActions(actions);
          await clearLastVoiceActionState();
          invalidateAll();
          haptics.select();
          lastSummaryRef.current = {
            summary: "Undid last voice action",
            openUrl: "orbit://voice?mode=handsfree",
          };
          syncOrbitVoiceWidget({
            ...INITIAL_VOICE_WIDGET_PROPS,
            lastAction: "Undid last voice action",
            lastWhen: "now",
          });
          showToast({
            transcript: "",
            reply: "Undone.",
            actions: [],
          });
        } else {
          setQuickToast(null);
        }
      } catch {
        haptics.error();
      } finally {
        setUndoingToast(false);
      }
    },
    [invalidateAll, showToast]
  );

  // Handle deep-link voice commands coming from Home Screen widgets or Dynamic Island
  useEffect(() => {
    if (!voiceCommand) return;
    const cmd = voiceCommand.type;
    clearVoiceCommand();
    if (cmd === "start-handsfree") {
      void startVoiceCapture("handsfree");
    } else if (cmd === "stop") {
      void finishVoiceCapture(false);
    } else if (cmd === "undo") {
      void performUndo();
    }
  }, [voiceCommand, clearVoiceCommand, startVoiceCapture, finishVoiceCapture, performUndo]);

  // Auto-warn and auto-stop cap (60s for Push-to-Talk, 120s for Hands-Free)
  const recSec = Math.floor((recorderState.durationMillis ?? 0) / 1000);
  useEffect(() => {
    if (voiceMode === "idle") return;
    const warnAt = voiceMode === "handsfree" ? WARN_HANDSFREE_SECONDS : WARN_PTT_SECONDS;
    const maxAt = voiceMode === "handsfree" ? MAX_HANDSFREE_SECONDS : MAX_PTT_SECONDS;
    if (recSec >= warnAt && !warnedCapRef.current) {
      warnedCapRef.current = true;
      haptics.warning();
    }
    if (recSec >= maxAt) {
      void finishVoiceCapture(false);
    }
  }, [voiceMode, recSec, finishVoiceCapture]);

  const handleSingleOrbTap = useCallback(() => {
    lastTapUpAtRef.current = Date.now();
    if (captureWantedRef.current === "handsfree") {
      haptics.medium();
      void finishVoiceCapture(false);
      return;
    }
    if (sendingVoice) return;
    haptics.medium();
    setVoiceOpen(true);
  }, [finishVoiceCapture, sendingVoice, setVoiceOpen]);

  const handleDoubleOrbTap = useCallback(() => {
    if (sendingVoice) return;
    if (captureWantedRef.current === "handsfree") {
      void finishVoiceCapture(false);
      return;
    }
    void startVoiceCapture("handsfree");
  }, [finishVoiceCapture, sendingVoice, startVoiceCapture]);

  const handleHoldFinalize = useCallback(() => {
    // Only Push-to-Talk stops on finger lift; Hands-Free stays locked open until tapped again.
    if (captureWantedRef.current === "ptt") {
      void finishVoiceCapture(false);
    }
  }, [finishVoiceCapture]);

  const isHandsFree = voiceMode === "handsfree";

  const orbDoubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDelay(280)
    .enabled(!isHandsFree)
    .onEnd(() => {
      orbScale.value = withSpring(1, PRESS_SPRING);
      runOnJS(handleDoubleOrbTap)();
    });

  const orbSingleTap = Gesture.Tap()
    .numberOfTaps(1)
    .maxDuration(240)
    .onBegin(() => {
      orbScale.value = withSpring(0.93, PRESS_SPRING);
    })
    .onEnd(() => {
      orbScale.value = withSpring(1, PRESS_SPRING);
      runOnJS(handleSingleOrbTap)();
    })
    .onFinalize(() => {
      orbScale.value = withSpring(1, PRESS_SPRING);
    });

  const orbHold = Gesture.Pan()
    .activateAfterLongPress(220)
    .enabled(!isHandsFree)
    .onStart(() => {
      orbScale.value = withSpring(1.08, PRESS_SPRING);
      runOnJS(startVoiceCapture)("ptt");
    })
    .onUpdate((e) => {
      runOnJS(updateHoldCancel)(e.translationX < CANCEL_SLIDE_PX);
    })
    .onFinalize(() => {
      orbScale.value = withSpring(1, PRESS_SPRING);
      runOnJS(handleHoldFinalize)();
    });

  // When Hands-Free is locked, single tap wins immediately with zero double-tap delay.
  const orbGesture = isHandsFree
    ? orbSingleTap
    : Gesture.Exclusive(orbHold, orbDoubleTap, orbSingleTap);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pillX.value }, { scale: pillScale.value }],
  }));

  const orbAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: orbScale.value }],
  }));

  const orbPhase: OrbPhase = sendingVoice
    ? "thinking"
    : voiceMode !== "idle"
      ? "listening"
      : "idle";

  const shownIndex = hoverIndex ?? state.index;
  const useLiquidGlass = isLiquidGlassAvailable();

  const dockBarContent = (
    <>
      {!useLiquidGlass ? (
        <>
          <BlurView
            intensity={isDark ? 68 : 75}
            tint={isDark ? "dark" : "light"}
            style={StyleSheet.absoluteFill}
          />
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: isDark ? "rgba(24,24,26,0.56)" : "rgba(255,255,255,0.68)",
              },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.specularRim,
              {
                borderTopColor: isDark ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.85)",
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
              backgroundColor: isDark ? "rgba(255,255,255,0.11)" : "rgba(0,0,0,0.06)",
              borderColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.045)",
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

  const toastSummary = quickToast ? summarizeAssistantResult(quickToast) : null;
  const toastHasTarget = Boolean(
    quickToast && resolveResultOpenUrl(quickToast) !== "orbit://"
  );

  const openToastTarget = () => {
    if (!quickToast) return;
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
  };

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

      {/* Original Green Orbit Orb: Hold for Push-to-Talk, Double-Tap for Hands-Free, Tap for Sheet */}
      <GestureDetector gesture={orbGesture}>
        <Animated.View
          accessible
          accessibilityRole="button"
          accessibilityLabel={
            isHandsFree
              ? "Hands-free recording active. Tap to finish and send."
              : "Orbit Voice Assistant. Hold to talk, double-tap for hands-free, or tap to open."
          }
          style={[styles.orbWrap, orbAnimStyle]}
        >
          <View
            style={[
              styles.orbShadow,
              cancellingVoice && { shadowColor: theme.p1Urgent, shadowOpacity: 0.5 },
            ]}
          >
            <OrbitOrb phase={orbPhase} size={60} />
          </View>

          {isHandsFree ? (
            <View
              style={[
                styles.lockBadge,
                {
                  backgroundColor: theme.bgSurface,
                  borderColor: theme.borderStrong,
                },
              ]}
            >
              <Ionicons name="lock-closed" size={11} color={voiceGreen} />
            </View>
          ) : null}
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
      {/* Original soft bottom green wave matching .voice-glow in voice.css */}
      <VoiceGlow phase={orbPhase} level={micLevel} />

      {/* Floating HUD while listening or processing */}
      {voiceMode !== "idle" || sendingVoice ? (
        <View
          style={[
            styles.hudPill,
            {
              backgroundColor: cancellingVoice
                ? "rgba(255,69,58,0.92)"
                : isDark
                  ? "rgba(30,30,30,0.94)"
                  : "rgba(255,255,255,0.96)",
              borderColor: cancellingVoice ? theme.p1Urgent : theme.borderStrong,
            },
          ]}
        >
          {sendingVoice ? (
            <>
              <VoiceThinkBars dark={isDark} />
              <Text style={[styles.hudText, { color: theme.textPrimary }]}>
                Working on it...
              </Text>
            </>
          ) : isHandsFree ? (
            <>
              <Ionicons name="lock-closed" size={13} color={voiceGreen} />
              <Text style={[styles.hudTime, { color: theme.textPrimary }]}>
                {formatMmSs(recSec)}
              </Text>
              <Text style={[styles.hudSub, { color: theme.textSecondary }]}>
                Tap orb to finish
              </Text>
              <Pressable
                onPress={() => {
                  void finishVoiceCapture(true);
                }}
                hitSlop={10}
                style={[styles.hudCancelBtn, { backgroundColor: theme.bgActive }]}
              >
                <Ionicons name="close" size={14} color={theme.textSecondary} />
              </Pressable>
            </>
          ) : (
            <>
              <View
                style={[
                  styles.recDot,
                  { backgroundColor: cancellingVoice ? "#FFFFFF" : voiceGreen },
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
                  : `${formatMmSs(recSec)} · Slide left to cancel`}
              </Text>
            </>
          )}
        </View>
      ) : quickToast && toastSummary ? (
        <View
          style={[
            styles.toastCard,
            {
              backgroundColor: theme.bgElevated,
              borderColor: theme.borderStrong,
            },
          ]}
        >
          <View style={styles.toastTop}>
            <View style={[styles.toastCheck, { backgroundColor: voiceGreenTint }]}>
              <Ionicons name="checkmark" size={17} color={voiceGreen} />
            </View>
            <View style={styles.toastBody}>
              <Text numberOfLines={2} style={[styles.toastTitle, { color: theme.textPrimary }]}>
                {toastSummary.badge !== "Orbit" && toastSummary.badge !== "Done"
                  ? `${toastSummary.badge} · ${toastSummary.headline}`
                  : toastSummary.headline}
              </Text>
              {toastSummary.subtitle ? (
                <Text numberOfLines={1} style={[styles.toastSub, { color: theme.textSecondary }]}>
                  {toastSummary.subtitle}
                </Text>
              ) : null}
            </View>
            <Pressable onPress={() => setQuickToast(null)} hitSlop={8}>
              <Ionicons name="close" size={16} color={theme.textTertiary} />
            </Pressable>
          </View>

          {toastHasTarget || canUndoActions(quickToast.actions) ? (
            <View style={styles.toastActions}>
              {toastHasTarget ? (
                <Pressable
                  onPress={openToastTarget}
                  style={[styles.toastBtn, { backgroundColor: theme.textPrimary }]}
                >
                  <Text style={[styles.toastBtnText, { color: theme.bgCanvas }]}>Open</Text>
                  <Ionicons name="arrow-up-outline" size={13} color={theme.bgCanvas} style={styles.openArrow} />
                </Pressable>
              ) : null}
              {canUndoActions(quickToast.actions) ? (
                <Pressable
                  disabled={undoingToast}
                  onPress={() => {
                    void performUndo(quickToast.actions);
                  }}
                  style={[styles.toastBtn, { backgroundColor: theme.bgActive }]}
                >
                  <Ionicons name="arrow-undo-outline" size={13} color={theme.textPrimary} />
                  <Text style={[styles.toastBtnText, { color: theme.textPrimary }]}>
                    {undoingToast ? "Undoing..." : "Undo"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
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
    height: 60,
    borderRadius: RADII.pill,
    borderWidth: 1,
    overflow: "hidden",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.24,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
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
    width: 60,
    height: 60,
    alignItems: "center",
    justifyContent: "center",
  },
  orbShadow: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#497E0D",
    shadowOpacity: 0.34,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 10,
  },
  lockBadge: {
    position: "absolute",
    top: -3,
    right: -3,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  hudPill: {
    alignSelf: "flex-end",
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 14,
    height: 40,
    borderRadius: RADII.pill,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
  },
  recDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  hudText: {
    fontSize: 13,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  hudTime: {
    fontSize: 13.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  hudSub: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  hudCancelBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  toastCard: {
    padding: 13,
    borderRadius: 18,
    borderWidth: 1,
    gap: 11,
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  toastTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 11,
  },
  toastCheck: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  toastBody: {
    flex: 1,
    gap: 2,
  },
  toastTitle: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: "600",
    letterSpacing: -0.15,
  },
  toastSub: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  toastActions: {
    flexDirection: "row",
    gap: 8,
  },
  toastBtn: {
    flex: 1,
    height: 36,
    borderRadius: RADII.pill,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  toastBtnText: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  openArrow: {
    transform: [{ rotate: "45deg" }],
  },
});
