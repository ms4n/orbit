import { useState, type ReactNode } from "react";
import { AdaptiveMenu, MenuHeading, cn } from "./ui";
import { Check, ChevronDown, Copy, ExternalLink, Globe, Layers, Lock } from "./ui/Icon";
import { cssColor } from "../lib/colors";
import { haptic } from "../lib/haptics";
import { openExternal } from "../lib/desktop";
import { ALL_TEAMS, BOARD_MODE_LABELS } from "../lib/teams";
import type { TeamBoardMode } from "@orbit/shared";

/** One row of the switcher: an in-app team or a public team on /board. */
export interface SwitcherTeam {
  /** Its workspace key (the slug). */
  key: string;
  name: string;
  color: string;
  boardMode?: TeamBoardMode;
  /** Shown to other teams (read and comment) and on /board. */
  isPublic?: boolean;
  /** The viewer is in it. */
  mine?: boolean;
  /** Open items, shown quietly at the end. */
  count?: number;
}

const ICON_SM = { width: "var(--icon-sm)", height: "var(--icon-sm)" };
const ICON_MD = { width: "var(--icon-md)", height: "var(--icon-md)" };

/** The team's dot: its colour, or a ring for All teams. */
export function TeamDot({ color, className }: { color?: string | null; className?: string }) {
  return color ? (
    <span aria-hidden className={cn("w-2 h-2 rounded-full shrink-0", className)} style={{ backgroundColor: cssColor(color) }} />
  ) : (
    <span aria-hidden className={cn("w-2 h-2 rounded-full shrink-0 border-[1.5px] border-[var(--text-tertiary)]", className)} />
  );
}

/**
 * The header's "● Team v": the workspace on show, and a menu (a sheet on
 * phones) to switch. Own teams come first, then public workspaces of other
 * teams, then All teams; links to the public board sit at the bottom.
 */
export function TeamSwitcher({
  teams,
  active,
  onSelect,
  allLabel = "All teams",
  showAll = true,
  publicLink,
  heading,
}: {
  teams: SwitcherTeam[];
  /** A team key, or ALL_TEAMS. */
  active: string;
  onSelect: (key: string) => void;
  allLabel?: string;
  /** Offer the All teams row. */
  showAll?: boolean;
  /** The public board for what's on show, when there is one (copy and open). */
  publicLink?: string | null;
  /** Section title over the viewer's own teams (in the app), or none (on /board). */
  heading?: { mine: string; others: string };
}) {
  const [open, setOpen] = useState(false);
  const current = teams.find((t) => t.key === active);
  const name = current?.name ?? allLabel;
  const mine = heading ? teams.filter((t) => t.mine) : teams;
  const others = heading ? teams.filter((t) => !t.mine) : [];
  const pick = (key: string) => {
    haptic("light");
    setOpen(false);
    if (key !== active) onSelect(key);
  };

  const row = (t: SwitcherTeam) => (
    <button key={t.key} type="button" data-haptic aria-current={t.key === active ? "true" : undefined} className="o2-row" onClick={() => pick(t.key)}>
      <TeamDot color={t.color} />
      <span className="flex-1 min-w-0">
        <span className="block truncate font-medium">{t.name}</span>
        {t.boardMode && <span className="block truncate orbit-meta text-[var(--text-tertiary)]">{BOARD_MODE_LABELS[t.boardMode].hint}</span>}
      </span>
      {!t.mine && t.isPublic && heading && (
        <span className="shrink-0 inline-flex items-center h-5 px-1.5 rounded-full bg-[var(--bg-hover)] text-[10.5px] font-medium text-[var(--text-tertiary)]">
          Public
        </span>
      )}
      {heading && !t.mine && !t.isPublic && (
        <Lock className="text-[var(--text-tertiary)]" style={ICON_SM} strokeWidth={1.75} aria-label="Private" />
      )}
      {t.count !== undefined && t.count > 0 && <span className="shrink-0 orbit-meta tabular-nums text-[var(--text-tertiary)]">{t.count}</span>}
      {t.key === active && <Check className="text-[var(--focus-ring)]" style={ICON_MD} strokeWidth={1.75} />}
    </button>
  );

  return (
    <AdaptiveMenu
      open={open}
      onOpenChange={setOpen}
      label="Switch team"
      trigger={(toggle) => (
        <button
          type="button"
          data-haptic
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => {
            haptic("light");
            toggle();
          }}
          className="min-w-0 shrink h-[var(--ctrl-btn-h)] inline-flex items-center gap-2 pl-2 pr-1.5 rounded-[8px] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent]"
          title="Switch team"
        >
          {current ? <TeamDot color={current.color} /> : <Layers className="text-[var(--text-secondary)]" style={ICON_MD} strokeWidth={1.75} />}
          <span className="min-w-0 truncate text-[17px] md:text-[18px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">{name}</span>
          <ChevronDown className="text-[var(--text-tertiary)]" style={ICON_SM} strokeWidth={1.75} />
        </button>
      )}
    >
      {heading && mine.length > 0 && <MenuHeading>{heading.mine}</MenuHeading>}
      {mine.map(row)}
      {heading && others.length > 0 && <MenuHeading>{heading.others}</MenuHeading>}
      {others.map(row)}
      {showAll && (
        <>
          {(mine.length > 0 || others.length > 0) && <div className="my-1 h-px bg-[var(--border-hairline)]" />}
          <button type="button" data-haptic aria-current={active === ALL_TEAMS ? "true" : undefined} className="o2-row" onClick={() => pick(ALL_TEAMS)}>
            <Layers className="text-[var(--text-secondary)]" style={ICON_MD} strokeWidth={1.75} />
            <span className="flex-1 min-w-0 truncate font-medium">{allLabel}</span>
            {active === ALL_TEAMS && <Check className="text-[var(--focus-ring)]" style={ICON_MD} strokeWidth={1.75} />}
          </button>
        </>
      )}
      {publicLink && (
        <>
          <div className="my-1 h-px bg-[var(--border-hairline)]" />
          <PublicLinkRows url={publicLink} onDone={() => setOpen(false)} />
        </>
      )}
    </AdaptiveMenu>
  );
}

/** Copy public board link, and Open public board. */
export function PublicLinkRows({ url, onDone }: { url: string; onDone?: () => void }): ReactNode {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <button
        type="button"
        data-haptic
        className="o2-row text-[var(--text-secondary)]"
        onClick={async () => {
          haptic("light");
          await navigator.clipboard?.writeText(url).catch(() => {});
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? (
          <Check className="text-[var(--status-success)]" style={ICON_MD} strokeWidth={1.75} />
        ) : (
          <Copy style={ICON_MD} strokeWidth={1.75} />
        )}
        <span className="flex-1">{copied ? "Link copied" : "Copy public board link"}</span>
      </button>
      <button
        type="button"
        data-haptic
        className="o2-row text-[var(--text-secondary)]"
        onClick={() => {
          onDone?.();
          openExternal(url);
        }}
      >
        <ExternalLink style={ICON_MD} strokeWidth={1.75} />
        <span className="flex-1">Open public board</span>
        <Globe className="text-[var(--text-tertiary)]" style={ICON_SM} strokeWidth={1.75} />
      </button>
    </>
  );
}
