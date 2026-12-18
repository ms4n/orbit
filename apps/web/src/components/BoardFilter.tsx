import { useEffect, useState } from "react";
import type { ReportProject, ReportType, ReportUser } from "@orbit/shared";
import { Switch } from "./ui/Switch";
import { AdaptiveMenu, MenuHeading, cn } from "./ui";
import { Check, Filter, HelpCircle, Layers, X } from "./ui/Icon";
import { perAccountKey } from "../lib/account";
import { cssColor } from "../lib/colors";
import { haptic } from "../lib/haptics";
import { TYPE_META } from "./reportTypeMeta";
import { initials } from "../views/ReportBoardView";

/** "none": items with no project. */
export const NO_PROJECT = "none";
/** The owner filter's value for the signed-in person. */
export const OWNER_ME = "me";

export interface BoardFilterState {
  /** One type, or every type the board shows. */
  type: ReportType | "all";
  /** Project ids (or NO_PROJECT); empty means every project. */
  projects: Set<string>;
  /** OWNER_ME, a person's email, or null for anyone. */
  owner: string | null;
  needsInfo: boolean;
  /** One row per project (a view option, not a filter). */
  grouped: boolean;
}

const EMPTY: BoardFilterState = { type: "all", projects: new Set(), owner: null, needsInfo: false, grouped: false };

