import { memo, useMemo, type ComponentProps } from "react";
import type { ReportProject, ReportType } from "@orbit/shared";
import { AccountMenuButton } from "../components/AccountMenuButton";
import { Button, StickyBlurHeader, TaskSheet, VisibilityBadge, VisibilityIcon, cn } from "../components/ui";
import { Pin } from "../components/ui/Icon";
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

/**
 * Pin toggle: a pinned project always stays in the sidebar's top five.
 * `compact` is the 30px square used on project cards, beside the matching
 * visibility glyph; the default is the 36px header button.
 */
export function PinToggle({
  pinned,
  onToggle,
  name,
  compact = false,
}: {
  pinned: boolean;
  onToggle: () => void;
  name: string;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      data-haptic
      aria-pressed={pinned}
      onClick={(e) => {
        // On a card, pinning never opens the project underneath.
        e.stopPropagation();
        haptic("light");
        onToggle();
      }}
      title={pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}
      aria-label={pinned ? `Unpin ${name} from the sidebar` : `Pin ${name} to the sidebar`}
      className={cn(
        "relative shrink-0 inline-flex items-center justify-center cursor-pointer touch-manipulation [-webkit-tap-highlight-color:transparent] transition-colors duration-150",
        compact
          ? "w-[30px] h-[30px] rounded-[9px] after:absolute after:-inset-[7px] after:content-['']"
          : "w-[var(--ctrl-btn-h)] h-[var(--ctrl-btn-h)] rounded-[8px]",
        pinned
          ? "text-[var(--accent-primary)] bg-[color-mix(in_srgb,var(--text-primary)_14%,transparent)] hover:bg-[color-mix(in_srgb,var(--text-primary)_18%,transparent)]"
          : cn(
              "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]",
              compact && "bg-[color-mix(in_srgb,var(--text-primary)_5%,transparent)]"
            )
      )}
    >
      <Pin style={{ width: "var(--icon-md)", height: "var(--icon-md)" }} strokeWidth={pinned ? 2.1 : 1.75} />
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
      <VisibilityBadge
        isPublic={project.isPublic}
        className="max-sm:hidden"
        title={project.isPublic ? "Its reports show on In the Works, the public board" : "Only people in Orbit see its reports"}
      />
      <VisibilityIcon
        isPublic={project.isPublic}
        size="sm"
        className="sm:hidden"
        label={project.isPublic ? "Public project" : "Private project"}
      />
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
