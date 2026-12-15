import { useCallback, useEffect, useState } from "react";
import { perAccountKey } from "../lib/account";

/** Stands for "no category" in a filter. */
export const UNCATEGORIZED = "none";

const storageKey = (viewKey: string) => perAccountKey(`orbit_category_filter:${viewKey}`);

function readStored(viewKey: string): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(viewKey)) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

/**
 * Which categories a view is filtered to (empty: all of them), remembered per
 * view, so the Inbox can stay focused on Work while Today shows everything.
 */
export function useCategoryFilter(viewKey: string) {
  const [selected, setSelected] = useState(() => readStored(viewKey));

  // Each view keeps its own filter.
  useEffect(() => setSelected(readStored(viewKey)), [viewKey]);

  const save = useCallback(
    (next: Set<string>) => {
      setSelected(next);
      try {
        localStorage.setItem(storageKey(viewKey), JSON.stringify(Array.from(next)));
      } catch {
        /* storage unavailable: keep the in-memory state */
      }
    },
    [viewKey]
  );

  const toggle = useCallback(
    (id: string) => {
      const next = new Set(selected);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      save(next);
    },
    [selected, save]
  );

  const clear = useCallback(() => save(new Set()), [save]);

  /** Whether a task with this category shows under the filter. */
  const matches = useCallback(
    (categoryId: string | null) => selected.size === 0 || selected.has(categoryId ?? UNCATEGORIZED),
    [selected]
  );

  return { selected, toggle, clear, matches };
}
