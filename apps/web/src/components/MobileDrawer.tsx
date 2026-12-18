import { memo, useId, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Filter,
  Folder,
  Globe,
  Layers,
  LogOut,
  Monitor,
  Moon,
  Plus,
  Search,
  Settings,
  RefreshCw,
  Sun,
  Trash2,
  UserPlus,
  X,
  type IconComponent,
} from "./ui/Icon";
import type { Project, SavedView } from "@orbit/shared";
import type { ThemePreference } from "../hooks/useTheme";
import {
  PERSONAL_LISTS,
  TODAY_PILL_ACTIVE_STYLE,
  TODAY_PILL_STYLE,
  type ActiveRoute,
  type ReportProjectsNav,
  type TaskCounts,
  type TeamNavItem,
} from "./Sidebar";
import { TeamDot } from "./TeamSwitcher";
import { ALL_TEAMS, resolveSidebarTeams } from "../lib/teams";
import { Button, ProjectDot, cn } from "./ui";
import { updateStatusText, useAppUpdate } from "../lib/appUpdate";
import { cssColor, paletteVar } from "../lib/colors";
import { PANEL_FADE, PANEL_SPRING, SHEET_SPRING } from "../lib/motion";
import { Avatar, type ProfileUser } from "./ProfileMenu";
import { CLOSE_MOBILE_MENU_EVENT } from "./AccountMenuButton";
import { useAccounts } from "../hooks/useAccounts";
import { useSurfaceThemeColor } from "../lib/themeColor";

