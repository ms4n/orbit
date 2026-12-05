import { useEffect, useRef, useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import { motion } from "motion/react";
import { ChevronRight, Pencil, Plus, Trash2 } from "../components/ui/Icon";
import { cn } from "../components/ui";
import { PANEL_TRANSITION } from "../lib/motion";

/** Drop ids for the two targets every project section exposes. */
export const SECTION_HEAD_PREFIX = "section-head:";
export const SECTION_END_PREFIX = "section-end:";

interface ProjectSectionHeaderProps {
  id: string;
  title: string;
  count: number;
  collapsed: boolean;
  /** False for the built-in "General" group, which can't be renamed or deleted. */
  editable: boolean;
  /** Colour dot before the name (category groups). */
  dotColor?: string;
  onToggle: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
}

/**
 * Header of a project section: click to fold it, double-click the name (or the
 * pencil) to rename, trash asks once more before deleting. Dropping a task on
 * the header moves it to the top of the section.
 */
export function ProjectSectionHeader({
  id,
  title,
  count,
  collapsed,
  editable,
  dotColor,
  onToggle,
  onRename,
  onDelete,
}: ProjectSectionHeaderProps) {
  const { setNodeRef, isOver } = useDroppable({ id: `${SECTION_HEAD_PREFIX}${id}` });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const confirmTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!editing) setDraft(title);
  }, [title, editing]);

  useEffect(() => {
    return () => {
      if (confirmTimer.current) window.clearTimeout(confirmTimer.current);
    };
  }, []);

  const commit = () => {
    const name = draft.trim();
    setEditing(false);
    if (name && name !== title) onRename(name);
    else setDraft(title);
  };

  const askDelete = () => {
    if (confirmingDelete) {
      if (confirmTimer.current) window.clearTimeout(confirmTimer.current);
      setConfirmingDelete(false);
      onDelete();
      return;
    }
    setConfirmingDelete(true);
    confirmTimer.current = window.setTimeout(() => setConfirmingDelete(false), 3000);
  };

  return (
    <div
      ref={setNodeRef}
      style={{ backgroundColor: isOver ? "var(--bg-hover)" : undefined }}
      className="group/section flex items-center gap-1.5 h-8 pl-1 pr-3 rounded-[8px] border-b border-[var(--border-hairline)] transition-colors"
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        aria-label={`${collapsed ? "Expand" : "Collapse"} ${title}`}
        className="inline-flex items-center justify-center w-6 h-6 rounded-[6px] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
      >
        <motion.span
          className="inline-flex"
          initial={false}
          animate={{ rotate: collapsed ? 0 : 90 }}
          transition={PANEL_TRANSITION}
        >
          <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.75} />
        </motion.span>
      </button>

      {dotColor && (
        <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
      )}
      {editing ? (
        <input
          autoFocus
          value={draft}
          maxLength={80}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commit();
            else if (e.key === "Escape") {
              setDraft(title);
              setEditing(false);
            }
          }}
          aria-label="Section name"
          className="flex-1 min-w-0 orbit-section-header bg-transparent text-[var(--text-primary)] outline-none"
        />
      ) : (
        <h2
          onClick={onToggle}
          onDoubleClick={() => editable && setEditing(true)}
          className="flex-1 min-w-0 truncate orbit-section-header cursor-pointer"
        >
          {title}
        </h2>
      )}

      {editable && !editing && (
        <div
          className={cn(
            "flex items-center gap-0.5 transition-opacity",
            confirmingDelete ? "opacity-100" : "opacity-0 group-hover/section:opacity-100 focus-within:opacity-100"
          )}
        >
          {!confirmingDelete && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              aria-label={`Rename ${title}`}
              title="Rename"
              className="inline-flex items-center justify-center w-6 h-6 rounded-[6px] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Pencil className="w-3 h-3" strokeWidth={1.75} />
            </button>
          )}
          <button
            type="button"
            onClick={askDelete}
            aria-label={confirmingDelete ? `Confirm delete ${title}` : `Delete ${title}`}
            title={confirmingDelete ? "Click again to delete. Tasks move to General" : "Delete section"}
            className={cn(
              "inline-flex items-center justify-center gap-1 h-6 rounded-[6px] cursor-pointer",
              confirmingDelete
                ? "px-2 text-[11px] font-medium text-white bg-[var(--p1-urgent)]"
                : "w-6 text-[var(--text-tertiary)] hover:text-[var(--p1-urgent)] hover:bg-[var(--bg-hover)]"
            )}
          >
            {confirmingDelete ? "Delete section" : <Trash2 className="w-3 h-3" strokeWidth={1.75} />}
          </button>
        </div>
      )}

      <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums w-5 text-right">{count}</span>
    </div>
  );
}

interface InlineAddTaskProps {
  onCreate: (title: string) => void;
  /** When set, the row is also a drop target with this id. */
  dropId?: string;
  className?: string;
}

/** Quiet "+ Add task" row that turns into an input; Enter adds, Esc closes. */
export function InlineAddTask({ onCreate, dropId, className }: InlineAddTaskProps) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const { setNodeRef, isOver } = useDroppable({
    id: dropId ?? "inline-add-task",
    disabled: !dropId,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ backgroundColor: isOver ? "var(--bg-hover)" : undefined }}
      className={cn("px-2.5 rounded-[8px] transition-colors", className)}
    >
      {adding ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) {
              onCreate(title.trim());
              setTitle("");
            }
          }}
          className="flex items-center gap-2.5 max-md:gap-3 py-1.5 max-md:min-h-11"
        >
          <span className="w-[18px] h-[18px] max-md:w-5 max-md:h-5 max-md:rounded-[6px] rounded-[5px] border-[1.5px] border-dashed border-[var(--border-strong)] shrink-0" />
          <input
            autoFocus
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setAdding(false);
                setTitle("");
              }
            }}
            onBlur={() => {
              if (!title.trim()) setAdding(false);
            }}
            placeholder="Task title… (Enter to add)"
            className="flex-1 bg-transparent orbit-task-title text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
          />
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex items-center gap-2 max-md:gap-3 py-1.5 max-md:min-h-11 max-md:w-full text-[13px] max-md:text-[15px] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5 max-md:w-[18px] max-md:h-[18px]" strokeWidth={1.75} /> Add task
        </button>
      )}
    </div>
  );
}
