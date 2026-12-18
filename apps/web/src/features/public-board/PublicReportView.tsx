import { useEffect, useRef, useState } from "react";
import { REPORT_STATUS_LABELS, REPORT_TYPE_LABELS, type PublicReport } from "@orbit/shared";
import { Badge, Button, Popover, PopoverContent, PopoverTrigger, cn } from "../../components/ui";
import { Check, ChevronDown, Copy, Pin } from "../../components/ui/Icon";
import { MarkdownView } from "../../components/editor/MarkdownView";
import { ReportTimeline } from "../../components/ReportTimeline";
import { cssColor } from "../../lib/colors";
import { publicReportUrl } from "../../lib/reportsApi";
import { NeedsInfoPill, TargetChip } from "../../components/ReportSignals";
import { haptic } from "../../lib/haptics";
import {
  CommentJumpChip,
  NotesCommentsToggle,
  OVERVIEW_TAB,
  PublicReportComments,
  type ReportPaneMode,
} from "../../components/ReportComments";

/**
 * The read-only report a visitor sees, shared by the In the Works sheet and
 * the standalone page at /r/<number>.
 */

const PRIORITY_TONE = { urgent: "urgent", high: "high", medium: "neutral", low: "neutral" } as const;

// Same look as the tab dropdown in the report sheet (ReportPanel).
const pill =
  "h-6 max-md:h-9 pl-2 pr-1.5 max-md:pl-3 max-md:pr-2.5 inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12px] max-md:text-[13.5px] font-medium leading-none text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] active:bg-[var(--bg-hover)] max-md:active:scale-[0.97] transition-[color,background-color,border-color,transform] duration-150 cursor-pointer touch-manipulation select-none";
const option =
  "w-full flex items-center gap-2 px-2.5 py-1.5 max-md:px-3 max-md:min-h-[42px] max-md:gap-2.5 rounded-[8px] text-[13px] max-md:text-[14.5px] text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation";

const OVERVIEW = OVERVIEW_TAB;

interface PublicTab {
  id: string;
  title: string;
  body: string;
}

/**
 * The tabs a visitor can read: Overview (when the report has a body) and the
 * pages switched public, with the pinned one first.
 */
export function publicTabs(report: PublicReport): { tabs: PublicTab[]; pinnedId: string | null } {
  const pages = report.pages ?? [];
  const pinned = report.pinnedPageId ? pages.find((p) => p.id === report.pinnedPageId) : undefined;
  const overview: PublicTab[] = report.body.trim() ? [{ id: OVERVIEW, title: "Overview", body: report.body }] : [];
  const tabs = pinned ? [pinned, ...overview, ...pages.filter((p) => p !== pinned)] : [...overview, ...pages];
  return { tabs, pinnedId: pinned?.id ?? null };
}

