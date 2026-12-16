import { useId, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Filter,
  Inbox,
  Layers,
  LogOut,
  Monitor,
  Moon,
  Plus,
  Search,
  Settings,
  RefreshCw,
  Sun,
  SunMedium,
  Trash2,
  UserPlus,
  X,
  type IconComponent,
} from "./ui/Icon";
import type { Project, SavedView } from "@orbit/shared";
import type { ThemePreference } from "../hooks/useTheme";
import { FEEDBACK_ITEMS, ROADMAP_ITEM, type ActiveRoute } from "./Sidebar";
import { Button, ProjectDot, cn } from "./ui";
import { updateStatusText, useAppUpdate } from "../lib/appUpdate";
import { cssColor, paletteVar, type PaletteKey } from "../lib/colors";
import { PANEL_FADE, PANEL_SPRING, SHEET_SPRING } from "../lib/motion";
import { Avatar, type ProfileUser } from "./ProfileMenu";
import { CLOSE_MOBILE_MENU_EVENT } from "./AccountMenuButton";
import { useAccounts } from "../hooks/useAccounts";
import { useScrimThemeColor } from "../lib/themeColor";

interface MobileDrawerProps {
  open: boolean;
  route: ActiveRoute;
  projects: Project[];
  savedViews: SavedView[];
  counts: { inbox: number; today: number; upcoming: number; waiting: number; all: number };
  /** Open top-level task count per project id. */
  projectCounts: Map<string, number>;
  /** How many reports are still New on each feedback board. */
  feedbackCounts?: { bug: number; feature: number };
  themePref: ThemePreference;
  onClose: () => void;
  onSelectRoute: (route: ActiveRoute) => void;
  onCycleTheme: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onOpenViewBuilder: () => void;
  onLogout: () => void;
  user?: ProfileUser;
}

const NAV_ITEMS: Array<{
  key: "inbox" | "today" | "upcoming" | "waiting" | "all";
  label: string;
  icon: IconComponent;
  tint: PaletteKey;
}> = [
  { key: "inbox", label: "Inbox", icon: Inbox, tint: "blue" },
  { key: "today", label: "Today", icon: SunMedium, tint: "orange" },
  { key: "upcoming", label: "Upcoming", icon: Calendar, tint: "red" },
  { key: "waiting", label: "Waiting", icon: Clock, tint: "purple" },
  { key: "all", label: "All", icon: Layers, tint: "indigo" },
];

const THEME_ICON: Record<ThemePreference, IconComponent> = { dark: Moon, light: Sun, system: Monitor };

