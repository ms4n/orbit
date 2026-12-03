import { useCallback, useEffect, useRef, useState } from "react";

const STORAGE_KEY = "orbit_inspector_width";
export const INSPECTOR_DEFAULT_WIDTH = 356;
const MIN_WIDTH = 320;
const MAX_WIDTH = 720;
/** Width the task list always keeps when the inspector is dragged wide. */
const MIN_LIST_WIDTH = 360;
/** Outer padding and gaps of the app shell. */
const SHELL_CHROME = 24;

function readStored(): number {
  try {
    const raw = Number(localStorage.getItem(STORAGE_KEY));
    return raw > 0 ? Math.max(MIN_WIDTH, Math.min(raw, MAX_WIDTH)) : INSPECTOR_DEFAULT_WIDTH;
  } catch {
    return INSPECTOR_DEFAULT_WIDTH;
  }
}

/**
 * Width of the desktop inspector, adjustable by dragging its left edge.
 * The preferred width persists in localStorage; the width used is capped so
 * the task list keeps room, given `reservedWidth` (the open sidebar).
 * `resizing` is true during a drag so callers can skip the open/close spring.
 */
export function useInspectorWidth(reservedWidth = 0) {
  const [preferred, setPreferred] = useState(readStored);
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const [resizing, setResizing] = useState(false);
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);

  const maxWidth = Math.max(
    MIN_WIDTH,
    Math.min(MAX_WIDTH, viewport - reservedWidth - MIN_LIST_WIDTH - SHELL_CHROME)
  );
  const clampWidth = useCallback(
    (w: number) => Math.round(Math.max(MIN_WIDTH, Math.min(w, maxWidth))),
    [maxWidth]
  );
  const width = clampWidth(preferred);
  const setWidth = useCallback(
    (next: number | ((w: number) => number)) =>
      setPreferred((p) => clampWidth(typeof next === "function" ? next(clampWidth(p)) : next)),
    [clampWidth]
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, String(preferred));
    } catch {
      /* storage unavailable: keep the in-memory width */
    }
  }, [preferred]);

  useEffect(() => {
    const onResize = () => setViewport(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { startX: e.clientX, startWidth: width };
      setResizing(true);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    },
    [width]
  );

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    // The inspector sits on the right, so dragging left makes it wider.
    setWidth(drag.current.startWidth + (drag.current.startX - e.clientX));
  }, [setWidth]);

  const endDrag = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    drag.current = null;
    setResizing(false);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }, []);

  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === "ArrowLeft") setWidth((w) => w + step);
    else if (e.key === "ArrowRight") setWidth((w) => w - step);
    else if (e.key === "Home" || e.key === "Enter") setWidth(INSPECTOR_DEFAULT_WIDTH);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }, [setWidth]);

  const reset = useCallback(() => setPreferred(INSPECTOR_DEFAULT_WIDTH), []);

  return {
    width,
    resizing,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onKeyDown,
      onDoubleClick: reset,
    },
    minWidth: MIN_WIDTH,
    maxWidth,
  };
}