interface MobileDrawerProps {
  open: boolean;
  route: ActiveRoute;
  projects: Project[];
  savedViews: SavedView[];
  counts: TaskCounts;
  /** Open top-level task count per project id. */
  projectCounts: Map<string, number>;
  /** Visible team workspaces, own teams first. */
  teams: TeamNavItem[];
  /** The board's workspace: a team key or ALL_TEAMS. */
  activeTeam: string;
  onSelectTeam: (key: string) => void;
  /** Open items assigned to me. */
  myWorkCount: number;
  reportProjects?: ReportProjectsNav;
  isSuperAdmin?: boolean;
  /** Short team/role label shown under the user's name. */
  teamSummary?: string;
  onOpenTeamSetup?: () => void;
  onOpenUnassignedProjects?: () => void;
  /** The Tasks section is folded shut (remembered between visits). */
  tasksCollapsed: boolean;
  onToggleTasks: () => void;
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

const THEME_ICON: Record<ThemePreference, IconComponent> = { dark: Moon, light: Sun, system: Monitor };
const ICON_SM = { width: "var(--icon-sm)", height: "var(--icon-sm)" };
const ICON_LG = { width: "var(--icon-lg)", height: "var(--icon-lg)" };
const STROKE = 1.75;

/** Slide-in navigation drawer for phones; mirrors the desktop sidebar. */
export const MobileDrawer = memo(function MobileDrawer({
  open,
  route,
  projects,
  teams,
  activeTeam,
  onSelectTeam,
  myWorkCount,
  savedViews,
  counts,
  projectCounts,
  reportProjects,
  isSuperAdmin = false,
  teamSummary,
  onOpenTeamSetup,
  onOpenUnassignedProjects,
  tasksCollapsed,
  onToggleTasks,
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
  // The status bar matches the drawer's top surface so there is no dark/light seam across it.
  useSurfaceThemeColor(open, { dark: "#282828", light: "#FFFFFF" });
  const tasksId = useId();
  const teamLayout = resolveSidebarTeams(teams, isSuperAdmin);
  const unassignedCount = reportProjects?.unassignedCount ?? 0;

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
                <X style={ICON_LG} strokeWidth={STROKE} />
              </Button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3 space-y-4">
              <button
                type="button"
                data-haptic
                onClick={leaveTo(onOpenSearch)}
                className="w-full h-10 flex items-center gap-2.5 px-3 rounded-[11px] bg-[var(--bg-hover)] border border-[var(--border-hairline)] text-[15px] text-[var(--text-tertiary)] cursor-pointer"
              >
                <Search style={ICON_LG} strokeWidth={STROKE} /> Search
              </button>

              <div className="space-y-0.5">
                <DrawerRow
                  active={route.kind === "my-work"}
                  onClick={() => go({ kind: "my-work" })}
                  icon={<CheckCircle2 style={{ ...ICON_LG, color: paletteVar("orange") }} strokeWidth={STROKE} />}
                  label="My Work"
                  count={myWorkCount}
                />
              </div>

              {/* ---- Workspaces / Teams (Option A: adaptive to 0, 1, or N teams) ---- */}
              <div className="space-y-0.5">
                {teamLayout.showTeamsHeading && (
                  <div className="flex items-center pl-3 h-9">
                    <span className="orbit-section-header text-[var(--text-tertiary)]">{teamLayout.teamsHeading}</span>
                  </div>
                )}
                {teamLayout.showAllWorkRow && (
                  <DrawerRow
                    active={route.kind === "board" && activeTeam === ALL_TEAMS}
                    onClick={() => {
                      onSelectTeam(ALL_TEAMS);
                      onClose();
                    }}
                    icon={<Layers style={{ ...ICON_LG, color: paletteVar("indigo") }} strokeWidth={STROKE} />}
                    label="All Work"
                  />
                )}
                {teamLayout.primary.map((t) => (
                  <DrawerRow
                    key={t.key}
                    active={route.kind === "board" && activeTeam === t.key}
                    onClick={() => {
                      onSelectTeam(t.key);
                      onClose();
                    }}
                    icon={<TeamDot color={t.color} className="w-2.5 h-2.5" />}
                    label={t.name}
                    trailing={t.isPublic ? "Public" : undefined}
                    count={t.open}
                  />
                ))}
                {teamLayout.showAllTeamsRow && (
                  <DrawerRow
                    active={route.kind === "board" && activeTeam === ALL_TEAMS}
                    onClick={() => {
                      onSelectTeam(ALL_TEAMS);
                      onClose();
                    }}
                    icon={<Layers style={{ ...ICON_LG, color: paletteVar("indigo") }} strokeWidth={STROKE} />}
                    label="All teams"
                  />
                )}
              </div>

              {teamLayout.publicOthers.length > 0 && (
                <div className="space-y-0.5">
                  <div className="flex items-center pl-3 h-9">
                    <span className="orbit-section-header text-[var(--text-tertiary)]">Public teams</span>
                  </div>
                  {teamLayout.publicOthers.map((t) => (
                    <DrawerRow
                      key={t.key}
                      active={route.kind === "board" && activeTeam === t.key}
                      onClick={() => {
                        onSelectTeam(t.key);
                        onClose();
                      }}
                      icon={<Globe style={{ ...ICON_LG, color: cssColor(t.color) }} strokeWidth={STROKE} />}
                      label={t.name}
                      trailing="View only"
                      count={t.open}
                    />
                  ))}
                </div>
              )}

              {teamLayout.showAllWorkRow && isSuperAdmin && unassignedCount > 0 && onOpenTeamSetup && (
                <button
                  type="button"
                  data-haptic
                  onClick={leaveTo(onOpenTeamSetup)}
                  className="w-full px-3 py-2.5 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-hover)] text-left text-[13px] leading-[17px] text-[var(--text-secondary)] active:bg-[var(--bg-active)] cursor-pointer"
                >
                  <span className="font-medium text-[var(--text-primary)]">{unassignedCount} projects</span> have no team yet ·{" "}
                  <span className="text-[var(--accent-primary)] font-medium">Set up teams</span>
                </button>
              )}

              {reportProjects && (reportProjects.total > 0 || (isSuperAdmin && teams.length > 0 && unassignedCount > 0)) && (
                <div className="space-y-0.5">
                  <div className="flex items-center pl-3 h-9">
                    <span className="orbit-section-header text-[var(--text-tertiary)]">
                      {reportProjects.scopeLabel ? `Projects · ${reportProjects.scopeLabel}` : "Projects"}
                    </span>
                  </div>
                  {reportProjects.items.map(({ project, open, teamName }) => (
                    <DrawerRow
                      key={project.id}
                      active={route.kind === "report-project" && route.projectId === project.id}
                      onClick={() => go({ kind: "report-project", projectId: project.id })}
                      icon={<ProjectDot color={project.color} className="w-2.5 h-2.5" />}
                      label={project.name}
                      trailing={teamName}
                      count={open}
                    />
                  ))}
                  {isSuperAdmin && teams.length > 0 && unassignedCount > 0 && onOpenUnassignedProjects && (
                    <DrawerRow
                      onClick={leaveTo(onOpenUnassignedProjects)}
                      icon={<Folder style={{ ...ICON_LG, color: paletteVar("orange") }} strokeWidth={STROKE} />}
                      label="Unassigned"
                      count={unassignedCount}
                    />
                  )}
                  {reportProjects.total > 0 && (
                    <DrawerRow
                      quiet
                      active={route.kind === "report-projects"}
                      onClick={() => go({ kind: "report-projects" })}
                      icon={<Folder style={ICON_LG} strokeWidth={STROKE} />}
                      label="All projects"
                      count={reportProjects.total > 5 ? reportProjects.total : undefined}
                    />
                  )}
                </div>
              )}

              {/* ---- Personal Tasks: folds shut; Today stays one tap away as the amber pill ---- */}
              <div className="space-y-0.5 pt-3 border-t border-[var(--border-hairline)]">
                <div className="flex items-center gap-1.5 pr-1 h-9">
                  <button
                    type="button"
                    data-haptic
                    onClick={onToggleTasks}
                    aria-expanded={!tasksCollapsed}
                    aria-controls={tasksId}
                    className="flex-1 min-w-0 h-9 flex items-center gap-1.5 pl-3 pr-1 rounded-[9px] text-left cursor-pointer active:bg-[var(--bg-active)] transition-colors duration-100 touch-manipulation"
                  >
                    <span className="orbit-section-header text-[var(--text-tertiary)]">Personal Tasks</span>
                    <ChevronDown
                      aria-hidden
                      className={cn(
                        "text-[var(--text-tertiary)] transition-transform duration-200 ease-[var(--ease-orbit)] motion-reduce:transition-none",
                        tasksCollapsed && "-rotate-90"
                      )}
                      style={ICON_SM}
                      strokeWidth={STROKE}
                    />
                    {tasksCollapsed && counts.all > 0 && (
                      <span className="ml-auto orbit-meta text-[var(--text-tertiary)] tabular-nums">{counts.all}</span>
                    )}
                  </button>
                  {tasksCollapsed && counts.today > 0 && (
                    <DrawerTodayPill count={counts.today} active={route.kind === "today"} onClick={() => go({ kind: "today" })} />
                  )}
                </div>
                {!tasksCollapsed && (
                  <nav id={tasksId} aria-label="Personal tasks" className="space-y-0.5">
                    {PERSONAL_LISTS.map((item) => {
                      const Icon = item.icon;
                      return (
                        <DrawerRow
                          key={item.kind}
                          active={route.kind === item.kind}
                          onClick={() => go({ kind: item.kind })}
                          icon={<Icon style={{ ...ICON_LG, color: paletteVar(item.tint) }} strokeWidth={STROKE} />}
                          label={item.label}
                          count={counts[item.kind]}
                        />
                      );
                    })}
                    <DrawerRow
                      active={route.kind === "all"}
                      onClick={() => go({ kind: "all" })}
                      icon={<Layers style={{ ...ICON_LG, color: paletteVar("indigo") }} strokeWidth={STROKE} />}
                      label="All tasks"
                      count={counts.all}
                    />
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
                  </nav>
                )}
              </div>

              {/* Only when there is something in it: phones have little room, and Search reaches every view. */}
              {savedViews.length > 0 && (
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
                      <Plus style={ICON_LG} strokeWidth={STROKE} />
                    </Button>
                  </div>
                  {savedViews.map((v) => (
                    <DrawerRow
                      key={v.id}
                      active={route.kind === "saved-view" && route.viewId === v.id}
                      onClick={() => go({ kind: "saved-view", viewId: v.id })}
                      icon={<Filter style={{ ...ICON_LG, color: cssColor(v.color) }} strokeWidth={STROKE} />}
                      label={v.name}
                    />
                  ))}
                </div>
              )}
            </div>

            <DrawerFooter
              route={route}
              user={user}
              teamSummary={teamSummary}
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
});

/**
 * The drawer's footer: one compact row with the signed-in account that opens
 * a tray of account and app settings above it. Collapsed, the navigation
 * keeps the room. It lives inside the open drawer, so it is collapsed again
 * every time the drawer opens.
 */
function DrawerFooter({
  route,
  user,
  teamSummary,
  themePref,
  onClose,
  onGoTrash,
  onOpenSettings,
  onCycleTheme,
  onLogout,
}: {
  route: ActiveRoute;
  user?: ProfileUser;
  teamSummary?: string;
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
                        {active && <Check className="w-4 h-4 shrink-0 text-[var(--focus-ring)]" strokeWidth={STROKE} />}
                      </button>
                    );
                  })}
                  <DrawerRow
                    quiet
                    onClick={() => {
                      onClose();
                      addAccount();
                    }}
                    icon={<UserPlus className="w-[18px] h-[18px]" strokeWidth={STROKE} />}
                    label="Add account"
                  />
                </div>
              )}
              <DrawerRow
                quiet
                active={inTrash}
                onClick={onGoTrash}
                icon={<Trash2 className="w-[18px] h-[18px]" strokeWidth={STROKE} />}
                label="Trash"
              />
              <DrawerRow
                quiet
                onClick={onOpenSettings}
                icon={<Settings className="w-[18px] h-[18px]" strokeWidth={STROKE} />}
                label="Settings & MCP"
              />
              <DrawerRow
                quiet
                onClick={onCycleTheme}
                icon={<ThemeIcon className="w-[18px] h-[18px]" strokeWidth={STROKE} />}
                label="Theme"
                trailing={themePref.charAt(0).toUpperCase() + themePref.slice(1)}
              />
              <DrawerRow
                quiet
                onClick={() => void update.check()}
                icon={
                  <RefreshCw
                    className={cn("w-[18px] h-[18px]", (update.status === "checking" || update.status === "updating") && "animate-spin")}
                    strokeWidth={STROKE}
                  />
                }
                label="Check for updates"
                trailing={updateStatusText(update.status)}
              />
              <DrawerRow
                quiet
                onClick={onLogout}
                icon={<LogOut className="w-[18px] h-[18px]" strokeWidth={STROKE} />}
                label={accountList.length > 1 && user ? `Sign out of ${displayName}` : "Sign out"}
              />
              {accountList.length > 1 && (
                <DrawerRow
                  quiet
                  onClick={() => {
                    onClose();
                    void signOutAll();
                  }}
                  icon={<LogOut className="w-[18px] h-[18px]" strokeWidth={STROKE} />}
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
            <Settings className="w-4 h-4" strokeWidth={STROKE} />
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
            <span className="truncate">{inTrash ? "Viewing Trash" : teamSummary || "Account & settings"}</span>
          </span>
        </span>
        <ChevronDown
          className={cn(
            "w-4 h-4 shrink-0 text-[var(--text-tertiary)] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            !expanded && "rotate-180"
          )}
          strokeWidth={STROKE}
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
  accessory,
  active = false,
  quiet = false,
  className,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  count?: number;
  trailing?: string;
  /** A control of its own beside the count (the Today pill): laid over the row, never inside its button. */
  accessory?: ReactNode;
  active?: boolean;
  /** Secondary rows (footer) read a step quieter than navigation. */
  quiet?: boolean;
  className?: string;
  onClick: () => void;
}) {
  if (accessory) {
    return (
      <div className="relative">
        <DrawerRow
          icon={icon}
          label={label}
          trailing={trailing}
          active={active}
          quiet={quiet}
          onClick={onClick}
          className="pr-[132px]"
        />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
          {accessory}
          {count !== undefined && count > 0 && (
            <span className="orbit-meta text-[var(--text-tertiary)] pointer-events-none">{count}</span>
          )}
        </span>
      </div>
    );
  }
  return (
    <button
      type="button"
      data-haptic
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      style={{ backgroundColor: active ? "var(--bg-active)" : undefined }}
      className={cn(
        "w-full h-11 flex items-center gap-3 px-3 rounded-[11px] orbit-nav-item text-left cursor-pointer active:bg-[var(--bg-active)] transition-colors duration-100",
        quiet ? "text-[var(--text-secondary)]" : "text-[var(--text-primary)]",
        className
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

/** The amber "<N> today" pill, sized for a finger (a 32px tall hit area around a compact pill). */
function DrawerTodayPill({ count, active, onClick }: { count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      data-haptic
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={`${count} today: open Today`}
      className="shrink-0 h-8 -my-1 flex items-center cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent]"
    >
      <span
        style={active ? TODAY_PILL_ACTIVE_STYLE : TODAY_PILL_STYLE}
        className="inline-flex items-center h-[22px] px-2 rounded-full text-[12.5px] leading-none font-medium tabular-nums whitespace-nowrap active:scale-[0.96] motion-reduce:active:scale-100 transition-transform duration-100"
      >
        {count} today
      </span>
    </button>
  );
}
