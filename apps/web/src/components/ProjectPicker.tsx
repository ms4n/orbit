import { useState } from "react";
import type { Project } from "@orbit/shared";
import { cssColor } from "../lib/colors";
import { Popover, PopoverContent, PopoverTrigger, cn } from "./ui";
import { Check, ChevronDown, Inbox } from "./ui/Icon";
import { haptic } from "../lib/haptics";

interface ProjectPickerProps {
  projectId: string | null;
  projects: Project[];
  onChange: (projectId: string | null) => void;
}

/** A compact pill showing the task's project; click to move it to another one. */
export function ProjectPicker({ projectId, projects, onChange }: ProjectPickerProps) {
  const [open, setOpen] = useState(false);
  const current = projects.find((p) => p.id === projectId) ?? null;

  const options: { id: string | null; name: string; color?: string }[] = [
    { id: null, name: "Inbox" },
    ...projects.map((p) => ({ id: p.id, name: p.name, color: p.color })),
  ];

  const pick = (id: string | null) => {
    setOpen(false);
    if (id !== projectId) {
      haptic("light");
      onChange(id);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-haptic
          title="Move to project"
          aria-label={`Project: ${current?.name ?? "Inbox"}. Move to another project`}
          className="max-w-[160px] h-6 max-md:h-8 pl-2 pr-1.5 max-md:pl-2.5 max-md:pr-2 inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12px] max-md:text-[13px] font-medium leading-none text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors duration-150 cursor-pointer"
        >
          {current ? (
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cssColor(current.color) }} />
          ) : (
            <Inbox className="w-3 h-3 shrink-0" strokeWidth={1.75} />
          )}
          <span className="truncate">{current?.name ?? "Inbox"}</span>
          <ChevronDown className="w-3 h-3 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[200px] p-1.5" align="end">
        <div className="max-h-[260px] overflow-y-auto" role="listbox" aria-label="Projects">
          {options.map((o) => {
            const selected = o.id === (projectId ?? null);
            return (
              <button
                key={o.id ?? "inbox"}
                type="button"
                role="option"
                data-haptic
                aria-selected={selected}
                onClick={() => pick(o.id)}
                className={cn(
                  "w-full flex items-center gap-2 px-2 h-7 rounded-[6px] text-[12.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                )}
              >
                {o.color ? (
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cssColor(o.color) }} />
                ) : (
                  <Inbox className="w-3 h-3 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} />
                )}
                <span className="flex-1 text-left truncate">{o.name}</span>
                {selected && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={2} />}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
