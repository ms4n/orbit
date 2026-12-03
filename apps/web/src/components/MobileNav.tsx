import { motion } from "motion/react";
import { Calendar, Clock, Inbox, SunMedium, type IconComponent } from "./ui/Icon";
import type { ActiveRoute } from "./Sidebar";
import { paletteVar, type PaletteKey } from "../lib/colors";
import { INDICATOR_SPRING } from "../lib/motion";

interface MobileNavProps {
  route: ActiveRoute;
  onSelectRoute: (route: ActiveRoute) => void;
}

const TABS: Array<{
  key: "inbox" | "today" | "upcoming" | "waiting";
  label: string;
  icon: IconComponent;
  tint: PaletteKey;
}> = [
  { key: "inbox", label: "Inbox", icon: Inbox, tint: "blue" },
  { key: "today", label: "Today", icon: SunMedium, tint: "orange" },
  { key: "upcoming", label: "Upcoming", icon: Calendar, tint: "red" },
  { key: "waiting", label: "Waiting", icon: Clock, tint: "purple" },
];

/**
 * Floating tab bar for phones. It stops short of the right edge, where the
 * voice orb (VoiceDock) sits as a round button of the same height.
 */
export function MobileNav({ route, onSelectRoute }: MobileNavProps) {
  return (
    <nav
      aria-label="Primary"
      className="md:hidden mobile-tabbar fixed z-30 left-3.5 right-[84px] bottom-[calc(env(safe-area-inset-bottom)+14px)] h-[60px] p-[5px] rounded-full flex select-none"
    >
      {TABS.map((tab) => {
        const Icon = tab.icon;
        const active = route.kind === tab.key;
        return (
          <motion.button
            key={tab.key}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={() => onSelectRoute({ kind: tab.key })}
            whileTap={{ scale: 0.94 }}
            transition={INDICATOR_SPRING}
            className="relative flex-1 min-w-0 h-full rounded-full flex flex-col items-center justify-center gap-[3px] cursor-pointer"
          >
            {active && (
              <motion.span
                layoutId="mobile-tab-active"
                className="mobile-tabbar-active absolute inset-0 rounded-full"
                transition={INDICATOR_SPRING}
              />
            )}
            <Icon
              className="relative w-5 h-5"
              strokeWidth={active ? 1.9 : 1.6}
              style={{ color: active ? paletteVar(tab.tint) : "var(--text-secondary)" }}
            />
            <span
              className="relative text-[10px] leading-[12px] font-medium tracking-[0.01em]"
              style={{ color: active ? "var(--text-primary)" : "var(--text-secondary)" }}
            >
              {tab.label}
            </span>
          </motion.button>
        );
      })}
    </nav>
  );
}
