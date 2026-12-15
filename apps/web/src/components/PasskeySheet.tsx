import { useState } from "react";
import { BottomSheet, Button } from "./ui";
import { PasskeyMark, type PasskeyPhase } from "./PasskeyMark";
import { isPasskeyCancel, passkeyApi } from "../lib/passkeys";
import { haptic } from "../lib/haptics";

/** How long the check mark shows before the sheet slides away. */
const DONE_HOLD_MS = 1100;

/**
 * The vaul sheet that offers (or adds) a passkey: a bottom sheet on phones,
 * the same sheet floating centred on wider screens.
 */
export function PasskeySheet({
  onClose,
  onAdded,
  onNotNow,
  title = "Sign in faster next time",
}: {
  onClose: () => void;
  onAdded?: () => void;
  /** Shown as "Not now" when given (the first-time offer); else "Cancel". */
  onNotNow?: () => void;
  title?: string;
}) {
  const [phase, setPhase] = useState<PasskeyPhase>("idle");
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    setError(null);
    setPhase("waiting");
    try {
      await passkeyApi.add();
      setPhase("done");
      haptic("success");
      onAdded?.();
      window.setTimeout(onClose, DONE_HOLD_MS);
    } catch (err) {
      setPhase("idle");
      if (!isPasskeyCancel(err)) setError(err instanceof Error ? err.message : "Couldn't add the passkey.");
    }
  };

  const done = phase === "done";
  return (
    <BottomSheet label={title} onClose={onClose} className="md:mx-auto md:max-w-[440px] md:pb-6">
      <div className="px-6 pt-3 pb-4 text-center space-y-5">
        <PasskeyMark phase={phase} />
        <div className="space-y-1.5">
          <h2 className="orbit-view-title text-[20px]">{done ? "Passkey added" : title}</h2>
          <p className="text-[13.5px] text-[var(--text-secondary)] max-w-[320px] mx-auto">
            {done
              ? "Next time, sign in with Face ID, Touch ID or your device PIN."
              : "Use Face ID, Touch ID or your device PIN instead of Google. The passkey stays on your device and syncs with your password manager."}
          </p>
        </div>
        {error && <p className="text-[12.5px] text-[var(--p1-urgent)]">{error}</p>}
        <div className="space-y-1.5" style={{ visibility: done ? "hidden" : "visible" }}>
          <Button
            variant="primary"
            size="md"
            className="w-full justify-center max-md:h-11 max-md:rounded-full"
            onClick={add}
            disabled={phase === "waiting"}
          >
            {phase === "waiting" ? "Waiting for your device…" : "Add passkey"}
          </Button>
          <Button
            variant="ghost"
            size="md"
            className="w-full justify-center max-md:h-11 max-md:rounded-full"
            onClick={() => {
              onNotNow?.();
              onClose();
            }}
          >
            {onNotNow ? "Not now" : "Cancel"}
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}
