import { useCallback, useLayoutEffect, useRef } from "react";
import { isCardDragging } from "../lib/cardDrag";
import { haptic } from "../lib/haptics";

/** How far from the left edge a swipe may start, in px. */
const EDGE_ZONE = 36;
/** A drag this far right, clearly more sideways than down, opens. */
const OPEN_DISTANCE = 44;
const DOMINANCE = 1.5;
/** A shorter flick opens too when it is fast enough (px per ms). */
const FLICK_DISTANCE = 28;
const FLICK_VELOCITY = 0.35;
/** Movement before a swipe that turns out mostly vertical is given up. */
const SLOP = 10;

/**
 * Opens the phone menu with a swipe right from the left edge of the screen,
 * as iOS apps open their sidebars. Pass the returned ref to the app's root.
 *
 * - Arms only for one finger that lands within 36px of the left edge, while
 *   `enabled` is true (phone layout, menu closed, no sheet or dialog open) and
 *   no dialog is in the page.
 * - Leaves horizontal scrollers alone while they can still scroll left.
 * - Stands down while a board card is dragged: a hold that lifts a card near
 *   the edge, then moves right, is a drag, not a swipe.
 * - Opens once the drag runs clearly right (44px, 1.5 times more sideways
 *   than vertical), or on a quick right flick of 28px.
 * - Every listener is passive, so it never delays native scrolling.
 */
export function useEdgeSwipeOpen<T extends HTMLElement>(enabled: boolean, onOpen: () => void) {
  // Read through refs so the listeners stay attached across renders.
  const enabledRef = useRef(enabled);
  const onOpenRef = useRef(onOpen);
  useLayoutEffect(() => {
    enabledRef.current = enabled;
    onOpenRef.current = onOpen;
  });

  return useCallback((el: T | null) => {
    if (!el) return;

    let armed = false;
    let startX = 0;
    let startY = 0;
    let startTime = 0;

    const open = () => {
      armed = false;
      haptic("light");
      onOpenRef.current();
    };

    const onTouchStart = (e: TouchEvent) => {
      armed = false;
      if (!enabledRef.current || e.touches.length !== 1 || isCardDragging()) return;
      const touch = e.touches[0]!;
      if (touch.clientX > EDGE_ZONE) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (canScrollLeft(e.target, el)) return;
      armed = true;
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = e.timeStamp;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!armed) return;
      if (e.touches.length !== 1 || isCardDragging()) {
        armed = false;
        return;
      }
      const touch = e.touches[0]!;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      // A scroll, or a drag back to the left: not ours.
      if (dx < -SLOP || (Math.abs(dy) > SLOP && Math.abs(dy) > Math.abs(dx))) {
        armed = false;
        return;
      }
      if (dx >= OPEN_DISTANCE && Math.abs(dx) > Math.abs(dy) * DOMINANCE) open();
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!armed) return;
      armed = false;
      const touch = e.changedTouches[0];
      if (!touch || isCardDragging()) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      const velocity = dx / Math.max(1, e.timeStamp - startTime);
      if (dx >= FLICK_DISTANCE && velocity > FLICK_VELOCITY && Math.abs(dx) > Math.abs(dy)) open();
    };

    const onTouchCancel = () => {
      armed = false;
    };

    const passive = { passive: true } as const;
    el.addEventListener("touchstart", onTouchStart, passive);
    el.addEventListener("touchmove", onTouchMove, passive);
    el.addEventListener("touchend", onTouchEnd, passive);
    el.addEventListener("touchcancel", onTouchCancel, passive);
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
    };
  }, []);
}

/** Whether an element between `target` and `root` is scrolled sideways and could scroll back left. */
function canScrollLeft(target: EventTarget | null, root: HTMLElement): boolean {
  let node = target instanceof Element ? target : null;
  while (node && node !== root.parentElement) {
    if (node instanceof HTMLElement && node.scrollLeft > 0 && node.scrollWidth > node.clientWidth) {
      const { overflowX } = getComputedStyle(node);
      if (overflowX === "auto" || overflowX === "scroll") return true;
    }
    node = node.parentElement;
  }
  return false;
}
