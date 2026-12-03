import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger, cn } from "./ui";
import { HelpCircle, LogOut, Settings } from "./ui/Icon";

export interface ProfileUser {
  email: string;
  name?: string;
  picture?: string;
}

function initials(user: ProfileUser) {
  const source = user.name?.trim() || user.email;
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/** The Google photo, or the user's initials on a green disc when there is none. */
export function Avatar({ user, size = 24, className }: { user: ProfileUser; size?: number; className?: string }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4) };
  if (user.picture && !broken) {
    return (
      <img
        src={user.picture}
        alt=""
        // Google's photo host refuses requests that carry a referrer.
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        draggable={false}
        style={style}
        className={cn("rounded-full object-cover shrink-0 select-none", className)}
      />
    );
  }
  return (
    <span
      aria-hidden
      style={style}
      className={cn(
        "rounded-full shrink-0 inline-flex items-center justify-center font-semibold text-white bg-[linear-gradient(160deg,#a8d65a,#6fae2a)] select-none",
        className
      )}
    >
      {initials(user)}
    </span>
  );
}

const ITEM =
  "w-full flex items-center gap-2 h-7 px-2 rounded-[6px] text-[12.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer";

/**
 * The account row at the foot of the sidebar: photo, name and email. Clicking
 * it opens a small menu with settings, shortcuts and sign out.
 */
export function ProfileMenu({
  user,
  onOpenSettings,
  onOpenHelp,
  onLogout,
}: {
  user: ProfileUser;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Account: ${user.name ?? user.email}`}
          className="flex-1 min-w-0 flex items-center gap-2 h-9 pl-1.5 pr-2 rounded-[8px] text-left hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-active)] transition-colors duration-150 cursor-pointer"
        >
          <Avatar user={user} size={24} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-medium leading-[15px] text-[var(--text-primary)]">
              {user.name ?? user.email.split("@")[0]}
            </span>
            <span className="block truncate text-[11px] leading-[14px] text-[var(--text-tertiary)]">{user.email}</span>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[220px] p-1.5" align="start" sideOffset={6}>
        <div className="flex items-center gap-2.5 px-2 pt-1 pb-2">
          <Avatar user={user} size={32} />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
              {user.name ?? user.email.split("@")[0]}
            </div>
            <div className="truncate text-[11.5px] text-[var(--text-tertiary)]">{user.email}</div>
          </div>
        </div>
        <div className="my-1 mx-1 h-px bg-[var(--border-hairline)]" />
        <button type="button" className={ITEM} onClick={pick(onOpenSettings)}>
          <Settings className="w-3.5 h-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} /> Settings &amp; MCP
        </button>
        <button type="button" className={ITEM} onClick={pick(onOpenHelp)}>
          <HelpCircle className="w-3.5 h-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} /> Keyboard shortcuts
        </button>
        <div className="my-1 mx-1 h-px bg-[var(--border-hairline)]" />
        <button type="button" className={cn(ITEM, "text-[var(--p1-urgent)]")} onClick={pick(onLogout)}>
          <LogOut className="w-3.5 h-3.5" strokeWidth={1.6} /> Sign out
        </button>
      </PopoverContent>
    </Popover>
  );
}
