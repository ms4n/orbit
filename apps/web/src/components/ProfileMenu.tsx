import { useState } from "react";
import { useAccounts } from "../hooks/useAccounts";
import { Popover, PopoverContent, PopoverTrigger, cn } from "./ui";
import { Check, HelpCircle, LogOut, RefreshCw, Settings, UserPlus } from "./ui/Icon";
import { updateStatusText, useAppUpdate } from "../lib/appUpdate";

export interface ProfileUser {
  email: string;
  name?: string;
  picture?: string;
}

function initials(user: ProfileUser) {
  const source = user.name?.trim() || user.email;
  const parts = source.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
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

const displayName = (user: ProfileUser) => user.name ?? user.email.split("@")[0];

/**
 * The account row at the foot of the sidebar: photo, name and email. Clicking
 * it opens a menu listing the accounts signed in on this browser (pick one to
 * switch), "Add account", settings, shortcuts and sign out. Double-clicking
 * the row switches straight to the next account.
 */
export function ProfileMenu({
  user,
  onOpenSettings,
  onOpenHelp,
}: {
  user: ProfileUser;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { accounts, switchTo, switchNext, addAccount, signOut, signOutAll } = useAccounts();
  const update = useAppUpdate();
  const list = accounts.length > 0 ? accounts : [user];
  const multiple = list.length > 1;
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Account: ${user.name ?? user.email}${multiple ? ". Double-click to switch account" : ""}`}
          title={multiple ? "Double-click to switch account" : undefined}
          onDoubleClick={() => {
            if (!multiple) return;
            setOpen(false);
            switchNext();
          }}
          className="flex-1 min-w-0 flex items-center gap-2 h-9 pl-1.5 pr-2 rounded-[8px] text-left hover:bg-[var(--bg-hover)] data-[state=open]:bg-[var(--bg-active)] transition-colors duration-150 cursor-pointer select-none"
        >
          <Avatar user={user} size={24} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-medium leading-[15px] text-[var(--text-primary)]">
              {displayName(user)}
            </span>
            <span className="block truncate text-[11px] leading-[14px] text-[var(--text-tertiary)]">{user.email}</span>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[244px] p-1.5" align="start" sideOffset={6}>
        <div role="group" aria-label="Accounts" className="space-y-px">
          {list.map((a) => {
            const active = a.email.toLowerCase() === user.email.toLowerCase();
            return (
              <button
                key={a.email}
                type="button"
                aria-current={active ? "true" : undefined}
                onClick={pick(() => {
                  if (!active) void switchTo(a.email);
                })}
                className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-[6px] text-left hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Avatar user={a} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium leading-[16px] text-[var(--text-primary)]">
                    {displayName(a)}
                  </span>
                  <span className="block truncate text-[11px] leading-[14px] text-[var(--text-tertiary)]">{a.email}</span>
                </span>
                {active && <Check className="w-3.5 h-3.5 shrink-0 text-[var(--focus-ring)]" strokeWidth={2} />}
              </button>
            );
          })}
        </div>
        <button type="button" className={cn(ITEM, "mt-0.5")} onClick={pick(addAccount)}>
          <UserPlus className="w-3.5 h-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} /> Add account
        </button>
        <div className="my-1 mx-1 h-px bg-[var(--border-hairline)]" />
        <button type="button" className={ITEM} onClick={pick(onOpenSettings)}>
          <Settings className="w-3.5 h-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} /> Settings &amp; MCP
        </button>
        <button type="button" className={ITEM} onClick={pick(onOpenHelp)}>
          <HelpCircle className="w-3.5 h-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} /> Keyboard shortcuts
        </button>
        {/* Stays open, so the result shows in the row. */}
        <button type="button" className={ITEM} onClick={() => void update.check()}>
          <RefreshCw
            className={cn("w-3.5 h-3.5 text-[var(--text-tertiary)]", (update.status === "checking" || update.status === "updating") && "animate-spin")}
            strokeWidth={1.6}
          />
          <span className="flex-1 text-left">Check for updates</span>
          <span className="text-[11px] text-[var(--text-tertiary)]">{updateStatusText(update.status)}</span>
        </button>
        <div className="my-1 mx-1 h-px bg-[var(--border-hairline)]" />
        <button type="button" className={cn(ITEM, "text-[var(--p1-urgent)]")} onClick={pick(() => void signOut())}>
          <LogOut className="w-3.5 h-3.5" strokeWidth={1.6} />
          <span className="truncate">{multiple ? `Sign out of ${displayName(user)}` : "Sign out"}</span>
        </button>
        {multiple && (
          <button type="button" className={cn(ITEM, "text-[var(--text-secondary)]")} onClick={pick(() => void signOutAll())}>
            <LogOut className="w-3.5 h-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} /> Sign out of all accounts
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
