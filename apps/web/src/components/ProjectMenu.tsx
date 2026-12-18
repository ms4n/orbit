import { useEffect, useState, type ReactNode } from "react";
import { Check, Trash2 } from "./ui/Icon";
import type { Project } from "@orbit/shared";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/Popover";
import { PALETTE, paletteFor } from "../lib/colors";

interface ProjectMenuProps {
  project: Pick<Project, "name" | "color">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdate: (data: { name?: string; color?: string }) => void;
  onDelete: () => void;
  /** The trigger element (rendered via Radix `asChild`). */
  children: ReactNode;
  align?: "start" | "center" | "end";
  /** What deleting does, shown before confirming. */
  deleteNote?: string;
  /** What it is, for labels ("project" or "team"). */
  noun?: "project" | "team";
}

/** Rename, recolor or delete a project. */
export function ProjectMenu({
  project,
  open,
  onOpenChange,
  onUpdate,
  onDelete,
  children,
  align = "start",
  deleteNote = "Its tasks move to the Inbox.",
  noun = "project",
}: ProjectMenuProps) {
  const Noun = noun === "team" ? "Team" : "Project";
  const [name, setName] = useState(project.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const currentKey = paletteFor(project.color)?.key;

  useEffect(() => {
    if (open) {
      setName(project.name);
      setConfirmDelete(false);
    }
  }, [open, project.name]);

  const commitName = () => {
    const next = name.trim();
    if (next && next !== project.name) onUpdate({ name: next });
    else setName(project.name);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) commitName();
        onOpenChange(next);
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-[228px] space-y-2.5">
        <input
          value={name}
          maxLength={80}
          aria-label={`${Noun} name`}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitName();
              onOpenChange(false);
            }
          }}
          className="w-full px-2 py-1.5 rounded-[7px] bg-[var(--bg-surface)] border border-[var(--border-hairline)] focus:border-[var(--border-strong)] text-[13px] max-md:text-[13.5px] text-[var(--text-primary)] outline-none"
        />

        <div>
          <div className="px-0.5 pb-1.5 orbit-section-header text-[var(--text-tertiary)]">Color</div>
          <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label={`${Noun} color`}>
            {PALETTE.map((c) => {
              const selected = currentKey === c.key;
              return (
                <button
                  key={c.key}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={c.label}
                  title={c.label}
                  onClick={() => onUpdate({ color: c.light })}
                  className="relative w-full aspect-square rounded-full flex items-center justify-center cursor-pointer transition-transform hover:scale-110"
                  style={{
                    backgroundColor: `var(--palette-${c.key})`,
                    boxShadow: selected
                      ? `0 0 0 2px var(--bg-surface), 0 0 0 3.5px var(--palette-${c.key})`
                      : undefined,
                  }}
                >
                  {selected && <Check className="w-3 h-3 text-white" strokeWidth={3} />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-2 border-t border-[var(--border-hairline)]">
          {confirmDelete ? (
            <div className="space-y-1.5">
              <p className="px-1 orbit-meta text-[var(--text-secondary)]">
                Delete “{project.name}”? {deleteNote}
              </p>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="flex-1 px-2 py-1 rounded-[7px] text-[12.5px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenChange(false);
                    onDelete();
                  }}
                  className="flex-1 px-2 py-1 rounded-[7px] text-[12.5px] font-medium text-white cursor-pointer"
                  style={{ backgroundColor: "var(--p1-urgent)" }}
                >
                  Delete
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-[7px] text-[13px] text-[var(--p1-urgent)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} /> Delete {noun}
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
