/**
 * Haptic feedback, kept light: a tick for small things (a tap, a pick, a
 * page change), a firmer one for moments that matter (completing a task,
 * starting to talk, deleting).
 *
 * Two mechanisms, because the platforms differ:
 *
 * - Android and other browsers with the Vibration API: `haptic()` plays a
 *   short pulse, from anywhere (taps, slides, the voice wave, replies).
 *
 * - iPhone Safari has no Vibration API. The only haptic it plays is the tick
 *   of a native `<input type="checkbox" switch>` (iOS 18+), and only when a
 *   finger really taps it: flipping one from code is silent. So on iOS every
 *   element marked `data-haptic` gets an invisible switch laid over it (see
 *   installIOSHaptics); the user's own tap lands on that switch, which ticks,
 *   and the click still reaches the element underneath. `haptic()` does
 *   nothing on iOS, and gestures that are not a tap (slides, long presses,
 *   the voice wave) cannot tick there.
 *
 * An element whose hit area is bigger than its box (the task checkbox) sets
 * `--haptic-inset` to a negative value so the switch covers the same area.
 */

export type Haptic = "light" | "medium" | "success" | "warning";

const PATTERNS: Record<Haptic, number | number[]> = {
  light: 8,
  medium: 16,
  success: [10, 60, 14],
  warning: [16, 70, 16],
};

const TRIGGER_ATTR = "data-haptic-trigger";

function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  const n = navigator;
  return /iPhone|iPad|iPod/.test(n.userAgent) || (n.platform === "MacIntel" && n.maxTouchPoints > 1);
}

function isTouchDevice(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
}

/** Plays a vibration where the browser supports it (not iPhone: see above). */
export function haptic(kind: Haptic = "light") {
  try {
    if (!isTouchDevice() || isIOS() || typeof navigator.vibrate !== "function") return;
    navigator.vibrate(PATTERNS[kind]);
  } catch {
    // Haptics are a nicety; never let them break an action.
  }
}

/** Lays an invisible native switch over `el`, so a tap on it ticks on iOS. */
function arm(el: HTMLElement) {
  if (el.querySelector(`:scope > [${TRIGGER_ATTR}]`)) return;
  const label = document.createElement("label");
  label.setAttribute(TRIGGER_ATTR, "");
  label.setAttribute("aria-hidden", "true");
  label.style.cssText =
    "position:absolute;inset:var(--haptic-inset,0);z-index:1;border-radius:inherit;touch-action:manipulation;-webkit-tap-highlight-color:transparent";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("switch", "");
  input.tabIndex = -1;
  input.style.cssText = "position:absolute;width:1px;height:1px;margin:0;visibility:hidden";
  // The label forwards its click to the switch; that copy must not reach the element.
  input.addEventListener("click", (e) => e.stopPropagation());
  label.append(input);
  if (getComputedStyle(el).position === "static") el.style.position = "relative";
  el.append(label);
}

/** On iPhone, arms every `[data-haptic]` element now and as the app renders more. */
export function installIOSHaptics() {
  if (typeof window === "undefined" || !isIOS()) return;
  let queued = false;
  const scan = () => {
    queued = false;
    document.querySelectorAll<HTMLElement>("[data-haptic]").forEach(arm);
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(scan);
  };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();
}
