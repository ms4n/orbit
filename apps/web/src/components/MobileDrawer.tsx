import { Filter, Layers, Monitor, Moon, Plus, Settings, Sun, Trash2, X } from "./ui/Icon";
import type { Project, SavedView } from "@orbit/shared";
import type { ThemePreference } from "../hooks/useTheme";
import type { ActiveRoute } from "./Sidebar";
import { Button, FloatingPanel, ProjectDot } from "./ui";
import { cssColor, paletteVar } from "../lib/colors";

interface MobileDrawerProps {
  open: boolean;
  route: ActiveRoute;
  projects: Project[];
  savedViews: SavedView[];
  themePref: ThemePreference;
  onClose: () => void;
  onSelectRoute: (route: ActiveRoute) => void;
  onCycleTheme: () => void;
  onOpenSettings: () => void;
  onOpenViewBuilder: () => void;
}

export function MobileDrawer({
  open,
  route,
  projects,
  savedViews,
  themePref,
  onClose,
  onSelectRoute,
  onCycleTheme,
  onOpenSettings,
  onOpenViewBuilder,
}: MobileDrawerProps) {
  if (!open) return null;

  const go = (next: ActiveRoute) => {
    onSelectRoute(next);
    onClose();
  };

  return (
    <div
      className="md:hidden fixed inset-0 z-50 flex"
      style={{ backgroundColor: "var(--bg-scrim)" }}
      onClick={onClose}
    >
      <FloatingPanel
        className="w-[280px] max-w-[82vw] h-full rounded-r-[16px] p-4 justify-between"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-5 overflow-y-auto pt-[env(safe-area-inset-top,0px)]">
          <div className="flex items-center justify-between">
            <span className="text-[15px] font-semibold tracking-[-0.02em]">Orbit</span>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close menu">
              <X className="w-4 h-4" strokeWidth={1.5} />
            </Button>
          </div>

          <button
            type="button"
            onClick={() => go({ kind: "all" })}
            style={{ backgroundColor: route.kind === "all" ? "var(--bg-active)" : undefined }}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[8px] orbit-nav-item text-[var(--text-primary)]"
          >
            <Layers className="w-4 h-4" style={{ color: paletteVar("indigo") }} strokeWidth={1.5} />
            All
          </button>

          <div className="space-y-1">
            <div className="flex items-center justify-between px-2">
              <span className="orbit-section-header text-[var(--text-tertiary)]">Smart Views</span>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => {
                  onClose();
                  onOpenViewBuilder();
                }}
              >
                <Plus className="w-3.5 h-3.5" />
              </Button>
            </div>
            {savedViews.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => go({ kind: "saved-view", viewId: v.id })}
                style={{
                  backgroundColor:
                    route.kind === "saved-view" && route.viewId === v.id
                      ? "var(--bg-active)"
                      : undefined,
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[8px] orbit-nav-item text-[var(--text-primary)]"
              >
                <Filter className="w-3.5 h-3.5" style={{ color: cssColor(v.color) }} strokeWidth={1.5} />
                <span className="truncate">{v.name}</span>
              </button>
            ))}
          </div>

          <div className="space-y-1">
            <div className="px-2 orbit-section-header text-[var(--text-tertiary)]">Projects</div>
            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => go({ kind: "project", projectId: p.id })}
                style={{
                  backgroundColor:
                    route.kind === "project" && route.projectId === p.id
                      ? "var(--bg-active)"
                      : undefined,
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[8px] orbit-nav-item text-[var(--text-primary)]"
              >
                <ProjectDot color={p.color} />
                <span className="truncate">{p.name}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1 pt-3 border-t border-[var(--border-hairline)] pb-[env(safe-area-inset-bottom,0px)]">
          <button
            type="button"
            onClick={() => go({ kind: "trash" })}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[8px] text-[13px] text-[var(--text-secondary)]"
          >
            <Trash2 className="w-4 h-4" strokeWidth={1.5} /> Trash
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[8px] text-[13px] text-[var(--text-secondary)]"
          >
            <Settings className="w-4 h-4" strokeWidth={1.5} /> Settings &amp; MCP
          </button>
          <button
            type="button"
            onClick={onCycleTheme}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[8px] text-[13px] text-[var(--text-secondary)]"
          >
            {themePref === "dark" ? (
              <Moon className="w-4 h-4" strokeWidth={1.5} />
            ) : themePref === "light" ? (
              <Sun className="w-4 h-4" strokeWidth={1.5} />
            ) : (
              <Monitor className="w-4 h-4" strokeWidth={1.5} />
            )}
            Theme: {themePref.charAt(0).toUpperCase() + themePref.slice(1)}
          </button>
        </div>
      </FloatingPanel>
    </div>
  );
}
