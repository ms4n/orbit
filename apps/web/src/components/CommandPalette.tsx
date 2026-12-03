import { useEffect, useState } from "react";
import { Command } from "cmdk";
import {
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Filter,
  Inbox,
  Layers,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  SunMedium,
  Trash2,
} from "./ui/Icon";
import type { Project, SavedView, Task } from "@orbit/shared";
import { api } from "../lib/api";
import { Badge, Kbd, ProjectDot, SpotlightDialog } from "./ui";
import type { ActiveRoute } from "./Sidebar";
import { cssColor } from "../lib/colors";

const GROUP_CLASS = [
  "[&:not(:first-child)]:mt-2",
  "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1.5",
  "[&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:tracking-[0.01em]",
  "[&_[cmdk-group-heading]]:text-[var(--text-tertiary)] [&_[cmdk-group-heading]]:select-none",
].join(" ");

const ITEM_CLASS =
  "flex items-center gap-3 h-9 px-2.5 rounded-[8px] text-[13.5px] font-normal tracking-[-0.005em] text-[var(--text-primary)] aria-selected:bg-[var(--bg-active)] cursor-pointer select-none";

const ICON_CLASS = "w-4 h-4 shrink-0 text-[var(--text-tertiary)]";

interface CommandPaletteProps {
  open: boolean;
  tasks: Task[];
  projects: Project[];
  savedViews: SavedView[];
  theme: "light" | "dark";
  onClose: () => void;
  onSelectRoute: (route: ActiveRoute) => void;
  onSelectTask: (id: string) => void;
  onQuickCapture: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenViewBuilder: () => void;
}

export function CommandPalette({
  open,
  tasks,
  projects,
  savedViews,
  theme,
  onClose,
  onSelectRoute,
  onSelectTask,
  onQuickCapture,
  onToggleTheme,
  onOpenSettings,
  onOpenViewBuilder,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [remoteResults, setRemoteResults] = useState<Task[]>([]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setRemoteResults([]);
      return;
    }
  }, [open]);

  // Debounced /api/v1/search fallback for completed/archived tasks
  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setRemoteResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.searchTasks(query.trim());
        const localIds = new Set(tasks.map((t) => t.id));
        setRemoteResults(res.tasks.filter((t) => !localIds.has(t.id)));
      } catch {
        // Offline or network error
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [open, query, tasks]);

  const run = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <SpotlightDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Command Palette"
    >
      <Command className="w-full" label="Command Palette">
        <div
          className="flex items-center gap-3 px-[18px] py-3"
          style={{ borderBottom: "1px solid var(--border-hairline)" }}
        >
          <Search className="w-4 h-4 text-[var(--text-tertiary)] shrink-0" strokeWidth={1.5} />
          <Command.Input
            value={query}
            onValueChange={setQuery}
            placeholder="Search tasks, projects, views, or run a command..."
            className="w-full bg-transparent text-[14.5px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
          />
          <Kbd>Esc</Kbd>
        </div>

        <Command.List className="max-h-[400px] overflow-y-auto px-2 pt-1 pb-2 scroll-py-2">
          <Command.Empty className="py-8 text-center text-[13px] text-[var(--text-tertiary)]">
            No matching tasks or commands.
          </Command.Empty>

          <Command.Group heading="Actions" className={GROUP_CLASS}>
            <Command.Item
              onSelect={() => run(onQuickCapture)}
              className={`${ITEM_CLASS} justify-between`}
            >
              <span className="flex items-center gap-3">
                <Plus className="w-4 h-4 shrink-0 text-[var(--accent-primary)]" strokeWidth={1.5} />
                New Task
              </span>
              <Kbd>N</Kbd>
            </Command.Item>
            <Command.Item
              onSelect={() => run(onOpenViewBuilder)}
              className={ITEM_CLASS}
            >
              <Filter className={ICON_CLASS} strokeWidth={1.5} />
              Create Custom Smart View
            </Command.Item>
            <Command.Item
              onSelect={() => run(onToggleTheme)}
              className={ITEM_CLASS}
            >
              {theme === "light" ? (
                <Moon className={ICON_CLASS} strokeWidth={1.5} />
              ) : (
                <Sun className={ICON_CLASS} strokeWidth={1.5} />
              )}
              Switch to {theme === "light" ? "Dark" : "Light"} Theme
            </Command.Item>
            <Command.Item
              onSelect={() => run(onOpenSettings)}
              className={ITEM_CLASS}
            >
              <Settings className={ICON_CLASS} strokeWidth={1.5} />
              Settings, MCP Tokens &amp; Export
            </Command.Item>
          </Command.Group>

          <Command.Group heading="Views & Projects" className={GROUP_CLASS}>
            {(
              [
                ["Inbox", "inbox", Inbox],
                ["Today", "today", SunMedium],
                ["Upcoming", "upcoming", Calendar],
                ["Waiting", "waiting", Clock],
                ["All", "all", Layers],
                ["Trash", "trash", Trash2],
              ] as const
            ).map(([label, kind, Icon]) => (
              <Command.Item
                key={kind}
                onSelect={() => run(() => onSelectRoute({ kind }))}
                className={ITEM_CLASS}
              >
                <Icon className={ICON_CLASS} strokeWidth={1.5} />
                {label}
              </Command.Item>
            ))}

            {projects.map((p) => (
              <Command.Item
                key={p.id}
                value={`project ${p.name}`}
                onSelect={() => run(() => onSelectRoute({ kind: "project", projectId: p.id }))}
                className={ITEM_CLASS}
              >
                <span className="w-4 h-4 shrink-0 flex items-center justify-center">
                  <ProjectDot color={p.color} />
                </span>
                {p.name}
              </Command.Item>
            ))}

            {savedViews.map((v) => (
              <Command.Item
                key={v.id}
                value={`view ${v.name}`}
                onSelect={() => run(() => onSelectRoute({ kind: "saved-view", viewId: v.id }))}
                className={ITEM_CLASS}
              >
                <Filter className="w-4 h-4 shrink-0" style={{ color: cssColor(v.color) }} strokeWidth={1.5} />
                {v.name}
              </Command.Item>
            ))}
          </Command.Group>

          <Command.Group heading="Tasks" className={GROUP_CLASS}>
            {tasks.slice(0, 30).map((t) => (
              <Command.Item
                key={t.id}
                value={`${t.title} ${t.description ?? ""}`}
                onSelect={() => run(() => onSelectTask(t.id))}
                className={`${ITEM_CLASS} justify-between`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Circle className={ICON_CLASS} strokeWidth={1.5} />
                  <span className="truncate">{t.title}</span>
                </span>
                {t.status === "waiting" && <Badge tone="waiting">Waiting</Badge>}
              </Command.Item>
            ))}
            {remoteResults.map((t) => (
              <Command.Item
                key={t.id}
                value={`${t.title} completed`}
                onSelect={() => run(() => onSelectTask(t.id))}
                className={`${ITEM_CLASS} justify-between !text-[var(--text-secondary)]`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <CheckCircle2 className={ICON_CLASS} strokeWidth={1.5} />
                  <span className="truncate">{t.title}</span>
                </span>
                <Badge tone="success">Completed</Badge>
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>
      </Command>
    </SpotlightDialog>
  );
}
