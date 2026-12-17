import type { ComponentProps } from "react";
import type { ReportProject, ReportType } from "@orbit/shared";
import { reportProjectIds } from "@orbit/shared";
import { AccountMenuButton } from "../components/AccountMenuButton";
import { Badge, Button, Segmented, StickyBlurHeader, TaskSheet, cn } from "../components/ui";
import { Globe, Lock, Pin, PinOff, Plus } from "../components/ui/Icon";
import { cssColor } from "../lib/colors";
import { haptic } from "../lib/haptics";
import { ReportBoardView } from "./ReportBoardView";

type BoardProps = ComponentProps<typeof ReportBoardView>;

interface ReportProjectWorkspaceViewProps
  extends Omit<BoardProps, "type" | "lockedProjectId" | "header" | "onCreate"> {
  projectId: string;
  /** The tab on show: its bug reports or its feature requests. */
  tab: ReportType;
  onTabChange: (tab: ReportType) => void;
  pinned: boolean;
  onTogglePin: () => void;
  /** + New: a report of the open tab's type, already tagged with this project. */
  onCreate: (type: ReportType) => void;
  onOpenAllProjects: () => void;
}

/** "Public" or "Private": whether the project's reports show on In the Works. */
export function VisibilityBadge({ project, className }: { project: ReportProject; className?: string }) {
  return project.isPublic ? (
    <Badge tone="accent" className={className} title="Its reports show on In the Works, the public board">
      <Globe className="w-3 h-3" strokeWidth={1.75} aria-hidden />
      Public
    </Badge>
  ) : (
    <Badge tone="neutral" className={className} title="Only people in Orbit see its reports">
      <Lock className="w-3 h-3" strokeWidth={1.75} aria-hidden />
      Private
    </Badge>
  );
}

/** Round pin toggle: a pinned project always stays in the sidebar's top five. */
export function PinToggle({ pinned, onToggle, name }: { pinned: boolean; onToggle: () => void; name: string }) {
  const Icon = pinned ? PinOff : Pin;
  return (
    <button
      type="button"
      data-haptic
      aria-pressed={pinned}
      onClick={() => {
        haptic("light");
        onToggle();
      }}
      title={pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}
      aria-label={pinned ? `Unpin ${name} from the sidebar` : `Pin ${name} to the sidebar`}
      className={cn(
        "w-8 h-8 max-md:w-10 max-md:h-10 shrink-0 inline-flex items-center justify-center rounded-full cursor-pointer touch-manipulation transition-colors duration-150",
        pinned
          ? "text-[var(--accent-primary)] bg-[var(--accent-soft)] hover:bg-[var(--bg-active)]"
          : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
      )}
    >
      <Icon className="w-4 h-4" strokeWidth={1.5} />
    </button>
  );
}

/**
 * One report project: its bug reports and feature requests on two tabs. The
 * board, cards, filters, drag and drop and the report sheet are the same
 * ReportBoardView every board uses, locked to this project.
 */
export function ReportProjectWorkspaceView({
  projectId,
  tab,
  onTabChange,
  pinned,
  onTogglePin,
  onCreate,
  onOpenAllProjects,
  ...board
}: ReportProjectWorkspaceViewProps) {
  const project = board.projects.find((p) => p.id === projectId);

  if (!project) {
    return (
      <TaskSheet>
        <StickyBlurHeader innerClassName="max-w-[1180px]">
          <div className="flex items-center gap-1 md:gap-2.5">
            <AccountMenuButton onOpenMenu={board.onOpenMobileMenu} />
            <h1 className="orbit-view-title truncate">Project</h1>
          </div>
        </StickyBlurHeader>
        <div className="py-14 text-center space-y-3">
          <p className="text-[14px] text-[var(--text-secondary)]">
            {board.loading ? "Loading…" : board.error ?? "This project no longer exists."}
          </p>
          {!board.loading && (
            <Button variant="subtle" size="sm" onClick={onOpenAllProjects}>
              All projects
            </Button>
          )}
        </div>
      </TaskSheet>
    );
  }

  let bugs = 0;
  let features = 0;
  for (const r of board.reports) {
    if (!reportProjectIds(r).includes(projectId)) continue;
    if (r.type === "bug") bugs += 1;
    else features += 1;
  }

  const header = (
    <>
      <div className="flex items-center justify-between gap-2 md:gap-3">
        <div className="min-w-0 flex items-center gap-1 md:gap-2.5">
          <AccountMenuButton onOpenMenu={board.onOpenMobileMenu} />
          <div className="min-w-0 flex items-center gap-2 md:gap-2.5">
            <span
              aria-hidden
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: cssColor(project.color) }}
            />
            <h1 className="orbit-view-title truncate">{project.name}</h1>
            <VisibilityBadge project={project} className="max-sm:hidden" />
          </div>
        </div>
        <div className="shrink-0 flex items-center gap-1.5">
          <PinToggle pinned={pinned} onToggle={onTogglePin} name={project.name} />
          <Button
            variant="primary"
            size="sm"
            data-haptic
            className="max-md:h-9 max-md:px-3.5 max-md:rounded-full max-md:text-[14px] touch-manipulation"
            onClick={() => {
              haptic("light");
              onCreate(tab);
            }}
            title={`New ${tab === "bug" ? "bug report" : "feature request"} in ${project.name}`}
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={2} />
            New
          </Button>
        </div>
      </div>
      <div className="mt-3 max-md:mt-3.5">
        <Segmented<ReportType>
          value={tab}
          onChange={onTabChange}
          label={`${project.name} reports`}
          options={[
            { value: "bug", label: "Bug Reports", count: bugs },
            { value: "feature", label: "Feature Requests", count: features },
          ]}
        />
      </div>
    </>
  );

  return <ReportBoardView {...board} type={tab} lockedProjectId={projectId} header={header} onCreate={() => onCreate(tab)} />;
}