/** A board's filter, remembered per account and per scope (a team workspace or a project). */
export function useBoardFilter(scope: string) {
  const key = perAccountKey(`orbit_board_filter:${scope}`);
  const read = (): BoardFilterState => {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<Omit<BoardFilterState, "projects">> & { projects?: string[] };
      return {
        type: raw.type === "bug" || raw.type === "feature" || raw.type === "task" ? raw.type : "all",
        projects: new Set(raw.projects ?? []),
        owner: typeof raw.owner === "string" ? raw.owner : null,
        needsInfo: !!raw.needsInfo,
        grouped: !!raw.grouped,
      };
    } catch {
      return { ...EMPTY, projects: new Set() };
    }
  };
  const [state, setState] = useState(read);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setState(read()), [key]);
  const save = (patch: Partial<BoardFilterState>) => {
    setState((cur) => {
      const next = { ...cur, ...patch };
      try {
        localStorage.setItem(key, JSON.stringify({ ...next, projects: [...next.projects] }));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  };
  const reset = () => save({ type: "all", projects: new Set(), owner: null, needsInfo: false });
  return { ...state, save, reset };
}

export type BoardFilter = ReturnType<typeof useBoardFilter>;

/** What the filter narrows to right now, given what the board can show. */
export function activeFilters(
  filter: BoardFilterState,
  { types, needsInfoCount }: { types: readonly ReportType[]; needsInfoCount: number }
) {
  const type = types.length > 1 && filter.type !== "all" && types.includes(filter.type) ? filter.type : null;
  // A remembered Needs info with nothing left to match lets go, so the board never looks empty for no reason.
  const needsInfo = filter.needsInfo && needsInfoCount > 0;
  const count = (type ? 1 : 0) + (filter.projects.size > 0 ? 1 : 0) + (filter.owner ? 1 : 0) + (needsInfo ? 1 : 0);
  return { type, needsInfo, count };
}

const ICON_SM = { width: "var(--icon-sm)", height: "var(--icon-sm)" };
const ICON_MD = { width: "var(--icon-md)", height: "var(--icon-md)" };

interface FilterOptions {
  filter: BoardFilter;
  /** The types this board shows; one type means no Type section at all. */
  types: readonly ReportType[];
  /** The board's projects (the team's own and the shared ones), with how many items each has. */
  projects: Array<{ project: ReportProject; count: number }>;
  noProjectCount: number;
  users: ReportUser[];
  me: string | undefined;
  needsInfoCount: number;
  /** A project workspace: no project section and no grouping. */
  lockedProject?: boolean;
}

/** The header's filter button: a funnel with the number of active filters, opening the filter sheet or popover. */
export function BoardFilterButton(props: FilterOptions) {
  const [open, setOpen] = useState(false);
  const { count } = activeFilters(props.filter, props);
  return (
    <AdaptiveMenu
      open={open}
      onOpenChange={setOpen}
      label="Filter"
      align="end"
      className="w-[320px] p-2"
      footer={
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            data-haptic
            className="o2-btn o2-btn-ghost disabled:opacity-40 disabled:cursor-default"
            disabled={count === 0}
            onClick={() => {
              haptic("light");
              props.filter.reset();
            }}
          >
            Reset
          </button>
          <button
            type="button"
            data-haptic
            className="o2-btn o2-btn-primary md:hidden"
            onClick={() => {
              haptic("light");
              setOpen(false);
            }}
          >
            Done
          </button>
        </div>
      }
      trigger={(toggle) => (
        <button
          type="button"
          data-haptic
          className="o2-icon-btn"
          aria-label={count > 0 ? `Filter, ${count} active` : "Filter"}
          aria-expanded={open}
          data-active={count > 0 || undefined}
          title="Filter"
          onClick={() => {
            haptic("light");
            toggle();
          }}
        >
          <Filter style={ICON_MD} strokeWidth={1.75} />
          {count > 0 && <span className="o2-badge">{count}</span>}
        </button>
      )}
    >
      <FilterPanel {...props} />
    </AdaptiveMenu>
  );
}

function FilterPanel({
  filter,
  types,
  projects,
  noProjectCount,
  users,
  me,
  needsInfoCount,
  lockedProject,
}: FilterOptions) {
  const { type, needsInfo } = activeFilters(filter, { types, needsInfoCount });
  const toggleProject = (id: string) => {
    haptic("light");
    const next = new Set(filter.projects);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    filter.save({ projects: next });
  };
  const setOwner = (owner: string | null) => {
    haptic("light");
    filter.save({ owner: filter.owner === owner ? null : owner });
  };
  const people = users.filter((u) => u.email !== me);

  return (
    <div className="space-y-1">
      {types.length > 1 && (
        <section>
          <MenuHeading>Type</MenuHeading>
          <div role="radiogroup" aria-label="Type" className="flex flex-wrap gap-1.5 px-2 md:px-1.5 pb-1">
            {(["all", ...types] as const).map((t) => {
              const on = t === "all" ? type === null : type === t;
              return (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-haptic
                  className="o2-chip"
                  onClick={() => {
                    haptic("light");
                    filter.save({ type: t });
                  }}
                >
                  {t !== "all" && (() => {
                    const Icon = TYPE_META[t].icon;
                    return <Icon style={{ ...ICON_SM, color: `var(--palette-${TYPE_META[t].tint})` }} strokeWidth={1.75} />;
                  })()}
                  {t === "all" ? "All" : TYPE_META[t].shortMany}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {!lockedProject && (projects.length > 0 || noProjectCount > 0) && (
        <section>
          <MenuHeading>Project</MenuHeading>
          <div className="max-h-[220px] overflow-y-auto overscroll-contain">
            {projects.map(({ project, count: n }) => {
              const on = filter.projects.has(project.id);
              return (
                <button key={project.id} type="button" role="menuitemcheckbox" aria-checked={on} data-haptic className="o2-row" onClick={() => toggleProject(project.id)}>
                  <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cssColor(project.color) }} />
                  <span className="flex-1 min-w-0 truncate">{project.name}</span>
                  <span className="orbit-meta tabular-nums text-[var(--text-tertiary)]">{n}</span>
                  <span className="w-4 shrink-0 inline-flex justify-center">{on && <Check className="text-[var(--focus-ring)]" style={ICON_MD} strokeWidth={1.75} />}</span>
                </button>
              );
            })}
            {noProjectCount > 0 && (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={filter.projects.has(NO_PROJECT)}
                data-haptic
                className="o2-row text-[var(--text-secondary)]"
                onClick={() => toggleProject(NO_PROJECT)}
              >
                <span aria-hidden className="w-2 h-2 rounded-full shrink-0 border-[1.5px] border-[var(--text-tertiary)]" />
                <span className="flex-1 min-w-0 truncate">No project</span>
                <span className="orbit-meta tabular-nums text-[var(--text-tertiary)]">{noProjectCount}</span>
                <span className="w-4 shrink-0 inline-flex justify-center">
                  {filter.projects.has(NO_PROJECT) && <Check className="text-[var(--focus-ring)]" style={ICON_MD} strokeWidth={1.75} />}
                </span>
              </button>
            )}
          </div>
        </section>
      )}

      <section>
        <MenuHeading>Owner</MenuHeading>
        <div className="max-h-[220px] overflow-y-auto overscroll-contain">
          {me && (
            <button type="button" role="menuitemradio" aria-checked={filter.owner === OWNER_ME} data-haptic className="o2-row" onClick={() => setOwner(OWNER_ME)}>
              <span className="w-6 h-6 shrink-0 inline-flex items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-primary)] text-[10px] font-semibold">
                {initials(me)}
              </span>
              <span className="flex-1 min-w-0 truncate font-medium">Assigned to me</span>
              <span className="w-4 shrink-0 inline-flex justify-center">
                {filter.owner === OWNER_ME && <Check className="text-[var(--focus-ring)]" style={ICON_MD} strokeWidth={1.75} />}
              </span>
            </button>
          )}
          {people.map((u) => {
            const on = filter.owner === u.email;
            return (
              <button key={u.email} type="button" role="menuitemradio" aria-checked={on} data-haptic className="o2-row" onClick={() => setOwner(u.email)}>
                <span className="w-6 h-6 shrink-0 inline-flex items-center justify-center rounded-full bg-[var(--bg-hover)] text-[var(--text-secondary)] text-[10px] font-semibold">
                  {initials(u)}
                </span>
                <span className="flex-1 min-w-0 truncate">{u.name || u.email.split("@")[0]}</span>
                <span className="w-4 shrink-0 inline-flex justify-center">{on && <Check className="text-[var(--focus-ring)]" style={ICON_MD} strokeWidth={1.75} />}</span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="my-1 h-px bg-[var(--border-hairline)]" />
      <button
        type="button"
        role="switch"
        aria-checked={needsInfo}
        data-haptic
        disabled={needsInfoCount === 0 && !filter.needsInfo}
        className="o2-row disabled:opacity-50 disabled:cursor-default"
        onClick={() => {
          haptic("light");
          filter.save({ needsInfo: !needsInfo });
        }}
      >
        <HelpCircle className="text-[var(--text-secondary)]" style={ICON_MD} strokeWidth={1.75} />
        <span className="flex-1">Needs info</span>
        <span className="orbit-meta tabular-nums text-[var(--text-tertiary)]">{needsInfoCount}</span>
        <Switch on={needsInfo} />
      </button>
      {!lockedProject && (
        <button
          type="button"
          role="switch"
          aria-checked={filter.grouped}
          data-haptic
          className="o2-row"
          title="One row per project. An item in several projects shows in each of their rows."
          onClick={() => {
            haptic("light");
            filter.save({ grouped: !filter.grouped });
          }}
        >
          <Layers className="text-[var(--text-secondary)]" style={ICON_MD} strokeWidth={1.75} />
          <span className="flex-1">Group by project</span>
          <Switch on={filter.grouped} />
        </button>
      )}
    </div>
  );
}


/**
 * Only while filtering: one compact line under the header naming what is
 * filtered, each chip taking its filter off, and Clear.
 */
export function ActiveFilterRow({
  filter,
  types,
  needsInfoCount,
  projects,
  users,
}: {
  filter: BoardFilter;
  types: readonly ReportType[];
  needsInfoCount: number;
  projects: ReportProject[];
  users: ReportUser[];
}) {
  const { type, needsInfo, count } = activeFilters(filter, { types, needsInfoCount });
  if (count === 0) return null;
  const picked = [...filter.projects];
  const projectLabel =
    picked.length === 1
      ? picked[0] === NO_PROJECT
        ? "No project"
        : projects.find((p) => p.id === picked[0])?.name ?? "1 project"
      : `${picked.length} projects`;
  const ownerLabel =
    filter.owner === OWNER_ME
      ? "Assigned to me"
      : filter.owner
        ? users.find((u) => u.email === filter.owner)?.name || filter.owner.split("@")[0]
        : null;
  const chip = (key: string, label: string, onClear: () => void) => (
    <button
      key={key}
      type="button"
      data-haptic
      aria-pressed
      aria-label={`Remove filter: ${label}`}
      className="o2-chip"
      onClick={() => {
        haptic("light");
        onClear();
      }}
    >
      <span className="max-w-[160px] truncate">{label}</span>
      <X style={ICON_SM} strokeWidth={1.75} />
    </button>
  );
  return (
    <div
      role="group"
      aria-label="Active filters"
      className="mt-1 -mx-4 md:-mx-1 h-9 flex items-center gap-1.5 overflow-x-auto overscroll-x-contain px-4 md:px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {type && chip("type", TYPE_META[type].shortMany, () => filter.save({ type: "all" }))}
      {picked.length > 0 && chip("projects", projectLabel, () => filter.save({ projects: new Set() }))}
      {ownerLabel && chip("owner", ownerLabel, () => filter.save({ owner: null }))}
      {needsInfo && chip("needs-info", "Needs info", () => filter.save({ needsInfo: false }))}
      <button
        type="button"
        data-haptic
        className="o2-chip border-transparent bg-transparent text-[var(--text-tertiary)]"
        onClick={() => {
          haptic("light");
          filter.reset();
        }}
      >
        Clear
      </button>
    </div>
  );
}
