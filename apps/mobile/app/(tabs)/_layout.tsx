import React from "react";
import { Tabs } from "expo-router";
import { OrbitDock } from "../../src/components/OrbitDock";

export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <OrbitDock {...props} />}
      screenOptions={{
        headerShown: false,
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Board" }} />
      <Tabs.Screen name="my-work" options={{ title: "My Work" }} />
      <Tabs.Screen name="projects" options={{ title: "Projects" }} />
    </Tabs>
  );
}
