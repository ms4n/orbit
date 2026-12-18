import { memo, useMemo, type ComponentProps } from "react";
import type { ReportProject, ReportType } from "@orbit/shared";
import { AccountMenuButton } from "../components/AccountMenuButton";
import { Badge, Button, StickyBlurHeader, TaskSheet, cn } from "../components/ui";
import { Globe, Lock, Pin, PinOff } from "../components/ui/Icon";
import { TeamDot } from "../components/TeamSwitcher";
import { cssColor } from "../lib/colors";
import { haptic } from "../lib/haptics";
import { ReportBoardView } from "./ReportBoardView";

type BoardProps = ComponentProps<typeof ReportBoardView>;

interface ReportProjectWorkspaceViewProps
  extends Omit<BoardProps, "types" | "lockedProjectId" | "title" | "actions" | "scope" | "projects"> {
  projectId: string;
  /** Every project the viewer can see. */
  projects: ReportProject[];
  /** The types its team works with (all three for a shared project). */
  types: readonly ReportType[];
  pinned: boolean;
  onTogglePin: () => void;
  onOpenAllProjects: () => void;
}

/** "Public" or "Private": whether the project's reports show on In the Works. */
export function VisibilityBadge({ project, className }: { project: ReportProject; className?: string }) {
  return project.isPublic ? (
    <Badge tone="accent" className={className} title="Its reports show on In the Works, the public board">
      <Globe style={{ width: "var(--icon-sm)", height: "var(--icon-sm)" }} strokeWidth={1.75} aria-hidden />
      Public
    </Badge>
  ) : (
    <Badge tone="neutral" className={className} title="Only people in Orbit see its reports">
      <Lock style={{ width: "var(--icon-sm)", height: "var(--icon-sm)" }} strokeWidth={1.75} aria-hidden />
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
        "w-[var(--ctrl-btn-h)] h-[var(--ctrl-btn-h)] shrink-0 inline-flex items-center justify-center rounded-[8px] cursor-pointer touch-manipulation transition-colors duration-150",
        pinned
          ? "text-[var(--accent-primary)] bg-[var(--accent-soft)] hover:bg-[var(--bg-active)]"
          : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
      )}
    >
      <Icon style={{ width: "var(--icon-md)", height: "var(--icon-md)" }} strokeWidth={1.75} />
    </button>
  );
}

/**
 * One report project: its items on the same Kanban every team board uses
 * (filters, drag and drop, the report sheet), locked to this project. The
 * header row is the project's name, its pin, Filter, Search and +.
 */
export const ReportProjectWorkspaceView = memo(function ReportProjectWorkspaceView({
  projectId,
  types,
  pinned,
  onTogglePin,
  onOpenAllProjects,
  ...board
}: ReportProjectWorkspaceViewProps) {
  const project = board.projects.find((p) => p.id === projectId);
  const singleProject = useMemo(() => (project ? [project] : []), [project]);

  if (!project) {
    return (
      <TaskSheet>
        <StickyBlurHeader innerClassName="max-w-[1180px]" className="pb-1.5 md:pb-3 md:pt-4">
          <div className="o2-header-row">
            <AccountMenuButton onOpenMenu={board.onOpenMobileMenu} />
            <h1 className="o2-header-title truncate pl-2">Project</h1>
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

  const team = project.teamId ? board.teams.find((t) => t.id === project.teamId) : undefined;
  const title = (
    <div className="min-w-0 flex items-center gap-2 pl-2">
      {/* Same 8px dot, gap and inset as the Board's team switcher, so the name never moves. */}
      <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cssColor(project.color) }} />
      <h1 className="min-w-0 truncate o2-header-title">{project.name}</h1>
      {team && (
        <span className="max-sm:hidden shrink-0 inline-flex items-center gap-1.5 orbit-meta text-[var(--text-tertiary)]" title={`Team: ${team.name}`}>
          <TeamDot color={team.color} className="w-1.5 h-1.5" />
          {team.name}
        </span>
      )}
      <VisibilityBadge project={project} className="max-sm:hidden" />
    </div>
  );

  return (
    <ReportBoardView
      {...board}
      allProjects={board.projects}
      projects={singleProject}
      types={types}
      scope={`project:${projectId}`}
      lockedProjectId={projectId}
      title={title}
      actions={<PinToggle pinned={pinned} onToggle={onTogglePin} name={project.name} />}
    />
  );
});
