import type { Transition } from "motion/react";

/** Snappy, no-overshoot spring for panels (~250ms to settle). */
export const PANEL_SPRING: Transition = { type: "spring", stiffness: 520, damping: 46, mass: 0.9 };

/** Quick fade that rides along with panel springs. */
export const PANEL_FADE: Transition = { duration: 0.16, ease: [0.22, 1, 0.36, 1] };

export const PANEL_TRANSITION: Transition = { ...PANEL_SPRING, opacity: PANEL_FADE };
