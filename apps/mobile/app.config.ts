import type { ExpoConfig } from "expo/config";

const appName = process.env.EXPO_APP_NAME ?? "Orbit";
const bundleId = process.env.EXPO_IOS_BUNDLE_IDENTIFIER ?? "com.liwip.orbit";
const androidPackage = process.env.EXPO_ANDROID_PACKAGE ?? "com.liwip.orbit";
const appGroupId = `group.${bundleId}`;
const apiUrl = process.env.EXPO_PUBLIC_ORBIT_API_URL ?? "https://orbit.liwip.com";

const config: ExpoConfig = {
  name: appName,
  slug: "orbit",
  version: "0.2.0",
  scheme: "orbit",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  backgroundColor: "#161616",
  icon: "./assets/icon.png",
  updates: {
    // SDK 56+ Hermes bytecode diffing (~75% smaller OTA patches)
    enableBsdiffPatchSupport: true,
  },
  ios: {
    supportsTablet: true,
    bundleIdentifier: bundleId,
    appleTeamId: process.env.EXPO_APPLE_TEAM_ID ?? "28769G39KF",
    entitlements: {
      "com.apple.security.application-groups": [appGroupId],
    },
    config: {
      usesNonExemptEncryption: false,
    },
    infoPlist: {
      NSMicrophoneUsageDescription:
        "Orbit uses your microphone for voice commands and dictating bug reports or feature requests.",
      NSPhotoLibraryUsageDescription:
        "Orbit accesses your photos so you can attach screenshots to tasks, reports, and the AI assistant.",
      NSCameraUsageDescription:
        "Orbit uses the camera so you can capture photos for reports and task notes.",
      NSFaceIDUsageDescription:
        "Orbit uses Face ID to protect your tasks and internal team reports when app lock is enabled.",
    },
  },
  android: {
    package: androidPackage,
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#161616",
    },
    permissions: [
      "android.permission.RECORD_AUDIO",
      "android.permission.READ_MEDIA_IMAGES",
    ],
  },
  plugins: [
    // Must stay first: its Xcode changes run after every other plugin's.
    "./plugins/withXcodeTargetFixes",
    "expo-router",
    "expo-asset",
    "expo-font",
    "expo-image",
    "expo-web-browser",
    "expo-secure-store",
    "expo-notifications",
    "expo-quick-actions",
    [
      "expo-build-properties",
      {
        ios: {
          useHermesV1: true,
        },
        android: {
          useHermesV1: true,
        },
      },
    ],
    [
      "expo-audio",
      {
        microphonePermission:
          "Orbit uses your microphone for voice commands and dictating reports.",
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission:
          "Orbit accesses your photos to attach screenshots to reports and tasks.",
      },
    ],
    [
      "expo-splash-screen",
      {
        backgroundColor: "#161616",
        image: "./assets/splash-icon.png",
        imageWidth: 112,
      },
    ],
    [
      "expo-local-authentication",
      {
        faceIDPermission: "Allow Orbit to use Face ID to unlock your workspace.",
      },
    ],
    [
      "expo-sharing",
      {
        ios: {
          enabled: true,
          appGroupId,
          activationRule: {
            supportsText: true,
            supportsWebUrlWithMaxCount: 2,
            supportsImageWithMaxCount: 4,
          },
        },
        android: {
          enabled: true,
          singleShareMimeTypes: ["text/plain", "image/*"],
          multipleShareMimeTypes: ["image/*"],
        },
      },
    ],
    [
      "expo-widgets",
      {
        groupIdentifier: appGroupId,
        enableAndroid: true,
        frequentUpdates: true,
        widgets: [
          {
            name: "OrbitVoiceWidget",
            displayName: "Orbit Quick Voice",
            description: "Tap the Orbit orb to add tasks, bugs, or updates by voice with instant confirmation and undo.",
            ios: {
              supportedFamilies: ["systemSmall", "systemMedium", "accessoryCircular"],
              initialLayout: "./src/widgets/OrbitVoiceWidget.tsx",
            },
            android: {
              minWidth: 160,
              minHeight: 110,
              targetCellWidth: 4,
              targetCellHeight: 2,
              resizeMode: "both",
              initialLayout: "./src/widgets/OrbitVoiceWidget.android.tsx",
            },
          },
          {
            name: "OrbitTodayWidget",
            displayName: "Orbit Today",
            description: "Today's open tasks and assigned team reports at a glance.",
            ios: {
              supportedFamilies: ["systemSmall", "systemMedium", "accessoryRectangular"],
              initialLayout: "./src/widgets/OrbitTodayWidget.tsx",
            },
            android: {
              minWidth: 180,
              minHeight: 110,
              targetCellWidth: 4,
              targetCellHeight: 2,
              resizeMode: "both",
              initialLayout: "./src/widgets/OrbitTodayWidget.android.tsx",
            },
          },
        ],
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    apiUrl,
  },
};

export default config;
