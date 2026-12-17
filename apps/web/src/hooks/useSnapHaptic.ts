import { useCallback } from "react";
import { isCardDragging } from "../lib/cardDrag";
import { haptic } from "../lib/haptics";

/** How long a scroll must be quiet to count as settled where `scrollend` is missing. */
const SETTLE_MS = 100;

/**
 * A light tick each time a horizontal snap scroller (the phone Kanban boards)
 * settles on a different column. Pass the returned ref to the scroller.
 *
 * - Fires once per column change, when the snap has settled: on `scrollend`,
 *   or after a short quiet spell for browsers without it. Both can arrive for
 *   the same scroll; the second finds the same column and stays silent.
 * - Only the user's own swipes tick. Mounting, layout changes (rotation, a
 *   column growing) and scrolls made by code update the column silently.
 * - Does nothing while the scroller has no snapping (desktop grid).
 * - Stays silent while a board card is dragged or landing: the lane's
 *   auto-scroll and its glide onto the dropped column are not swipes.
 * - Pass the same ref to several scrollers if needed: each gets its own
 *   listeners and state, and its own cleanup (React 19 ref cleanup).
 *
 * `haptic()` vibrates on Android and other Vibration API browsers. iPhone
 * Safari has no API that can tick from a scroll, so there it stays silent.
 */
export function useSnapHaptic<T extends HTMLElement>() {
  return useCallback((el: T | null) => {
    if (!el) return;

    let current = snappedIndex(el);
    let touching = false;
    let byUser = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const settle = () => {
      clearTimeout(timer);
      timer = undefined;
      if (touching) return;
      if (isCardDragging()) byUser = false;
      const next = snappedIndex(el);
      if (next !== current && byUser && next !== -1) haptic("light");
      current = next;
      byUser = false;
    };

    const onScroll = () => {
      // A drag's auto-scroll (or the drop's settle), not a swipe.
      if (isCardDragging()) byUser = false;
      clearTimeout(timer);
      timer = setTimeout(settle, SETTLE_MS);
    };
    const onTouchStart = () => {
      // At rest, re-read the column first: a resize since may have moved it.
      if (timer === undefined) current = snappedIndex(el);
      touching = true;
      byUser = true;
    };
    const onTouchEnd = () => {
      touching = false;
      onScroll();
    };
    const onUserIntent = () => {
      byUser = true;
    };

    const passive = { passive: true } as const;
    el.addEventListener("scroll", onScroll, passive);
    el.addEventListener("scrollend", settle, passive);
    el.addEventListener("touchstart", onTouchStart, passive);
    el.addEventListener("touchend", onTouchEnd, passive);
    el.addEventListener("touchcancel", onTouchEnd, passive);
    el.addEventListener("wheel", onUserIntent, passive);
    el.addEventListener("keydown", onUserIntent);

    return () => {
      clearTimeout(timer);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("scrollend", settle);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
      el.removeEventListener("wheel", onUserIntent);
      el.removeEventListener("keydown", onUserIntent);
    };
  }, []);
}

/**
 * The index of the snap child whose snap position (its left edge less the
 * scroller's scroll-padding) is closest to the scroll offset, or -1 when the
 * scroller does not snap.
 */
function snappedIndex(el: HTMLElement): number {
  const style = getComputedStyle(el);
  if (style.scrollSnapType === "none" || el.scrollWidth <= el.clientWidth) return -1;
  const padding = parseFloat(style.scrollPaddingLeft) || 0;
  const origin = el.getBoundingClientRect().left + el.clientLeft - el.scrollLeft;
  let best = -1;
  let bestDistance = Infinity;
  Array.from(el.children).forEach((child, i) => {
    const snapPos = child.getBoundingClientRect().left - origin - padding;
    const distance = Math.abs(snapPos - el.scrollLeft);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  });
  return best;
}