/** Slide-in navigation drawer for phones; mirrors the desktop sidebar. */
export function MobileDrawer({
  open,
  route,
  projects,
  feedbackCounts,
  savedViews,
  counts,
  projectCounts,
  themePref,
  onClose,
  onSelectRoute,
  onCycleTheme,
  onOpenSearch,
  onOpenSettings,
  onOpenViewBuilder,
  onLogout,
  user,
}: MobileDrawerProps) {
  // The status bar dims with the page under the scrim.
  useScrimThemeColor(open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    // The avatar button's double tap closes the drawer while it switches accounts.
    window.addEventListener(CLOSE_MOBILE_MENU_EVENT, onClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(CLOSE_MOBILE_MENU_EVENT, onClose);
    };
  }, [open, onClose]);

  const go = (next: ActiveRoute) => {
    onSelectRoute(next);
    onClose();
  };
  /** Closes the drawer, then opens something that replaces it. */
  const leaveTo = (action: () => void) => () => {
    onClose();
    action();
  };

  return (
    <AnimatePresence>
      {open && (
        <div key="drawer" className="md:hidden fixed inset-0 z-50">
          <motion.div
            aria-hidden="true"
            className="absolute inset-0 bg-[var(--bg-scrim)]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={PANEL_FADE}
            onClick={onClose}
          />
          <motion.aside
            role="dialog"
            aria-label="Menu"
            // Flush with the screen's top, bottom and left edges, so no page shows through a
            // corner gap. Only the bottom-right corner is rounded: the top-right stays square so
            // the top edge meets the flat status bar cleanly. Its header row lines up with the
            // page header's (see --header-top), and the footer clears the home indicator.
            className="surface-z3 surface-drawer absolute inset-y-0 left-0 w-[300px] max-w-[84vw] rounded-br-[22px] flex flex-col overflow-hidden touch-pan-y select-none pt-[var(--header-top)] pb-[max(env(safe-area-inset-bottom,0px),0.5rem)]"
            // Starts past its own right-edge shadow, so none of it shows before the slide.
            initial={{ x: "calc(-100% - 40px)" }}
            animate={{ x: 0 }}
            exit={{ x: "calc(-100% - 40px)" }}
            transition={SHEET_SPRING}
            // Swipe left to close; vertical drags stay with the scrolling list.
            drag="x"
            dragDirectionLock
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={{ left: 1, right: 0 }}
            onDragEnd={(_, info) => {
              if (info.offset.x < -80 || info.velocity.x < -500) onClose();
            }}
          >
            <div className="shrink-0 flex items-center justify-between pl-4 pr-2 h-12">
              <div className="flex items-center gap-2.5">
                <img
                  src="/icons/orbit-logo-64.png"
                  alt=""
                  width={26}
                  height={26}
                  className="w-[26px] h-[26px] shrink-0"
                  draggable={false}
                />
                <span className="text-[19px] font-semibold tracking-[-0.022em]">Orbit</span>
              </div>
              <Button variant="ghost" size="touch" onClick={onClose} aria-label="Close menu">
                <X className="w-5 h-5" strokeWidth={1.6} />
              </Button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3 space-y-4">
              <button
                type="button"
                data-haptic
                onClick={leaveTo(onOpenSearch)}
                className="w-full h-10 flex items-center gap-2.5 px-3 rounded-[11px] bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-[15px] text-[var(--text-tertiary)] cursor-pointer"
              >
                <Search className="w-[18px] h-[18px]" strokeWidth={1.6} /> Search
              </button>

              <nav className="space-y-0.5">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <DrawerRow
                      key={item.key}
                      active={route.kind === item.key}
                      onClick={() => go({ kind: item.key })}
                      icon={<Icon className="w-5 h-5" strokeWidth={1.6} style={{ color: paletteVar(item.tint) }} />}
                      label={item.label}
                      count={counts[item.key]}
                    />
                  );
                })}
              </nav>

              <div className="space-y-0.5">
                <div className="flex items-center justify-between pl-3 pr-0.5 h-9">
                  <span className="orbit-section-header text-[var(--text-tertiary)]">Smart Views</span>
                  <Button
                    variant="ghost"
                    size="touch"
                    className="!h-9 !w-9"
                    onClick={leaveTo(onOpenViewBuilder)}
                    aria-label="New smart view"
                  >
                    <Plus className="w-[18px] h-[18px]" strokeWidth={1.75} />
                  </Button>
                </div>
                {savedViews.map((v) => (
                  <DrawerRow
                    key={v.id}
                    active={route.kind === "saved-view" && route.viewId === v.id}
                    onClick={() => go({ kind: "saved-view", viewId: v.id })}
                    icon={<Filter className="w-[18px] h-[18px]" strokeWidth={1.6} style={{ color: cssColor(v.color) }} />}
                    label={v.name}
                  />
                ))}
              </div>

              <div className="space-y-0.5">
                <div className="flex items-center pl-3 h-9">
                  <span className="orbit-section-header text-[var(--text-tertiary)]">Feedback</span>
                </div>
                {FEEDBACK_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <DrawerRow
                      key={item.type}
                      active={route.kind === "reports" && route.type === item.type}
                      onClick={() => go({ kind: "reports", type: item.type })}
                      icon={<Icon className="w-5 h-5" strokeWidth={1.6} style={{ color: paletteVar(item.tint) }} />}
                      label={item.label}
                      count={feedbackCounts?.[item.type]}
                    />
                  );
                })}
                <DrawerRow
                  active={route.kind === "roadmap"}
                  onClick={() => go({ kind: "roadmap" })}
                  icon={<ROADMAP_ITEM.icon className="w-5 h-5" strokeWidth={1.6} style={{ color: paletteVar(ROADMAP_ITEM.tint) }} />}
                  label={ROADMAP_ITEM.label}
                />
              </div>

              {projects.length > 0 && (
                <div className="space-y-0.5">
                  <div className="flex items-center pl-3 h-9">
                    <span className="orbit-section-header text-[var(--text-tertiary)]">Projects</span>
                  </div>
                  {projects.map((p) => (
                    <DrawerRow
                      key={p.id}
                      active={route.kind === "project" && route.projectId === p.id}
                      onClick={() => go({ kind: "project", projectId: p.id })}
                      icon={<ProjectDot color={p.color} className="w-2.5 h-2.5" />}
                      label={p.name}
                      count={projectCounts.get(p.id)}
                    />
                  ))}
                </div>
              )}
            </div>

            <DrawerFooter
              route={route}
              user={user}
              themePref={themePref}
              onClose={onClose}
              onGoTrash={() => go({ kind: "trash" })}
              onOpenSettings={leaveTo(onOpenSettings)}
              onCycleTheme={onCycleTheme}
              onLogout={leaveTo(onLogout)}
            />
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

