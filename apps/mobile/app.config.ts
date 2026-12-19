import type { ExpoConfig } from "expo/config";

const appName = process.env.EXPO_APP_NAME ?? "Orbit";
const bundleId = process.env.EXPO_IOS_BUNDLE_IDENTIFIER ?? "com.liwip.orbit";
const androidPackage = process.env.EXPO_ANDROID_PACKAGE ?? "com.liwip.orbit";
const apiUrl = process.env.EXPO_PUBLIC_ORBIT_API_URL ?? "https://orbit.liwip.com";

const config: ExpoConfig = {
  name: appName,
  slug: "orbit",
  version: "0.1.0",
  scheme: "orbit",
  orientation: "portrait",
  userInterfaceStyle: "dark",
  backgroundColor: "#161616",
  icon: "./assets/icon.png",
  splash: {
    image: "./assets/splash-icon.png",
    resizeMode: "contain",
    backgroundColor: "#161616",
  },
  ios: {
    supportsTablet: true,
    bundleIdentifier: bundleId,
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
    "expo-router",
    "expo-secure-store",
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
    "expo-notifications",
    [
      "expo-local-authentication",
      {
        faceIDPermission:
          "Allow Orbit to use Face ID to unlock your workspace.",
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    apiUrl,
  },
};

export default config;
