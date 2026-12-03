import { useRef, useState } from "react";
import { motion } from "motion/react";
import { Calendar, Clock, Inbox, SunMedium, type IconComponent } from "./ui/Icon";
import type { ActiveRoute } from "./Sidebar";
import { paletteVar, type PaletteKey } from "../lib/colors";
import { INDICATOR_SPRING } from "../lib/motion";

interface MobileNavProps {
  route: ActiveRoute;
  onSelectRoute: (route: ActiveRoute) => void;
}

type TabKey = "inbox" | "today" | "upcoming" | "waiting";

const TABS: Array<{ key: TabKey; label: string; icon: IconComponent; tint: PaletteKey }> = [
  { key: "inbox", label: "Inbox", icon: Inbox, tint: "blue" },
  { key: "today", label: "Today", icon: SunMedium, tint: "orange" },
  { key: "upcoming", label: "Upcoming", icon: Calendar, tint: "red" },
  { key: "waiting", label: "Waiting", icon: Clock, tint: "purple" },
];

/** Sideways movement that turns a press into a slide. */
const SLIDE_START_PX = 6;
/** Holding this long also starts a slide, even without moving. */
const HOLD_MS = 260;
/** The bar's inner padding (p-[5px]). */
const PAD = 5;

/**
 * Floating tab bar for phones. It stops short of the right edge, where the
 * voice orb (VoiceDock) sits as a round button of the same height.
 *
 * Like iOS, you can press anywhere on the bar and slide: the highlight
 * follows your finger and lifting it opens that tab. A plain tap still works.
 */
export function MobileNav({ route, onSelectRoute }: MobileNavProps) {
  const navRef = useRef<HTMLElement>(null);
  const press = useRef<{ x: number; id: number; timer: number } | null>(null);
  /** The tab under the finger while sliding; null when not sliding. */
  const [slideIndex, setSlideIndex] = useState<number | null>(null);

  const activeIndex = TABS.findIndex((t) => t.key === route.kind);
  const shownIndex = slideIndex ?? activeIndex;

  const indexAt = (clientX: number) => {
    const rect = navRef.current!.getBoundingClientRect();
    const slot = (rect.width - PAD * 2) / TABS.length;
    return Math.min(TABS.length - 1, Math.max(0, Math.floor((clientX - rect.left - PAD) / slot)));
  };

  const moveTo = (index: number) => {
    setSlideIndex((prev) => {
      if (prev !== index && prev !== null) navigator.vibrate?.(6);
      return index;
    });
  };

  const beginSlide = (clientX: number) => {
    if (!press.current) return;
    window.clearTimeout(press.current.timer);
    try {
      navRef.current?.setPointerCapture(press.current.id);
    } catch {
      // The pointer is already gone; the slide still works without capture.
    }
    moveTo(indexAt(clientX));
  };

  const endPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const x = e.clientX;
    press.current = {
      x,
      id: e.pointerId,
      timer: window.setTimeout(() => beginSlide(x), HOLD_MS),
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!press.current) return;
    if (slideIndex !== null) moveTo(indexAt(e.clientX));
    else if (Math.abs(e.clientX - press.current.x) > SLIDE_START_PX) beginSlide(e.clientX);
  };

  const onPointerUp = () => {
    endPress();
    if (slideIndex === null) return; // a plain tap: the tab's own click handles it
    const tab = TABS[slideIndex]!;
    setSlideIndex(null);
    if (tab.key !== route.kind) onSelectRoute({ kind: tab.key });
  };

  const onPointerCancel = () => {
    endPress();
    setSlideIndex(null);
  };

  const sliding = slideIndex !== null;

  return (
    <nav
      ref={navRef}
      aria-label="Primary"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(e) => e.preventDefault()}
      className="md:hidden mobile-tabbar fixed z-30 left-3.5 right-[84px] bottom-[calc(env(safe-area-inset-bottom)+14px)] h-[60px] p-[5px] rounded-full flex select-none touch-none [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent]"
    >
      {TABS.map((tab, i) => {
        const Icon = tab.icon;
        const active = route.kind === tab.key;
        const shown = shownIndex === i;
        return (
          <motion.button
            key={tab.key}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={() => {
              if (!sliding && !active) onSelectRoute({ kind: tab.key });
            }}
            whileTap={sliding ? undefined : { scale: 0.94 }}
            transition={INDICATOR_SPRING}
            className="relative flex-1 min-w-0 h-full rounded-full flex flex-col items-center justify-center gap-[3px] cursor-pointer"
          >
            {shown && (
              <motion.span
                layoutId="mobile-tab-active"
                className="mobile-tabbar-active absolute inset-0 rounded-full"
                // While sliding the highlight lifts a little, like a lens under the finger.
                animate={{ scale: sliding ? 1.08 : 1 }}
                transition={INDICATOR_SPRING}
              />
            )}
            <Icon
              className="relative w-5 h-5"
              strokeWidth={shown ? 1.9 : 1.6}
              style={{ color: shown ? paletteVar(tab.tint) : "var(--text-secondary)" }}
            />
            <span
              className="relative text-[10px] leading-[12px] font-medium tracking-[0.01em]"
              style={{ color: shown ? "var(--text-primary)" : "var(--text-secondary)" }}
            >
              {tab.label}
            </span>
          </motion.button>
        );
      })}
    </nav>
  );
}
