import React, { useEffect } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DrawerSheet } from "../src/components/DrawerSheet";
import { NewReportSheet } from "../src/components/NewReportSheet";
import { QuickCaptureSheet } from "../src/components/QuickCaptureSheet";
import { SearchSheet } from "../src/components/SearchSheet";
import { VoiceDockSheet } from "../src/components/VoiceDockSheet";
import { useSyncOnForeground } from "../src/hooks/useOrbitData";
import { AuthProvider, useAuth } from "../src/lib/auth";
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

  useSyncOnForeground();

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
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="sign-in" options={{ animation: "fade" }} />
        <Stack.Screen name="report/[id]" />
        <Stack.Screen name="project/[id]" />
        <Stack.Screen name="task/[id]" />
        <Stack.Screen name="settings" />
      </Stack>

      {token ? (
        <>
          <VoiceDockSheet />
          <QuickCaptureSheet />
          <NewReportSheet />
          <SearchSheet />
          <DrawerSheet />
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
});
