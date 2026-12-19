import type { WithSpringConfig } from "react-native-reanimated";

/** Snappy, no-overshoot spring for panels and drawers (~250ms to settle). */
export const PANEL_SPRING: WithSpringConfig = {
  stiffness: 520,
  damping: 46,
  mass: 0.9,
};

/** Slightly softer spring for sheets and overlays (~300ms, no bounce). */
export const SHEET_SPRING: WithSpringConfig = {
  stiffness: 420,
  damping: 42,
  mass: 0.9,
};

/** Quick spring for small indicators, such as the gliding active tab pill. */
export const INDICATOR_SPRING: WithSpringConfig = {
  stiffness: 560,
  damping: 40,
  mass: 0.7,
};

/** Crisp spring for swipeable rows snapping back or completing a detent. */
export const SWIPE_SPRING: WithSpringConfig = {
  stiffness: 460,
  damping: 36,
  mass: 0.8,
};

/** Tactile micro-bounce for pressable cards and orb aura. */
export const PRESS_SPRING: WithSpringConfig = {
  stiffness: 600,
  damping: 34,
  mass: 0.6,
};
