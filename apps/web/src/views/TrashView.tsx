import { useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "../components/ui/Icon";
import { MenuGlyph } from "../components/ui/ViewIcons";
import type { Task } from "@orbit/shared";
import { api } from "../lib/api";
import { Button, StickyBlurHeader, TaskSheet } from "../components/ui";

export function TrashView({
  onRestored,
  onOpenMobileMenu,
}: {
  onRestored: () => void;
  onOpenMobileMenu?: () => void;
}) {
  const [items, setItems] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.listTasks({ view: "trash" });
      setItems(res.tasks);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <TaskSheet>
      <StickyBlurHeader>
        <div className="flex items-center gap-1 md:gap-0">
          <Button
            variant="ghost"
            size="touch"
            onClick={onOpenMobileMenu}
            className="md:hidden -ml-2"
            aria-label="Open menu"
          >
            <MenuGlyph className="w-[22px] h-[22px]" strokeWidth={1.8} />
          </Button>
          <div className="flex items-baseline gap-2.5">
            <h1 className="orbit-view-title">Trash</h1>
            <span className="text-[15px] md:text-[16px] font-medium text-[var(--text-tertiary)] tabular-nums">
              {items.length}
            </span>
          </div>
        </div>
      </StickyBlurHeader>

      <div className="max-w-[760px] mx-auto px-4 md:px-6 space-y-2">
        {loading ? (
          <p className="orbit-meta text-[var(--text-tertiary)]">Loading deleted tasks…</p>
        ) : items.length === 0 ? (
          <p className="py-14 text-center text-[14px] text-[var(--text-tertiary)]">Trash is empty.</p>
        ) : (
          items.map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between gap-3 px-3 py-2.5 max-md:min-h-[52px] rounded-[9px] max-md:rounded-[12px] border border-[var(--border-hairline)]"
            >
              <span className="orbit-task-title text-[var(--text-secondary)] line-through truncate">
                {t.title}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  size="sm"
                  variant="subtle"
                  onClick={async () => {
                    await api.restoreTask(t.id);
                    setItems((prev) => prev.filter((x) => x.id !== t.id));
                    onRestored();
                  }}
                >
                  <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} /> Restore
                </Button>
                <Button
                  size="icon"
                  variant="danger"
                  onClick={async () => {
                    await api.permanentlyDeleteTask(t.id);
                    setItems((prev) => prev.filter((x) => x.id !== t.id));
                  }}
                  aria-label="Delete permanently"
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    </TaskSheet>
  );
}
