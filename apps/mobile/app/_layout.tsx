import React, { useEffect } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as Notifications from "expo-notifications";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BiometricLockOverlay } from "../src/components/BiometricLockOverlay";
import { DrawerSheet } from "../src/components/DrawerSheet";
import { IncomingShareHandler } from "../src/components/IncomingShareHandler";
import { NewReportSheet } from "../src/components/NewReportSheet";
import { OfflineBanner } from "../src/components/OfflineBanner";
import { QuickCaptureSheet } from "../src/components/QuickCaptureSheet";
import { SearchSheet } from "../src/components/SearchSheet";
import { VoiceDockSheet } from "../src/components/VoiceDockSheet";
import { useBootstrap, useInstantCacheAndSync, useReports } from "../src/hooks/useOrbitData";
import { AuthProvider, useAuth } from "../src/lib/auth";
import { syncNativeRemindersAndBadge } from "../src/lib/notifications";
import { useOrbitQuickActions } from "../src/lib/quickActions";
import { WorkspaceProvider } from "../src/lib/workspaceContext";
import { ThemeProvider, useOrbitTheme } from "../src/theme/ThemeProvider";
import { syncOrbitTodayWidget } from "../src/widgets/OrbitTodayWidget";
import { syncOrbitVoiceWidget } from "../src/widgets/OrbitVoiceWidget";
import {
  INITIAL_VOICE_WIDGET_PROPS,
  loadLastVoiceActionState,
} from "../src/widgets/voiceWidgetTypes";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 20_000,
    },
  },
});

/**
 * Report, task and settings are bottom sheets over the page beneath, as on the
 * web PWA: a transparent modal route that draws its own sheet and scrim.
 */
const SHEET_ROUTE = {
  presentation: "transparentModal",
  animation: "none",
  gestureEnabled: false,
  contentStyle: { backgroundColor: "transparent" },
} as const;

function RootNavigator() {
  const router = useRouter();
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  const { theme, mode } = useOrbitTheme();
  const { ready, token, user } = useAuth();
  const { pendingCount, refreshPendingCount } = useInstantCacheAndSync();
  const { data: bootstrap } = useBootstrap();
  const { data: reportsData } = useReports();
  const lastNotificationResponse = Notifications.useLastNotificationResponse();

  // Register Home Screen icon Quick Actions (Voice, Quick Capture, File Bug, Search)
  useOrbitQuickActions(Boolean(token));

  // Keep native iOS/Android reminder notifications, app badge, and Home Screen widget synced.
  useEffect(() => {
    if (!token || !bootstrap) return;
    syncNativeRemindersAndBadge(bootstrap).catch(() => {});
  }, [token, bootstrap]);

  useEffect(() => {
    if (!token) return;
    syncOrbitTodayWidget(bootstrap, reportsData, user?.email);
  }, [token, bootstrap, reportsData, user?.email]);

  // Hydrate Quick-Voice Home Screen widget with the last confirmed action on boot.
  useEffect(() => {
    if (!token) return;
    loadLastVoiceActionState()
      .then((saved) => {
        syncOrbitVoiceWidget({
          ...INITIAL_VOICE_WIDGET_PROPS,
          lastAction: saved?.summary || INITIAL_VOICE_WIDGET_PROPS.lastAction,
          openUrl: saved?.openUrl || INITIAL_VOICE_WIDGET_PROPS.openUrl,
        });
      })
      .catch(() => {});
  }, [token]);

  // Handle cold-start notification taps (when app was terminated) as well as foreground taps.
  useEffect(() => {
    const taskId = lastNotificationResponse?.notification.request.content.data?.taskId;
    if (token && typeof taskId === "string" && taskId) {
      router.push(`/task/${taskId}`);
    }
  }, [lastNotificationResponse, router, token]);

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const taskId = response.notification.request.content.data?.taskId;
      if (typeof taskId === "string" && taskId) {
        router.push(`/task/${taskId}`);
      }
    });
    return () => sub.remove();
  }, [router]);

  useEffect(() => {
    if (!ready) return;
    const onSignIn = segments[0] === "sign-in";
    if (!token && !onSignIn) {
      router.replace("/sign-in");
    } else if (token && onSignIn) {
      router.replace("/(tabs)");
    }
  }, [ready, token, segments, router]);

  if (!ready) {
    return (
      <View style={[styles.boot, { backgroundColor: theme.bgSurface }]}>
        <StatusBar style={mode === "dark" ? "light" : "dark"} />
        <ActivityIndicator color={theme.textSecondary} />
      </View>
    );
  }

  return (
    <>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.bgSurface },
          animation: "slide_from_right",
          gestureEnabled: true,
          fullScreenGestureEnabled: true,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ animation: "fade" }} />
        <Stack.Screen name="voice" options={{ animation: "none" }} />
        <Stack.Screen name="sign-in" options={{ animation: "fade", gestureEnabled: false }} />
        <Stack.Screen name="report/[id]" options={SHEET_ROUTE} />
        <Stack.Screen name="project/[id]" />
        <Stack.Screen name="task/[id]" options={SHEET_ROUTE} />
        <Stack.Screen name="settings" options={SHEET_ROUTE} />
      </Stack>

      {token && pendingCount > 0 ? (
        <View
          pointerEvents="box-none"
          style={[styles.offlineFloat, { bottom: Math.max(insets.bottom - 12, 14) + 70 }]}
        >
          <OfflineBanner count={pendingCount} onFlushed={refreshPendingCount} />
        </View>
      ) : null}

      {token ? (
        <>
          <VoiceDockSheet />
          <QuickCaptureSheet />
          <NewReportSheet />
          <SearchSheet />
          <DrawerSheet />
          <IncomingShareHandler />
          <BiometricLockOverlay active={Boolean(token)} />
        </>
      ) : null}
    </>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.flex1}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <AuthProvider>
              <WorkspaceProvider>
                <RootNavigator />
              </WorkspaceProvider>
            </AuthProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  boot: { flex: 1, alignItems: "center", justifyContent: "center" },
  offlineFloat: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 92,
    zIndex: 40,
  },
});
