import { memo, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAccounts } from "../hooks/useAccounts";
import { Avatar } from "./ProfileMenu";
import { Button } from "./ui";
import { MenuGlyph } from "./ui/ViewIcons";

/** A second tap within this long after the first switches accounts. */
const DOUBLE_TAP_MS = 280;
/** Asks the mobile drawer to close (see MobileDrawer). */
export const CLOSE_MOBILE_MENU_EVENT = "orbit:close-mobile-menu";

/**
 * The top-left button of a phone list header: the active account's photo,
 * like X. A tap opens the menu at once; with several accounts signed in, a
 * second tap within ~280ms closes it again and switches to the next account.
 *
 * The drawer slides over this button as soon as it opens, so the second tap
 * is caught by a transparent target laid over the button's spot, above the
 * drawer, for the double-tap window only.
 */
export const AccountMenuButton = memo(function AccountMenuButton({ onOpenMenu }: { onOpenMenu?: () => void }) {
  const { user, accounts, switchNext } = useAccounts();
  const ref = useRef<HTMLButtonElement>(null);
  const [catcher, setCatcher] = useState<DOMRect | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const onTap = () => {
    onOpenMenu?.();
    if (accounts.length < 2 || !ref.current) return;
    setCatcher(ref.current.getBoundingClientRect());
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCatcher(null), DOUBLE_TAP_MS);
  };

  const onSecondTap = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    window.clearTimeout(timer.current);
    setCatcher(null);
    window.dispatchEvent(new Event(CLOSE_MOBILE_MENU_EVENT));
    switchNext();
  };

  return (
    <>
      <Button
        ref={ref}
        data-haptic
        variant="ghost"
        size="touch"
        onClick={onTap}
        className="md:hidden -ml-1 shrink-0"
        aria-label={
          user
            ? `Open menu. Signed in as ${user.email}${accounts.length > 1 ? ". Double-tap to switch account" : ""}`
            : "Open menu"
        }
      >
        {user ? (
          <Avatar user={user} size={36} />
        ) : (
          <MenuGlyph className="w-[22px] h-[22px]" strokeWidth={1.8} />
        )}
      </Button>
      {catcher &&
        createPortal(
          <div
            aria-hidden
            onPointerDown={onSecondTap}
            className="fixed z-[60] touch-none"
            style={{ left: catcher.left, top: catcher.top, width: catcher.width, height: catcher.height }}
          />,
          document.body
        )}
    </>
  );
});
