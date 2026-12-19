import React, { useEffect } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as Notifications from "expo-notifications";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BiometricLockOverlay } from "../src/components/BiometricLockOverlay";
import { DrawerSheet } from "../src/components/DrawerSheet";
import { NewReportSheet } from "../src/components/NewReportSheet";
import { OfflineBanner } from "../src/components/OfflineBanner";
import { QuickCaptureSheet } from "../src/components/QuickCaptureSheet";
import { SearchSheet } from "../src/components/SearchSheet";
import { VoiceDockSheet } from "../src/components/VoiceDockSheet";
import { useBootstrap, useInstantCacheAndSync } from "../src/hooks/useOrbitData";
import { AuthProvider, useAuth } from "../src/lib/auth";
import { syncNativeRemindersAndBadge } from "../src/lib/notifications";
import { WorkspaceProvider } from "../src/lib/workspaceContext";
import { ThemeProvider, useOrbitTheme } from "../src/theme/ThemeProvider";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 20_000,
    },
  },
});

function RootNavigator() {
  const router = useRouter();
  const segments = useSegments();
  const { theme, mode } = useOrbitTheme();
  const { ready, token } = useAuth();
  const { pendingCount, refreshPendingCount } = useInstantCacheAndSync();
  const { data: bootstrap } = useBootstrap();

  // Keep native iOS/Android reminder notifications & home-screen badge count synced.
  useEffect(() => {
    if (!token || !bootstrap) return;
    syncNativeRemindersAndBadge(bootstrap).catch(() => {});
  }, [token, bootstrap]);

  // Deep-link straight into the task when tapping a native Orbit reminder notification.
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
      <View style={[styles.boot, { backgroundColor: theme.bgCanvas }]}>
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
          contentStyle: { backgroundColor: theme.bgCanvas },
          animation: "slide_from_right",
          gestureEnabled: true,
          fullScreenGestureEnabled: true,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ animation: "fade" }} />
        <Stack.Screen name="sign-in" options={{ animation: "fade", gestureEnabled: false }} />
        <Stack.Screen name="report/[id]" />
        <Stack.Screen name="project/[id]" />
        <Stack.Screen name="task/[id]" />
        <Stack.Screen name="settings" />
      </Stack>

      {token && pendingCount > 0 ? (
        <View pointerEvents="box-none" style={styles.offlineFloat}>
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
