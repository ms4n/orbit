/**
 * The Orbit desktop app (apps/desktop, Tauri) loads this site in its windows.
 * It sets `__ORBIT_DESKTOP__` before the page runs, and exposes a few native
 * commands through Tauri's IPC. Everywhere else these are no-ops.
 */

type TauriInternals = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

declare global {
  interface Window {
    __ORBIT_DESKTOP__?: boolean;
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

export const isDesktopApp = typeof window !== "undefined" && window.__ORBIT_DESKTOP__ === true;

/** Calls a command of the desktop app; resolves to undefined outside it. */
export function desktopInvoke(cmd: string, args?: Record<string, unknown>): Promise<unknown> {
  const tauri = window.__TAURI_INTERNALS__;
  if (!tauri) return Promise.resolve(undefined);
  return tauri.invoke(cmd, args).catch(() => undefined);
}

/** Opens a link in the default browser: through the desktop app when inside it, else a new tab. */
export function openExternal(url: string) {
  if (isDesktopApp && window.__TAURI_INTERNALS__) {
    void desktopInvoke("open_external", { url });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
