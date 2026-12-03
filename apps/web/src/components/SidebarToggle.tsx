import { motion } from "motion/react";
import { useSidebar } from "../hooks/useSidebar";
import { PANEL_SPRING } from "../lib/motion";
import { PanelLeft } from "./ui/Icon";

/**
 * Where the toggle rests, measured from its collapsed spot in the window corner:
 * open, it sits at the right end of the sidebar header (shell padding 8 +
 * sidebar 240 - sidebar padding 10 - button 28 = 210, minus the corner spot 18).
 * Top 22 + half of 28 = 36, the same centre line as the logo and the + button.
 */
const OPEN_OFFSET_X = 192;

/**
 * The one desktop sidebar toggle. With the sidebar open it sits at the right
 * end of the sidebar header; closing the sidebar slides it left with the
 * sidebar's edge (same spring) until it rests in the window's top-left corner.
 */
export function SidebarToggle() {
  const { collapsed, toggle } = useSidebar();
  const label = collapsed ? "Show sidebar" : "Hide sidebar";
  return (
    <motion.button
      type="button"
      onClick={toggle}
      title={`${label} (⌘B)`}
      aria-label={label}
      aria-expanded={!collapsed}
      initial={false}
      animate={{ x: collapsed ? 0 : OPEN_OFFSET_X }}
      transition={PANEL_SPRING}
      whileTap={{ scale: 0.92 }}
      className="hidden md:inline-flex fixed left-[18px] top-[calc(22px+var(--titlebar-h))] z-40 w-7 h-7 items-center justify-center rounded-[8px] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors duration-150 cursor-pointer"
    >
      <PanelLeft className="w-4 h-4" strokeWidth={1.5} />
    </motion.button>
  );
}
