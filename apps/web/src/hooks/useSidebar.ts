import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

const STORAGE_KEY = "orbit_sidebar_collapsed";

export interface SidebarState {
  collapsed: boolean;
  toggle: () => void;
}

export const SidebarContext = createContext<SidebarState>({ collapsed: false, toggle: () => {} });

export const useSidebar = () => useContext(SidebarContext);

/** Desktop sidebar collapse state, remembered between visits. */
export function useSidebarState(): SidebarState {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, String(collapsed));
    } catch {}
  }, [collapsed]);

  const toggle = useCallback(() => setCollapsed((c) => !c), []);
  return useMemo(() => ({ collapsed, toggle }), [collapsed, toggle]);
}
