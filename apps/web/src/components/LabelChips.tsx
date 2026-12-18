import { useState } from "react";
import type { Label } from "@orbit/shared";
import { cssColor } from "../lib/colors";
import { Popover, PopoverContent, PopoverTrigger, cn } from "./ui";
import { Check, Plus, X } from "./ui/Icon";
import { haptic } from "../lib/haptics";

interface LabelChipsProps {
  /** Labels on this task. */
  labels: Label[];
  /** Every label, for the picker. */
  allLabels: Label[];
  onChange: (labelIds: string[]) => void;
  onCreateLabel: (name: string) => Promise<Label>;
}

const chipBase =
  "inline-flex items-center h-6 max-md:h-8 rounded-full text-[12px] max-md:text-[13px] font-medium leading-none transition-colors duration-150";

/**
 * A task's labels as pills right under its title, with a "+" pill that always
 * stays at the end to add another (pick one or type a new name).
 */
export function LabelChips({ labels, allLabels, onChange, onCreateLabel }: LabelChipsProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const attached = new Set(labels.map((l) => l.id));

  const clean = query.trim().replace(/^@/, "");
  const matches = allLabels.filter((l) => l.name.toLowerCase().includes(clean.toLowerCase()));
  const exact = allLabels.find((l) => l.name.toLowerCase() === clean.toLowerCase());

  const toggle = (id: string) => {
    haptic("light");
    const next = new Set(attached);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(Array.from(next));
  };

  const submit = async () => {
    if (!clean) return;
    if (exact) {
      if (!attached.has(exact.id)) toggle(exact.id);
    } else {
      const created = await onCreateLabel(clean);
      onChange([...attached, created.id]);
    }
    setQuery("");
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Labels" role="group">
      {labels.map((lbl) => {
        const color = cssColor(lbl.color);
        return (
          <span
            key={lbl.id}
            className={cn(chipBase, "group pl-2.5 pr-1 gap-0.5")}
            style={{ color, backgroundColor: `color-mix(in srgb, ${color} 13%, transparent)` }}
          >
            {lbl.name}
            <button
              type="button"
              data-haptic
              onClick={() => toggle(lbl.id)}
              aria-label={`Remove label ${lbl.name}`}
              className="w-4 h-4 inline-flex items-center justify-center rounded-full opacity-45 hover:opacity-100 group-hover:opacity-80 focus-visible:opacity-100 hover:bg-[color-mix(in_srgb,currentColor_15%,transparent)] cursor-pointer"
            >
              <X className="w-2.5 h-2.5" strokeWidth={2} />
            </button>
          </span>
        );
      })}

      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setQuery("");
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            data-haptic
            aria-label="Add label"
            title="Add label"
            className={cn(
              chipBase,
              "gap-1 border border-dashed border-[var(--border-strong)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:border-[var(--text-tertiary)] cursor-pointer",
              // Phones: the same solid pill as the project picker beside it.
              "max-md:border-solid max-md:border-[var(--border-hairline)] max-md:bg-[var(--bg-surface)] max-md:text-[var(--text-secondary)]",
              labels.length === 0 ? "pl-2 pr-2.5 max-md:pl-2.5 max-md:pr-3" : "w-6 max-md:w-8 justify-center"
            )}
          >
            <Plus className="w-3 h-3" strokeWidth={2} />
            {labels.length === 0 && "Label"}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-[220px] p-1.5" align="start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find or create a label…"
              aria-label="Label name"
              className="w-full h-7 px-2 mb-1 rounded-[6px] bg-[var(--bg-hover)] text-[12.5px] max-md:h-9 max-md:text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
            />
          </form>
          <div className="max-h-[220px] overflow-y-auto">
            {matches.map((lbl) => (
              <button
                key={lbl.id}
                type="button"
                data-haptic
                onClick={() => toggle(lbl.id)}
                className="w-full flex items-center gap-2 px-2 h-7 rounded-[6px] text-[12.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cssColor(lbl.color) }} />
                <span className="flex-1 text-left truncate">{lbl.name}</span>
                {attached.has(lbl.id) && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)]" strokeWidth={2} />}
              </button>
            ))}
            {clean && !exact && (
              <button
                type="button"
                data-haptic
                onClick={() => void submit()}
                className="w-full flex items-center gap-2 px-2 h-7 rounded-[6px] text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Plus className="w-3 h-3" strokeWidth={2} />
                <span className="truncate">Create “{clean}”</span>
              </button>
            )}
            {!clean && matches.length === 0 && (
              <p className="px-2 py-1.5 text-[12px] text-[var(--text-tertiary)]">Type a name to create a label.</p>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