/**
 * The drawer's footer: one compact row with the signed-in account that opens
 * a tray of account and app settings above it. Collapsed, the navigation
 * keeps the room. It lives inside the open drawer, so it is collapsed again
 * every time the drawer opens.
 */
function DrawerFooter({
  route,
  user,
  themePref,
  onClose,
  onGoTrash,
  onOpenSettings,
  onCycleTheme,
  onLogout,
}: {
  route: ActiveRoute;
  user?: ProfileUser;
  themePref: ThemePreference;
  onClose: () => void;
  onGoTrash: () => void;
  onOpenSettings: () => void;
  onCycleTheme: () => void;
  onLogout: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const trayId = useId();
  const reduceMotion = useReducedMotion();
  const { accounts, switchTo, addAccount, signOutAll } = useAccounts();
  const update = useAppUpdate();
  const accountList = accounts.length > 0 ? accounts : user ? [user] : [];
  const ThemeIcon = THEME_ICON[themePref];
  const inTrash = route.kind === "trash";
  const displayName = user ? user.name ?? user.email.split("@")[0] : "Settings";

  return (
    <div className="shrink-0 px-2 pt-1.5 pb-1 border-t border-[var(--border-hairline)]">
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="tray"
            id={trayId}
            className="overflow-hidden"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={reduceMotion ? { duration: 0 } : { height: PANEL_SPRING, opacity: PANEL_FADE }}
          >
            {/* Scrolls on its own, so many accounts never push the toggle off a small phone. */}
            <div className="max-h-[55dvh] overflow-y-auto overscroll-contain space-y-0.5 pb-1.5">
              {user && (
                <div role="group" aria-label="Accounts" className="space-y-0.5 pb-1">
                  {accountList.map((a) => {
                    const active = a.email.toLowerCase() === user.email.toLowerCase();
                    return (
                      <button
                        key={a.email}
                        type="button"
                        aria-current={active ? "true" : undefined}
                        data-haptic
                        onClick={() => {
                          if (active) return;
                          onClose();
                          void switchTo(a.email);
                        }}
                        className="w-full h-11 flex items-center gap-3 px-3 rounded-[11px] text-left cursor-pointer active:bg-[var(--bg-active)] transition-colors duration-100"
                      >
                        <Avatar user={a} size={28} />
                        <span className="flex-1 min-w-0">
                          <span className="block truncate text-[15px] font-medium leading-[19px] text-[var(--text-primary)]">
                            {a.name ?? a.email.split("@")[0]}
                          </span>
                          <span className="block truncate text-[12px] leading-[15px] text-[var(--text-tertiary)]">
                            {a.email}
                          </span>
                        </span>
                        {active && <Check className="w-4 h-4 shrink-0 text-[var(--focus-ring)]" strokeWidth={2} />}
                      </button>
                    );
                  })}
                  <DrawerRow
                    quiet
                    onClick={() => {
                      onClose();
                      addAccount();
                    }}
                    icon={<UserPlus className="w-[18px] h-[18px]" strokeWidth={1.6} />}
                    label="Add account"
                  />
                </div>
              )}
              <DrawerRow
                quiet
                active={inTrash}
                onClick={onGoTrash}
                icon={<Trash2 className="w-[18px] h-[18px]" strokeWidth={1.6} />}
                label="Trash"
              />
              <DrawerRow
                quiet
                onClick={onOpenSettings}
                icon={<Settings className="w-[18px] h-[18px]" strokeWidth={1.6} />}
                label="Settings & MCP"
              />
              <DrawerRow
                quiet
                onClick={onCycleTheme}
                icon={<ThemeIcon className="w-[18px] h-[18px]" strokeWidth={1.6} />}
                label="Theme"
                trailing={themePref.charAt(0).toUpperCase() + themePref.slice(1)}
              />
              <DrawerRow
                quiet
                onClick={() => void update.check()}
                icon={
                  <RefreshCw
                    className={cn("w-[18px] h-[18px]", (update.status === "checking" || update.status === "updating") && "animate-spin")}
                    strokeWidth={1.6}
                  />
                }
                label="Check for updates"
                trailing={updateStatusText(update.status)}
              />
              <DrawerRow
                quiet
                onClick={onLogout}
                icon={<LogOut className="w-[18px] h-[18px]" strokeWidth={1.6} />}
                label={accountList.length > 1 && user ? `Sign out of ${displayName}` : "Sign out"}
              />
              {accountList.length > 1 && (
                <DrawerRow
                  quiet
                  onClick={() => {
                    onClose();
                    void signOutAll();
                  }}
                  icon={<LogOut className="w-[18px] h-[18px]" strokeWidth={1.6} />}
                  label="Sign out of all accounts"
                />
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <button
        type="button"
        data-haptic
        aria-expanded={expanded}
        aria-controls={expanded ? trayId : undefined}
        onClick={() => setExpanded((v) => !v)}
        className="w-full h-12 flex items-center gap-3 px-3 rounded-[11px] text-left cursor-pointer active:bg-[var(--bg-active)] transition-colors duration-100"
      >
        {user ? (
          <Avatar user={user} size={28} />
        ) : (
          <span className="w-7 h-7 shrink-0 rounded-full flex items-center justify-center bg-[var(--bg-hover)] text-[var(--text-secondary)]">
            <Settings className="w-4 h-4" strokeWidth={1.6} />
          </span>
        )}
        <span className="flex-1 min-w-0">
          <span className="block truncate text-[15px] font-medium leading-[19px] text-[var(--text-primary)]">
            {displayName}
          </span>
          <span className="flex items-center gap-1.5 text-[12px] leading-[15px] text-[var(--text-tertiary)]">
            {inTrash && (
              <span aria-hidden="true" className="w-1.5 h-1.5 shrink-0 rounded-full bg-[var(--focus-ring)]" />
            )}
            <span className="truncate">{inTrash ? "Viewing Trash" : "Account & settings"}</span>
          </span>
        </span>
        <ChevronDown
          className={cn(
            "w-4 h-4 shrink-0 text-[var(--text-tertiary)] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            !expanded && "rotate-180"
          )}
          strokeWidth={1.8}
        />
      </button>
    </div>
  );
}

function DrawerRow({
  icon,
  label,
  count,
  trailing,
  active = false,
  quiet = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  count?: number;
  trailing?: string;
  active?: boolean;
  /** Secondary rows (footer) read a step quieter than navigation. */
  quiet?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-haptic
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      style={{ backgroundColor: active ? "var(--bg-active)" : undefined }}
      className={cn(
        "w-full h-11 flex items-center gap-3 px-3 rounded-[11px] orbit-nav-item text-left cursor-pointer active:bg-[var(--bg-active)] transition-colors duration-100",
        quiet ? "text-[var(--text-secondary)]" : "text-[var(--text-primary)]"
      )}
    >
      <span className="w-5 shrink-0 flex items-center justify-center">{icon}</span>
      <span className="flex-1 min-w-0 truncate">{label}</span>
      {trailing && <span className="orbit-meta text-[var(--text-tertiary)]">{trailing}</span>}
      {count !== undefined && count > 0 && (
        <span className="orbit-meta text-[var(--text-tertiary)]">{count}</span>
      )}
    </button>
  );
}
