import { useSyncExternalStore } from "react";
import { registerSW } from "virtual:pwa-register";

/**
 * Keeps the installed app current.
 *
 * The service worker (vite-plugin-pwa, autoUpdate) swaps in a new version and
 * reloads the page once it finds one, but browsers only look on a full page
 * load. An installed iPhone app reopened from the app switcher is resumed,
 * not loaded, so it could stay on an old version for days. So it also looks
 * whenever the app comes back to the foreground, every 30 minutes, and when
 * the user taps "Check for updates".
 */

export type UpdateStatus = "idle" | "checking" | "current" | "updating" | "offline";

/** When this version was built, shown next to "Check for updates". */
export const BUILD_TIME = new Date(__ORBIT_BUILD_TIME__);

const RECHECK_MS = 30 * 60 * 1000;
/** If the new version has not taken over by then, reload anyway. */
const FORCE_RELOAD_MS = 8000;

let registration: ServiceWorkerRegistration | undefined;
let status: UpdateStatus = "idle";
const listeners = new Set<() => void>();

function setStatus(next: UpdateStatus) {
  status = next;
  listeners.forEach((l) => l());
}

export function startAppUpdates() {
  if (!("serviceWorker" in navigator)) return;
  registerSW({
    immediate: true,
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      registration = reg;
      const look = () => void reg.update().catch(() => {});
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") look();
      });
      window.setInterval(look, RECHECK_MS);
    },
  });
}

/** Looks for a new version now; if there is one, installs it and reloads. */
export async function checkForUpdate() {
  if (status === "checking" || status === "updating") return;
  // No service worker (dev, or it failed to register): a reload is the update.
  if (!registration) return window.location.reload();
  if (!navigator.onLine) return setStatus("offline");
  setStatus("checking");
  try {
    await registration.update();
  } catch {
    return setStatus("offline");
  }
  const incoming = registration.installing ?? registration.waiting;
  if (!incoming) return setStatus("current");
  setStatus("updating");
  // autoUpdate activates it and reloads; nudge a waiting one, and reload if it stalls.
  registration.waiting?.postMessage({ type: "SKIP_WAITING" });
  window.setTimeout(() => window.location.reload(), FORCE_RELOAD_MS);
}

export function useAppUpdate() {
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status
  );
  return { status: current, check: checkForUpdate };
}

/** The row's trailing text: the build date at rest, then the check's progress. */
export function updateStatusText(s: UpdateStatus): string {
  switch (s) {
    case "checking":
      return "Checking…";
    case "current":
      return "Up to date";
    case "updating":
      return "Updating…";
    case "offline":
      return "Offline";
    default:
      // Short ("Dec 4, 16:51") so the row's label is never cut off.
      return `${BUILD_TIME.toLocaleDateString([], { month: "short", day: "numeric" })}, ${BUILD_TIME.getHours()}:${String(BUILD_TIME.getMinutes()).padStart(2, "0")}`;
  }
}
