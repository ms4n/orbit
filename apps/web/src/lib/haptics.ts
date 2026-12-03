/**
 * Haptic feedback, kept light: a tick for small things (a tap, a pick, a
 * page change), a firmer one for moments that matter (completing a task,
 * starting to talk, deleting).
 *
 * Android and other browsers with the Vibration API get short pulses.
 * iPhone Safari has no Vibration API, but toggling a native `switch`
 * checkbox plays the system's selection tick (iOS 18+), so a hidden one is
 * flipped instead. iOS only has that one strength, and it may only play
 * when it follows a touch.
 *
 * Off when the user asks for reduced motion, and on desktop (no fine
 * pointer), where there is nothing to feel.
 */

export type Haptic = "light" | "medium" | "success" | "warning";

const PATTERNS: Record<Haptic, number | number[]> = {
  light: 8,
  medium: 16,
  success: [10, 60, 14],
  warning: [16, 70, 16],
};

/** iOS gets one tick per call; these play a second, slightly later tick. */
const IOS_DOUBLE: Partial<Record<Haptic, number>> = { success: 90, warning: 90 };

let iosSwitch: HTMLLabelElement | null = null;

function isTouchDevice(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
}

function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

function isIOS(): boolean {
  const n = navigator;
  return /iPhone|iPad|iPod/.test(n.userAgent) || (n.platform === "MacIntel" && n.maxTouchPoints > 1);
}

/** A hidden switch whose toggle iOS answers with a haptic tick. */
function iosTick() {
  if (!iosSwitch) {
    const label = document.createElement("label");
    label.setAttribute("aria-hidden", "true");
    label.style.cssText = "position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;left:-9999px";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("switch", "");
    input.tabIndex = -1;
    label.appendChild(input);
    document.body.appendChild(label);
    iosSwitch = label;
  }
  iosSwitch.click();
}

/** Plays a haptic. Safe to call anywhere: it does nothing where unsupported. */
export function haptic(kind: Haptic = "light") {
  try {
    if (!isTouchDevice() || reducedMotion()) return;
    if (typeof navigator.vibrate === "function" && !isIOS()) {
      navigator.vibrate(PATTERNS[kind]);
      return;
    }
    if (isIOS()) {
      iosTick();
      const again = IOS_DOUBLE[kind];
      if (again) window.setTimeout(iosTick, again);
    }
  } catch {
    // Haptics are a nicety; never let them break an action.
  }
}
