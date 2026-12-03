import { RotateCcw, WifiOff, AlertTriangle } from "./ui/Icon";
import type { ConflictError } from "../lib/api";
import type { UndoAction } from "../hooks/useOrbitData";
import { Button, Kbd } from "./ui";

export function UndoToast({
  action,
  onUndo,
  onDismiss,
}: {
  action: UndoAction | null;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  if (!action) return null;
  return (
    <div className="fixed bottom-[calc(var(--tabbar-bottom)+72px)] md:bottom-5 max-md:inset-x-0 max-md:px-3.5 max-md:flex max-md:justify-center md:right-5 z-40 pointer-events-none">
      <div className="pointer-events-auto surface-z3 animate-spotlight-in rounded-[10px] max-md:rounded-full max-md:min-w-0 max-md:max-w-full px-3.5 py-2 flex items-center gap-3 text-[13px]">
        <span className="min-w-0 text-[var(--text-primary)] max-w-[240px] truncate">{action.label}</span>
        <Button size="sm" variant="subtle" data-haptic onClick={onUndo}>
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
          Undo
          {/* Wrapped: .kbd-cap sets its own display, which beats max-md:hidden. */}
          <span className="max-md:hidden">
            <Kbd className="ml-1">⌘Z</Kbd>
          </span>
        </Button>
        <button
          type="button"
          onClick={onDismiss}
          className="text-[11px] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          ✕
        </button>
      </div>
    </div>
  );
}

export function StatusBanners({
  isOffline,
  queuedCount,
  conflict,
  onReloadLatest,
  onForceOverwrite,
}: {
  isOffline: boolean;
  queuedCount: number;
  conflict: ConflictError | null;
  onReloadLatest: () => void;
  onForceOverwrite: () => void;
}) {
  if (!isOffline && queuedCount === 0 && !conflict) return null;

  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex flex-col gap-2 items-center">
      {(isOffline || queuedCount > 0) && (
        <div className="surface-z3 rounded-full px-3.5 py-1.5 flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <WifiOff className="w-3.5 h-3.5 text-[var(--p2-high)]" strokeWidth={1.5} />
          <span>
            {isOffline ? "Offline: changes are queued on this device" : "Syncing queued changes..."}
            {queuedCount > 0 ? ` (${queuedCount})` : ""}
          </span>
        </div>
      )}

      {conflict && (
        <div className="surface-z3 rounded-[10px] px-3.5 py-2 flex items-center gap-3 text-[12.5px]">
          <AlertTriangle className="w-4 h-4 text-[var(--p1-urgent)] shrink-0" strokeWidth={1.5} />
          <span className="text-[var(--text-primary)]">
            Sync conflict: this task changed on another device.
          </span>
          <Button size="sm" variant="subtle" onClick={onReloadLatest}>
            Reload Latest
          </Button>
          <Button size="sm" variant="primary" onClick={onForceOverwrite}>
            Force Save
          </Button>
        </div>
      )}
    </div>
  );
}