/** Read-only tabs: a row on wide screens, one dropdown on phones. */
function PublicTabs({
  tabs,
  active,
  pinnedId,
  onSelect,
  dropdown,
}: {
  tabs: PublicTab[];
  active: PublicTab;
  pinnedId: string | null;
  onSelect: (id: string) => void;
  dropdown: boolean;
}) {
  const [open, setOpen] = useState(false);
  const pin = (t: PublicTab) =>
    t.id === pinnedId && <Pin className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} aria-label="Pinned" />;

  if (!dropdown) {
    return (
      <div role="tablist" aria-label="Pages" className="flex flex-wrap items-center gap-1.5">
        {tabs.map((t) => (
          <Button
            key={t.id}
            role="tab"
            aria-selected={t.id === active.id}
            size="sm"
            variant={t.id === active.id ? "subtle" : "ghost"}
            className="shrink-0 whitespace-nowrap max-w-[180px]"
            onClick={() => onSelect(t.id)}
          >
            {pin(t)}
            <span className="truncate">{t.title}</span>
          </Button>
        ))}
      </div>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-haptic aria-label={`Page: ${active.title}. Switch page`} className={cn(pill, "max-w-full")}>
          {pin(active)}
          <span className="min-w-0 max-w-[min(200px,calc(100vw-9rem))] truncate text-[var(--text-primary)]">{active.title}</span>
          <span className="tabular-nums text-[var(--text-tertiary)]">{tabs.length}</span>
          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[280px] max-w-[calc(100vw-2rem)] p-1.5">
        <div role="listbox" aria-label="Pages" className="max-h-[min(320px,50dvh)] overflow-y-auto overscroll-contain">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="option"
              aria-selected={t.id === active.id}
              className={cn(option, "h-10")}
              onClick={() => {
                onSelect(t.id);
                setOpen(false);
              }}
            >
              {pin(t)}
              <span className="flex-1 truncate text-[14px]">{t.title}</span>
              {t.id === active.id && <Check className="w-4 h-4 text-[var(--accent-primary)]" strokeWidth={1.75} />}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** "#24 · Bug report" */
export function PublicReportLabel({ report }: { report: PublicReport }) {
  return (
    <div className="min-w-0 flex items-center gap-1.5 text-[12px] max-md:text-[13px] text-[var(--text-tertiary)]">
      <span className="tabular-nums">#{report.number}</span>
      <span>·</span>
      <span className="truncate">{REPORT_TYPE_LABELS[report.type].one}</span>
    </div>
  );
}

/** Copies the report's /r/<number> link, with a check for a moment after. */
export function CopyLinkButton({ number, touch }: { number: number; touch?: boolean }) {
  const [copied, setCopied] = useState(false);
  const icon = touch ? "w-5 h-5" : "w-4 h-4";
  return (
    <Button
      variant="ghost"
      size={touch ? "touch" : "icon"}
      aria-label="Copy link"
      title={copied ? "Link copied" : "Copy link"}
      data-haptic
      className="touch-manipulation"
      onClick={async () => {
        haptic("light");
        try {
          await navigator.clipboard.writeText(publicReportUrl(number));
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        } catch {
          /* clipboard refused */
        }
      }}
    >
      {copied ? <Check className={icon} strokeWidth={1.75} /> : <Copy className={icon} strokeWidth={1.75} />}
    </Button>
  );
}

/** Title, badges, timeline, then the public tabs and the open one's markdown. */
export function PublicReportContent({
  report,
  tab,
  onTab,
  dropdown,
}: {
  report: PublicReport;
  /** The open tab's id, or null for the first (pinned) one. */
  tab: string | null;
  onTab: (id: string | null) => void;
  /** Phones: tabs in one dropdown. */
  dropdown: boolean;
}) {
  const { tabs, pinnedId } = publicTabs(report);
  const active = tabs.find((t) => t.id === tab) ?? tabs[0];
  const hasPages = (report.pages ?? []).length > 0;
  /** Phones: the open tab's text or its comments, one at a time so the text gets the whole height. */
  const [pane, setPane] = useState<ReportPaneMode>("notes");
  useEffect(() => setPane("notes"), [report.number]);
  const commentsRef = useRef<HTMLElement>(null);
  /** Comments follow the open tab: "overview" or a public page id. */
  const commentTab = hasPages && active ? active.id : OVERVIEW;
  const commentCount = report.commentCounts?.[commentTab] ?? 0;
  const showText = !dropdown || pane === "notes";
  const comments = (
    <PublicReportComments
      key={commentTab}
      report={report}
      tabKey={commentTab}
      compact={dropdown}
      sectionRef={dropdown ? undefined : commentsRef}
    />
  );
  return (
    <>
      <h2 className="text-[17px] max-md:text-[19px] leading-[1.35] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
        {report.title}
      </h2>
      {/* Wraps into neat rows on a 375px phone: each signal stays whole. */}
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5 min-w-0 orbit-meta text-[var(--text-tertiary)]">
        <Badge tone={report.status === "done" ? "success" : report.status === "in_progress" ? "accent" : "neutral"}>
          {REPORT_STATUS_LABELS[report.status]}
        </Badge>
        {report.priority && (
          <Badge tone={PRIORITY_TONE[report.priority]} className="capitalize">
            {report.priority}
          </Badge>
        )}
        {report.needsInfo && <NeedsInfoPill title="Engineering is waiting on more details from the reporter" />}
        {report.target?.trim() && <TargetChip target={report.target.trim()} />}
        {report.project && (
          <span className="inline-flex items-center gap-1 min-w-0 max-w-full">
            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: cssColor(report.project.color) }} />
            <span className="truncate">{report.project.name}</span>
          </span>
        )}
      </div>
      <ReportTimeline report={report} />
      {hasPages && active ? (
        <div className="pt-2.5 border-t border-[var(--border-hairline)] space-y-2">
          {/* One row: the tab picker, and beside it Notes | Comments on phones or a jump to the comments on wide screens. */}
          <div className={cn("flex justify-between gap-2", dropdown ? "items-center" : "items-start")}>
            <div className="min-w-0 flex-1">
              <PublicTabs
                tabs={tabs}
                active={active}
                pinnedId={pinnedId}
                onSelect={(id) => onTab(id === tabs[0]?.id ? null : id)}
                dropdown={dropdown}
              />
            </div>
            {dropdown ? (
              <NotesCommentsToggle value={pane} onChange={setPane} count={commentCount} />
            ) : (
              <CommentJumpChip count={commentCount} targetRef={commentsRef} />
            )}
          </div>
          {showText &&
            (active.body.trim() ? (
              <MarkdownView key={active.id} markdown={active.body} />
            ) : (
              <p className="pt-1 orbit-meta text-[var(--text-tertiary)]">Nothing written yet.</p>
            ))}
          {dropdown && pane === "comments" && comments}
        </div>
      ) : (
        <div className={cn("border-t border-[var(--border-hairline)]", dropdown ? "pt-2.5 space-y-2" : "pt-1")}>
          {/* Phones: no tabs to pick, so the switch sits alone at the right of the row. */}
          {dropdown && (
            <div className="flex items-center justify-end">
              <NotesCommentsToggle value={pane} onChange={setPane} count={commentCount} />
            </div>
          )}
          {showText &&
            (report.body.trim() ? (
              <MarkdownView markdown={report.body} />
            ) : (
              <p className={cn("orbit-meta text-[var(--text-tertiary)]", dropdown ? "pt-1" : "pt-3")}>No details.</p>
            ))}
          {dropdown && pane === "comments" && comments}
        </div>
      )}
      {/* Wide screens: this tab's comments under the text, past a hairline. */}
      {!dropdown && comments}
    </>
  );
}
