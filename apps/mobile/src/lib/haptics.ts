import * as Haptics from "expo-haptics";

/**
 * Native Taptic Engine feedback (unavailable in iOS Safari / PWAs).
 * Every call swallows platform errors so simulators never crash.
 */
export const haptics = {
  /** Fine tick when sliding across dock tabs or scrolling past filter detents. */
  select: () => Haptics.selectionAsync().catch(() => {}),
  /** Subtle light tap for buttons, checkboxes, and opening sheets. */
  light: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}),
  /** Firm detent when crossing a swipe action threshold or opening the Voice Orb. */
  medium: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}),
  /** Strong tactile thump when hold-to-talk recording starts. */
  heavy: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {}),
  /** Task completed, report filed, or AI command succeeded. */
  success: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}),
  /** Destructive threshold or warning. */
  warning: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {}),
  /** Failure or cancelled recording. */
  error: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {}),
};
