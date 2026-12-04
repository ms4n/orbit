import { useEffect, useState } from "react";
import { QuickCaptureModal } from "../../components/QuickCaptureModal";
import { useOrbitData } from "../../hooks/useOrbitData";
import { useTheme } from "../../hooks/useTheme";
import { UnauthorizedError } from "../../lib/api";
import { desktopInvoke } from "../../lib/desktop";

/**
 * The desktop app's floating quick-add window (⌥⇧Space from any app): only
 * the quick-capture card, on a transparent window, so a task can be added
 * without opening Orbit. Enter saves and hides it, ⌘Enter saves and stays
 * for the next one, Escape (or clicking away) hides it.
 *
 * The window is kept alive while hidden, so each time it comes back the card
 * starts empty with the cursor in it.
 */
export function QuickAddPage() {
  useTheme();
  const { bootstrapQuery, createTask } = useOrbitData();
  // Closed after a save or Escape, so the next ⌥⇧Space starts with an empty
  // card. Clicking away only hides the window: the draft is still there.
  const [open, setOpen] = useState(true);

  useEffect(() => {
    const onShow = () => setOpen(true);
    window.addEventListener("focus", onShow);
    void desktopInvoke("quick_add_ready");
    return () => window.removeEventListener("focus", onShow);
  }, []);

  const hide = () => {
    setOpen(false);
    void desktopInvoke("hide_quick_add");
  };

  // The window is wider than the card (narrow windows get the phone layout),
  // and the padding leaves room for the card's shadow.
  return (
    <div className="px-6 pt-4 pb-8 flex justify-center">
      <div className="w-full max-w-[680px]">
        {bootstrapQuery.error instanceof UnauthorizedError ? (
          <div className="surface-z4 rounded-[14px] px-4 py-3.5 text-[13.5px] text-[var(--text-secondary)]">
            Sign in to Orbit first: press <span className="font-medium text-[var(--text-primary)]">⌥O</span> to
            open it.
          </div>
        ) : (
          <QuickCaptureModal
            bare
            open={open}
            projects={bootstrapQuery.data?.projects ?? []}
            labels={bootstrapQuery.data?.labels ?? []}
            onClose={hide}
            onCreate={(input) => createTask.mutate(input)}
          />
        )}
      </div>
    </div>
  );
}
