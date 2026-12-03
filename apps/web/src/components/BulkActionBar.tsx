import { Calendar, Folder, Trash2, X } from "./ui/Icon";
import { addDays, getLocalToday, type Project, type TaskPriority } from "@orbit/shared";
import { Button } from "./ui";

interface BulkActionBarProps {
  selectedIds: string[];
  projects: Project[];
  onClear: () => void;
  onBulkReschedule: (date: string | null) => void;
  onBulkMoveProject: (projectId: string | null) => void;
  onBulkPriority: (priority: TaskPriority) => void;
  onBulkDelete: () => void;
}

export function BulkActionBar({
  selectedIds,
  projects,
  onClear,
  onBulkReschedule,
  onBulkMoveProject,
  onBulkPriority,
  onBulkDelete,
}: BulkActionBarProps) {
  if (selectedIds.length === 0) return null;
  const today = getLocalToday();

  return (
    <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+86px)] md:bottom-5 left-1/2 -translate-x-1/2 z-40">
      <div className="surface-z3 animate-spotlight-in rounded-full px-3 py-1.5 flex items-center gap-2 text-[12px]">
        <span className="font-semibold text-[var(--accent-primary)] tabular-nums pl-1">
          {selectedIds.length} selected
        </span>

        <span className="h-4 w-px bg-[var(--border-strong)]" />

        <Button size="sm" variant="ghost" onClick={() => onBulkReschedule(today)}>
          <Calendar className="w-3.5 h-3.5" strokeWidth={1.5} /> Today
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onBulkReschedule(addDays(today, 1))}>
          Tomorrow
        </Button>

        <select
          aria-label="Bulk move project"
          defaultValue=""
          onChange={(e) => {
            if (e.target.value === "__none__") onBulkMoveProject(null);
            else if (e.target.value) onBulkMoveProject(e.target.value);
            e.target.value = "";
          }}
          className="bg-transparent text-[12px] text-[var(--text-secondary)] outline-none cursor-pointer"
        >
          <option value="" disabled>Move…</option>
          <option value="__none__">Inbox</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>

        <select
          aria-label="Bulk set priority"
          defaultValue=""
          onChange={(e) => {
            if (e.target.value) onBulkPriority(Number(e.target.value) as TaskPriority);
            e.target.value = "";
          }}
          className="bg-transparent text-[12px] text-[var(--text-secondary)] outline-none cursor-pointer"
        >
          <option value="" disabled>Priority…</option>
          <option value="1">P1</option>
          <option value="2">P2</option>
          <option value="3">P3</option>
          <option value="4">P4</option>
        </select>

        <Button size="icon" variant="danger" onClick={onBulkDelete} aria-label="Delete selected">
          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
        </Button>
        <Button size="icon" variant="ghost" onClick={onClear} aria-label="Clear selection">
          <X className="w-3.5 h-3.5" strokeWidth={1.5} />
        </Button>
      </div>
    </div>
  );
}
