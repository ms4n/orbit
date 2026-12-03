import { useCallback, useEffect, useState } from "react";
import { perAccountKey } from "../lib/account";

/** Per account: it lists that account's section ids. */
const storageKey = () => perAccountKey("orbit_collapsed_sections");

function readStored(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey()) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

/** Which project sections are folded shut, remembered between visits. */
export function useCollapsedSections() {
  const [collapsed, setCollapsed] = useState(readStored);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(), JSON.stringify(Array.from(collapsed)));
    } catch {
      /* storage unavailable: keep the in-memory state */
    }
  }, [collapsed]);

  const toggle = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const isCollapsed = useCallback((id: string) => collapsed.has(id), [collapsed]);

  return { isCollapsed, toggle };
}
