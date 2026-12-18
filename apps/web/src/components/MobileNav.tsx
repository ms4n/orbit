import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { animate, motion, useMotionValue } from "motion/react";
import { CheckCircle2, Columns3, Folder, type IconComponent } from "./ui/Icon";
import { isPersonalTaskRoute, type ActiveRoute } from "./Sidebar";
import { paletteVar, type PaletteKey } from "../lib/colors";
import { INDICATOR_SPRING } from "../lib/motion";
import { haptic } from "../lib/haptics";

interface MobileNavProps {
  route: ActiveRoute;
  onSelectRoute: (route: ActiveRoute) => void;
}

type TabKey = "board" | "my-work" | "report-projects";

/**
 * Orbit 2.0's dock: exactly three tabs and the orb. The public board is not a
 * tab: it sits in the team menu. Personal tasks live under My Work.
 */
const TABS: Array<{ key: TabKey; label: string; icon: IconComponent; tint: PaletteKey }> = [
  { key: "board", label: "Board", icon: Columns3, tint: "blue" },
  { key: "my-work", label: "My Work", icon: CheckCircle2, tint: "orange" },
  { key: "report-projects", label: "Projects", icon: Folder, tint: "purple" },
];

/** The tab a route belongs to (a task list is under My Work, a project under Projects). */
function tabOf(route: ActiveRoute): TabKey | null {
  if (route.kind === "board" || route.kind === "roadmap") return "board";
  if (route.kind === "my-work" || isPersonalTaskRoute(route)) return "my-work";
  if (route.kind === "report-projects" || route.kind === "report-project") return "report-projects";
  return null;
}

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
 * Like iOS, you can press anywhere on the bar and slide: the highlight glides
 * with your finger, and only when you lift it does it settle on the nearest
 * tab and open it. A plain tap still works.
 */
export function MobileNav({ route, onSelectRoute }: MobileNavProps) {
  const navRef = useRef<HTMLElement>(null);
  const press = useRef<{ x: number; id: number; timer: number } | null>(null);
  /** Width of one tab, measured from the bar. */
  const [slot, setSlot] = useState(0);
  /** Set while the finger is sliding the highlight. */
  const [sliding, setSliding] = useState(false);
  /** The tab nearest the highlight while sliding (tints its icon and label). */
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  /** The highlight's offset from the first tab, in px. */
  const x = useMotionValue(0);

  const activeTab = tabOf(route);
  const activeIndex = TABS.findIndex((t) => t.key === activeTab);
  const shownIndex = hoverIndex ?? activeIndex;

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => setSlot((nav.clientWidth - PAD * 2) / TABS.length);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    return () => ro.disconnect();
  }, []);

  // At rest the highlight sits on the current page; a route change glides it there.
  const placed = useRef(false);
  useEffect(() => {
    if (!slot || sliding || activeIndex < 0) return;
    const target = activeIndex * slot;
    if (!placed.current) {
      placed.current = true;
      x.set(target);
      return;
    }
    const controls = animate(x, target, INDICATOR_SPRING);
    return () => controls.stop();
  }, [activeIndex, slot, sliding, x]);

  /** Centre the highlight under the finger, kept inside the bar. */
  const follow = (clientX: number) => {
    const rect = navRef.current!.getBoundingClientRect();
    const raw = clientX - rect.left - PAD - slot / 2;
    const next = Math.min((TABS.length - 1) * slot, Math.max(0, raw));
    x.set(next);
    const nearest = Math.round(next / slot);
    setHoverIndex((prev) => {
      if (prev !== null && prev !== nearest) haptic("light");
      return nearest;
    });
  };

  const beginSlide = (clientX: number) => {
    if (!press.current || !slot) return;
    window.clearTimeout(press.current.timer);
    try {
      navRef.current?.setPointerCapture(press.current.id);
    } catch {
      // The pointer is already gone; the slide still works without capture.
    }
    x.stop();
    setSliding(true);
    follow(clientX);
  };

  const endPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const clientX = e.clientX;
    press.current = {
      x: clientX,
      id: e.pointerId,
      timer: window.setTimeout(() => beginSlide(clientX), HOLD_MS),
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!press.current) return;
    if (sliding) follow(e.clientX);
    else if (Math.abs(e.clientX - press.current.x) > SLIDE_START_PX) beginSlide(e.clientX);
  };

  const onPointerUp = () => {
    endPress();
    if (!sliding) return; // a plain tap: the tab's own click handles it
    const index = Math.round(x.get() / slot);
    const tab = TABS[index]!;
    // Settle on the tab under the finger, then open it.
    animate(x, index * slot, INDICATOR_SPRING);
    setSliding(false);
    setHoverIndex(null);
    if (tab.key !== route.kind) {
      haptic("light");
      onSelectRoute({ kind: tab.key });
    }
  };

  const onPointerCancel = () => {
    endPress();
    setSliding(false);
    setHoverIndex(null);
  };

  return (
    <nav
      ref={navRef}
      aria-label="Primary"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(e) => e.preventDefault()}
      className="md:hidden mobile-tabbar fixed z-30 left-3.5 right-[84px] bottom-[var(--tabbar-bottom)] h-[60px] p-[5px] rounded-full flex select-none touch-none [-webkit-touch-callout:none] [-webkit-tap-highlight-color:transparent]"
    >
      {/* One highlight for the whole bar, so it can glide freely under the finger. */}
      {slot > 0 && activeIndex >= 0 && (
        <motion.span
          aria-hidden
          className="mobile-tabbar-active absolute top-[5px] bottom-[5px] left-[5px] rounded-full pointer-events-none"
          style={{ x, width: slot }}
          // While sliding it lifts a little, like a lens under the finger.
          animate={{ scale: sliding ? 1.08 : 1 }}
          transition={INDICATOR_SPRING}
        />
      )}
      {TABS.map((tab, i) => {
        const Icon = tab.icon;
        const active = activeTab === tab.key;
        const shown = shownIndex === i;
        return (
          <motion.button
            key={tab.key}
            type="button"
            data-haptic
            aria-current={active ? "page" : undefined}
            onClick={() => {
              // From a task list or a project, the tab goes back to its top page.
              if (!sliding && route.kind !== tab.key) {
                haptic("light");
                onSelectRoute({ kind: tab.key });
              }
            }}
            whileTap={sliding ? undefined : { scale: 0.94 }}
            transition={INDICATOR_SPRING}
            className="relative flex-1 min-w-0 h-full rounded-full flex flex-col items-center justify-center gap-[3px] cursor-pointer"
          >
            <Icon
              className="relative transition-colors duration-150"
              strokeWidth={1.75}
              style={{ width: "var(--icon-lg)", height: "var(--icon-lg)", color: shown ? paletteVar(tab.tint) : "var(--text-secondary)" }}
            />
            <span
              className="relative text-[10px] leading-[12px] font-medium tracking-[0.01em] transition-colors duration-150"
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
