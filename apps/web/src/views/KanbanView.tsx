import type { Task, TaskStatus } from "@orbit/shared";
import { Badge, Button, Checkbox } from "../components/ui";

interface KanbanViewProps {
  tasks: Task[];
  onSelectTask: (id: string) => void;
  onCompleteTask: (id: string) => void;
  onMoveStatus: (id: string, status: TaskStatus, version: number) => void;
}

export function KanbanView({
  tasks,
  onSelectTask,
  onCompleteTask,
  onMoveStatus,
}: KanbanViewProps) {
  const columns: Array<{ key: TaskStatus; label: string }> = [
    { key: "open", label: "Open" },
    { key: "waiting", label: "Waiting" },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4 px-4 md:px-6 pb-12 max-w-[960px] mx-auto">
      {columns.map((col) => {
        const items = tasks.filter((t) => t.status === col.key);
        return (
          <div
            key={col.key}
            className="rounded-[12px] p-3 bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2.5"
          >
            <div className="flex items-center justify-between px-1">
              <span className="orbit-section-header">{col.label}</span>
              <span className="orbit-meta text-[var(--text-tertiary)]">{items.length}</span>
            </div>

            <div className="space-y-2">
              {items.map((t) => (
                <div
                  key={t.id}
                  onClick={() => onSelectTask(t.id)}
                  className="rounded-[9px] p-3 bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] cursor-pointer space-y-2"
                >
                  <div className="flex items-start gap-2.5">
                    <Checkbox
                      checked={false}
                      priority={t.priority}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCompleteTask(t.id);
                      }}
                    />
                    <span className="orbit-task-title text-[var(--text-primary)]">{t.title}</span>
                  </div>
                  <div className="flex items-center justify-between pl-7">
                    <div className="flex gap-1.5">
                      <Badge tone={t.priority === 1 ? "urgent" : t.priority === 2 ? "high" : "neutral"}>
                        P{t.priority}
                      </Badge>
                      {t.scheduledDate && <Badge tone="neutral">{t.scheduledDate}</Badge>}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveStatus(t.id, col.key === "open" ? "waiting" : "open", t.version);
                      }}
                    >
                      Move to {col.key === "open" ? "Waiting" : "Open"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
