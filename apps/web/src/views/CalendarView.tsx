import { useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "../components/ui/Icon";
import { formatLocalDate, type Task } from "@orbit/shared";
import { Button } from "../components/ui";

interface CalendarViewProps {
  tasks: Task[];
  todayIso: string;
  onSelectTask: (id: string) => void;
  onCreateOnDate: (iso: string) => void;
}

export function CalendarView({ tasks, todayIso, onSelectTask, onCreateOnDate }: CalendarViewProps) {
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const now = new Date();
  const isCurrentMonth = now.getFullYear() === year && now.getMonth() === month;

  const cells: Array<string | null> = [
    ...Array.from({ length: firstDay }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => formatLocalDate(new Date(year, month, i + 1))),
  ];
  // Pad the last week so the grid has no hole after the final day
  while (cells.length % 7 !== 0) cells.push(null);

  const byDate = new Map<string, Task[]>();
  for (const t of tasks) {
    const key = t.scheduledDate ?? t.deadline;
    if (!key) continue;
    const list = byDate.get(key) ?? [];
    list.push(t);
    byDate.set(key, list);
  }

  return (
    <div className="px-3 md:px-6 pb-12 max-w-[960px] mx-auto">
      {/* Quiet month toolbar: secondary to the view title above */}
      <div className="flex items-center justify-between mt-1 mb-4">
        <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
          {cursor.toLocaleString(undefined, { month: "long" })}{" "}
          <span className="font-normal text-[var(--text-tertiary)]">{year}</span>
        </h2>
        <div className="flex items-center gap-0.5 text-[var(--text-secondary)]">
          <Button
            size="icon"
            variant="ghost"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
            aria-label="Previous month"
          >
            <ChevronLeft className="w-4 h-4" strokeWidth={1.75} />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const d = new Date();
              setCursor(new Date(d.getFullYear(), d.getMonth(), 1));
            }}
            disabled={isCurrentMonth}
            className="px-2 text-[12.5px] disabled:opacity-40"
          >
            Today
          </Button>
          <Button
            size="icon"
            variant="ghost"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
            aria-label="Next month"
          >
            <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
          </Button>
        </div>
      </div>

      {/* Weekday labels sit above the grid, unboxed */}
      <div className="grid grid-cols-7 mb-1.5">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div key={d} className="px-2 max-md:px-1.5 text-[11px] font-medium text-[var(--text-tertiary)]">
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-px rounded-[10px] overflow-hidden border border-[var(--border-hairline)] bg-[var(--border-hairline)]">
        {cells.map((iso, idx) => {
          const dayTasks = iso ? byDate.get(iso) ?? [] : [];
          const isToday = iso === todayIso;
          return (
            <div
              key={idx}
              role={iso ? "button" : undefined}
              tabIndex={iso ? 0 : undefined}
              aria-label={iso ? `Add task on ${iso}` : undefined}
              onClick={iso ? () => onCreateOnDate(iso) : undefined}
              onKeyDown={
                iso
                  ? (e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onCreateOnDate(iso);
                      }
                    }
                  : undefined
              }
              className={[
                "group min-h-[92px] bg-[var(--bg-surface)] p-1.5 max-md:p-1 space-y-1 transition-colors duration-100",
                iso
                  ? "cursor-pointer hover:bg-[color-mix(in_srgb,var(--bg-surface)_96%,var(--text-primary))] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  : "",
              ].join(" ")}
            >
              {iso && (
                <div className="flex items-center justify-between">
                  <div
                    className={[
                      "text-[11px] font-medium tabular-nums inline-flex w-5 h-5 items-center justify-center rounded-full",
                      isToday ? "bg-[var(--accent-primary)] text-[var(--accent-contrast)]" : "text-[var(--text-tertiary)]",
                    ].join(" ")}
                  >
                    {Number(iso.slice(-2))}
                  </div>
                  <Plus
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-[var(--text-tertiary)] opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-100"
                    strokeWidth={1.75}
                  />
                </div>
              )}
              {dayTasks.slice(0, 3).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectTask(t.id);
                  }}
                  className="block w-full text-left truncate max-md:text-clip px-1.5 max-md:px-1 py-0.5 rounded-[4px] text-[11px] max-md:text-[10px] bg-[var(--accent-soft)] text-[var(--accent-primary)] hover:opacity-80 cursor-pointer"
                >
                  {t.title}
                </button>
              ))}
              {dayTasks.length > 3 && (
                <div className="text-[10px] text-[var(--text-tertiary)] px-1">
                  +{dayTasks.length - 3} more
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
