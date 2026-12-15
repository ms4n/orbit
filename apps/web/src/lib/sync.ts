import { focusManager } from "@tanstack/react-query";
import { desktopInvoke } from "./desktop";

/**
 * Keeps every Orbit window showing the same tasks.
 *
 * - Another window or tab of this browser (or the desktop app's quick-add
 *   window) saved something: it announces it, and the others refresh.
 * - Coming back to a window refreshes it. TanStack Query only watches
 *   `visibilitychange`, which a desktop window rarely fires (switching apps
 *   leaves it visible), so window focus counts too.
 */

const CHANNEL = "orbit-sync";
/** The desktop app forwards a quick-add save to the main window as this event. */
export const TASKS_CHANGED_EVENT = "orbit:tasks-changed";

let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (channel || typeof BroadcastChannel === "undefined") return channel;
  channel = new BroadcastChannel(CHANNEL);
  return channel;
}

/** Tells the other windows that tasks changed here. */
export function announceTasksChanged() {
  getChannel()?.postMessage("tasks-changed");
  // The desktop app's windows may not share a BroadcastChannel; it relays this.
  void desktopInvoke("tasks_changed");
}

/** Runs `refresh` whenever another window says tasks changed. Returns a cleanup. */
export function onTasksChangedElsewhere(refresh: () => void): () => void {
  const ch = getChannel();
  const onMessage = () => refresh();
  ch?.addEventListener("message", onMessage);
  window.addEventListener(TASKS_CHANGED_EVENT, refresh);
  return () => {
    ch?.removeEventListener("message", onMessage);
    window.removeEventListener(TASKS_CHANGED_EVENT, refresh);
  };
}

/** Treats window focus as "came back", alongside the page becoming visible. */
export function installFocusRefresh() {
  focusManager.setEventListener((setFocused) => {
    const onChange = () => setFocused(document.visibilityState === "visible" && document.hasFocus());
    const onFocus = () => setFocused(true);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onChange);
    document.addEventListener("visibilitychange", onChange);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onChange);
      document.removeEventListener("visibilitychange", onChange);
    };
  });
}
