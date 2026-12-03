import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A height the user sets by dragging a corner grip, remembered in localStorage.
 * Returns the height plus pointer handlers for the grip.
 */
export function useStoredHeight(storageKey: string, fallback: number, min: number, max: number) {
  const clamp = useCallback((h: number) => Math.round(Math.min(max, Math.max(min, h))), [min, max]);
  const [height, setHeight] = useState(() => {
    try {
      const raw = Number(localStorage.getItem(storageKey));
      return raw > 0 ? clamp(raw) : fallback;
    } catch {
      return fallback;
    }
  });
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ y: number; h: number } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(height));
    } catch {
      /* storage unavailable: keep the in-memory height */
    }
  }, [storageKey, height]);

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { y: e.clientY, h: height };
    setDragging(true);
    document.body.style.cursor = "ns-resize";
    document.body.style.userSelect = "none";
  };
  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!start.current) return;
    setHeight(clamp(start.current.h + e.clientY - start.current.y));
  };
  const end = (e: React.PointerEvent<HTMLElement>) => {
    if (!start.current) return;
    start.current = null;
    setDragging(false);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  return {
    height,
    dragging,
    reset: () => setHeight(fallback),
    gripProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: end,
      onPointerCancel: end,
      onDoubleClick: () => setHeight(fallback),
    },
  };
}
