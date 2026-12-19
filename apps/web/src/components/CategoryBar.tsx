import { useState } from "react";
import type { Category } from "@orbit/shared";
import { cssColor } from "../lib/colors";
import { haptic } from "../lib/haptics";
import { UNCATEGORIZED } from "../hooks/useCategoryFilter";
import { Popover, PopoverContent, PopoverTrigger, cn } from "./ui";
import { Check, Loader2, Pencil, Plus, Sparkles, Trash2 } from "./ui/Icon";

interface CategoryBarProps {
  categories: Category[];
  /** Tasks in this view per category id (UNCATEGORIZED for none). */
  counts: Map<string, number>;
  total: number;
  /** Categories the view is filtered to; empty means all. */
  selected: Set<string>;
  onToggle: (id: string) => void;
  onClear: () => void;
  /** AI: suggest categories (none yet) or sort the uncategorized tasks. */
  onSortWithAI: () => void;
  sorting: boolean;
  /** Why the last AI sort failed, if it did. */
  sortError?: string | null;
  onCreate: (name: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}

const ICON_MD = { width: "var(--icon-md)", height: "var(--icon-md)" } as const;

const chip =
  "shrink-0 inline-flex items-center gap-1.5 h-7 max-md:h-8 px-2.5 rounded-full text-[12.5px] max-md:text-[13px] font-medium leading-none cursor-pointer transition-colors duration-150 select-none";

/**
 * Category filter for a task view: tap chips to show only those categories
 * (several at once is fine), "All" shows everything again. The sparkle sorts
 * tasks with AI, the pencil edits the list.
 */
export function CategoryBar({
  categories,
  counts,
  total,
  selected,
  onToggle,
  onClear,
  onSortWithAI,
  sorting,
  sortError,
  onCreate,
  onRename,
  onDelete,
}: CategoryBarProps) {
  const errorLine = sortError && !sorting && (
    <p role="alert" className="px-2 pt-1 orbit-meta text-[var(--p1-urgent)]">
      {sortError}
    </p>
  );
  const uncategorized = counts.get(UNCATEGORIZED) ?? 0;
  const hasCategories = categories.length > 0;
  const allOn = selected.size === 0;

  if (!hasCategories) {
    return (
      <div className="flex flex-wrap items-center gap-2 px-1">
        <button
          type="button"
          data-haptic
          disabled={sorting || total === 0}
          onClick={() => {
            haptic("light");
            onSortWithAI();
          }}
          className={cn(chip, "text-[var(--accent-primary)] bg-[color-mix(in_srgb,var(--accent-primary)_10%,transparent)] hover:bg-[color-mix(in_srgb,var(--accent-primary)_16%,transparent)] disabled:opacity-60 disabled:cursor-default")}
        >
          {sorting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
          {sorting ? "Sorting your tasks…" : "Sort into categories with AI"}
        </button>
        {errorLine}
      </div>
    );
  }

  return (
    <div>
    <div className="flex items-center gap-2 min-w-0">
      <div
        role="group"
        aria-label="Filter by category"
        className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <button
          type="button"
          data-haptic
          aria-pressed={allOn}
          onClick={() => {
            if (!allOn) haptic("light");
            onClear();
          }}
          className={cn(
            chip,
            allOn
              ? "bg-[var(--text-primary)] text-[var(--bg-canvas)]"
              : "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          )}
        >
          All
          <span className="tabular-nums opacity-60">{total}</span>
        </button>
        {categories.map((cat) => {
          const color = cssColor(cat.color);
          const on = selected.has(cat.id);
          // Categories with nothing in this view stay out of the way (unless picked).
          if (!on && !counts.get(cat.id)) return null;
          return (
            <button
              key={cat.id}
              type="button"
              data-haptic
              aria-pressed={on}
              onClick={() => {
                haptic("light");
                onToggle(cat.id);
              }}
              className={cn(chip, !on && "bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]")}
              style={on ? { color, backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)` } : undefined}
            >
              <span aria-hidden className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
              {cat.name}
              <span className="tabular-nums opacity-60">{counts.get(cat.id) ?? 0}</span>
            </button>
          );
        })}
        {uncategorized > 0 && (
          <button
            type="button"
            data-haptic
            aria-pressed={selected.has(UNCATEGORIZED)}
            onClick={() => {
              haptic("light");
              onToggle(UNCATEGORIZED);
            }}
            className={cn(
              chip,
              selected.has(UNCATEGORIZED)
                ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-strong)]"
                : "bg-[var(--bg-hover)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
            )}
          >
            Uncategorized
            <span className="tabular-nums opacity-60">{uncategorized}</span>
          </button>
        )}
      </div>

      {/* 36px icon buttons, flush with the header's right edge and its + above. */}
      <div className="shrink-0 flex items-center gap-0.5">
        {uncategorized > 0 && (
          <button
            type="button"
            data-haptic
            disabled={sorting}
            onClick={() => {
              haptic("light");
              onSortWithAI();
            }}
            title="Sort uncategorized tasks with AI"
            aria-label="Sort uncategorized tasks with AI"
            className="o2-icon-btn disabled:opacity-60 disabled:cursor-default"
            style={{ color: "var(--accent-primary)" }}
          >
            {sorting ? (
              <Loader2 className="animate-spin" style={ICON_MD} strokeWidth={1.75} />
            ) : (
              <Sparkles style={ICON_MD} strokeWidth={1.75} />
            )}
          </button>
        )}
        <CategoryEditor categories={categories} onCreate={onCreate} onRename={onRename} onDelete={onDelete} />
      </div>
    </div>
    {errorLine}
    </div>
  );
}

/** The pencil: rename, add and delete categories. */
function CategoryEditor({
  categories,
  onCreate,
  onRename,
  onDelete,
}: Pick<CategoryBarProps, "categories" | "onCreate" | "onRename" | "onDelete">) {
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    if (!categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) onCreate(name);
    setNewName("");
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setConfirmId(null);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          data-haptic
          title="Edit categories"
          aria-label="Edit categories"
          data-active={open ? "" : undefined}
          className="o2-icon-btn"
        >
          <Pencil style={ICON_MD} strokeWidth={1.75} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[260px] p-1.5">
        <p className="px-2 pt-1 pb-1.5 orbit-meta text-[var(--text-tertiary)]">Categories</p>
        <ul className="space-y-0.5">
          {categories.map((cat) => (
            <li key={cat.id} className="group flex items-center gap-2 h-8 pl-2 pr-1 rounded-[8px] hover:bg-[var(--bg-hover)]">
              <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cssColor(cat.color) }} />
              <input
                defaultValue={cat.name}
                maxLength={40}
                aria-label={`Rename ${cat.name}`}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    e.currentTarget.value = cat.name;
                    e.currentTarget.blur();
                  }
                }}
                onBlur={(e) => {
                  const name = e.currentTarget.value.trim();
                  if (name && name !== cat.name) onRename(cat.id, name);
                  else e.currentTarget.value = cat.name;
                }}
                className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--text-primary)] outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (confirmId === cat.id) {
                    onDelete(cat.id);
                    setConfirmId(null);
                  } else setConfirmId(cat.id);
                }}
                aria-label={confirmId === cat.id ? `Confirm deleting ${cat.name}` : `Delete ${cat.name}`}
                title={confirmId === cat.id ? "Click again to delete (its tasks stay, uncategorized)" : "Delete"}
                className={cn(
                  "h-6 inline-flex items-center justify-center rounded-[6px] cursor-pointer transition-opacity",
                  confirmId === cat.id
                    ? "px-2 text-[12px] font-medium text-white bg-[var(--palette-red)]"
                    : "w-6 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
                )}
              >
                {confirmId === cat.id ? "Delete" : <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
              </button>
            </li>
          ))}
        </ul>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
          className="mt-1 flex items-center gap-2 h-8 pl-2 pr-1 rounded-[8px] border-t border-[var(--border-hairline)]"
        >
          <Plus className="w-3.5 h-3.5 text-[var(--text-tertiary)] shrink-0" strokeWidth={1.75} />
          <input
            value={newName}
            maxLength={40}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder="New category"
            className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
          />
          {newName.trim() && (
            <button type="submit" aria-label="Add category" className="w-6 h-6 inline-flex items-center justify-center rounded-[6px] text-[var(--accent-primary)] hover:bg-[var(--bg-hover)] cursor-pointer">
              <Check className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
          )}
        </form>
      </PopoverContent>
    </Popover>
  );
}
