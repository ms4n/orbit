import { useRef, type ReactNode } from "react";
import * as Menu from "@radix-ui/react-context-menu";
import { addDays, type Category, type Project, type Task, type TaskPriority, type UpdateTaskInput } from "@orbit/shared";
import { cssColor } from "../lib/colors";
import { cn } from "./ui";
import { haptic } from "../lib/haptics";
import { Calendar, CalendarDays, Check, ChevronRight, Flag, Folder, Inbox, Sun, Tag, Trash2 } from "./ui/Icon";

interface TaskContextMenuProps {
  task: Task;
  projects: Project[];
  categories?: Category[];
  todayIso: string;
  onOpen: (id: string) => void;
  onComplete: (id: string) => void;
  onUpdate: (id: string, data: UpdateTaskInput) => void;
  onDelete: (id: string) => void;
  children: ReactNode;
}

const PRIORITIES: { value: TaskPriority; label: string; color: string }[] = [
  { value: 1, label: "Urgent", color: "var(--p1-urgent)" },
  { value: 2, label: "High", color: "var(--p2-high)" },
  { value: 3, label: "Normal", color: "var(--text-secondary)" },
  { value: 4, label: "Low", color: "var(--text-tertiary)" },
];

/** Menu classes are exported so the Design System page can show the same surface. */
export const CONTENT =
  "surface-z3 animate-spotlight-in z-50 min-w-[200px] rounded-[10px] p-1 text-[13px] text-[var(--text-primary)] focus:outline-none";
export const ITEM =
  "relative flex items-center gap-2 h-7 pl-2 pr-2 rounded-[6px] select-none cursor-default outline-none data-[highlighted]:bg-[var(--focus-ring)] data-[highlighted]:text-white data-[disabled]:opacity-40";
export const ICON = "w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)] [[data-highlighted]_&]:text-white";
/** A submenu's parent stays blue while its submenu is open, as on macOS. */
export const SUB_TRIGGER = `${ITEM} group/sub data-[state=open]:bg-[var(--focus-ring)] data-[state=open]:text-white`;
export const SUB_ICON = `${ICON} group-data-[state=open]/sub:text-white`;
export const SEPARATOR = "my-1 mx-2 h-px bg-[var(--border-hairline)]";
/** Destructive rows are red, and turn solid red when highlighted. */
export const DANGER_ITEM = cn(ITEM, "text-[var(--p1-urgent)] data-[highlighted]:bg-[var(--p1-urgent)]");

/**
 * Right-click (or Ctrl-click) menu for a task row, like a Finder context menu:
 * open, complete, schedule, set priority, move to a project, delete.
 */
export function TaskContextMenu({
  task,
  projects,
  categories = [],
  todayIso,
  onOpen,
  onComplete,
  onUpdate,
  onDelete,
  children,
}: TaskContextMenuProps) {
  const update = (data: Omit<UpdateTaskInput, "version">) =>
    onUpdate(task.id, { ...data, version: task.version } as UpdateTaskInput);

  const schedule = [
    { label: "Today", date: todayIso, icon: Sun },
    { label: "Tomorrow", date: addDays(todayIso, 1), icon: CalendarDays },
    { label: "Next week", date: addDays(todayIso, 7), icon: Calendar },
  ];

  const press = useLongPress();

  return (
    <Menu.Root>
      <Menu.Trigger asChild {...press}>
        <div>{children}</div>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className={CONTENT} collisionPadding={8}>
          <Menu.Item data-haptic className={ITEM} onSelect={() => onOpen(task.id)}>
            <span className="w-3.5 shrink-0" />
            Open
          </Menu.Item>
          <Menu.Item data-haptic className={ITEM} onSelect={() => onComplete(task.id)}>
            <Check className={ICON} strokeWidth={1.75} />
            Complete
          </Menu.Item>

          <Menu.Separator className={SEPARATOR} />

          {schedule.map(({ label, date, icon: Icon }) => (
            <Menu.Item key={label} data-haptic className={ITEM} onSelect={() => update({ scheduledDate: date })}>
              <Icon className={ICON} strokeWidth={1.75} />
              <span className="flex-1">{label}</span>
              {task.scheduledDate === date && <Check className={ICON} strokeWidth={2} />}
            </Menu.Item>
          ))}
          {task.scheduledDate && (
            <Menu.Item data-haptic className={ITEM} onSelect={() => update({ scheduledDate: null })}>
              <span className="w-3.5 shrink-0" />
              Remove date
            </Menu.Item>
          )}

          <Menu.Separator className={SEPARATOR} />

          <Menu.Sub>
            <Menu.SubTrigger data-haptic className={SUB_TRIGGER}>
              <Flag className={SUB_ICON} strokeWidth={1.75} />
              <span className="flex-1">Priority</span>
              <ChevronRight className={SUB_ICON} strokeWidth={1.75} />
            </Menu.SubTrigger>
            <Menu.Portal>
              <Menu.SubContent className={cn(CONTENT, "min-w-[160px]")} sideOffset={4} alignOffset={-4}>
                {PRIORITIES.map((p) => (
                  <Menu.Item key={p.value} data-haptic className={ITEM} onSelect={() => update({ priority: p.value })}>
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                    <span className="flex-1">
                      P{p.value} · {p.label}
                    </span>
                    {task.priority === p.value && <Check className={ICON} strokeWidth={2} />}
                  </Menu.Item>
                ))}
              </Menu.SubContent>
            </Menu.Portal>
          </Menu.Sub>

          <Menu.Sub>
            <Menu.SubTrigger data-haptic className={SUB_TRIGGER}>
              <Folder className={SUB_ICON} strokeWidth={1.75} />
              <span className="flex-1">Move to</span>
              <ChevronRight className={SUB_ICON} strokeWidth={1.75} />
            </Menu.SubTrigger>
            <Menu.Portal>
              <Menu.SubContent
                className={cn(CONTENT, "min-w-[180px] max-h-[300px] overflow-y-auto")}
                sideOffset={4}
                alignOffset={-4}
              >
                <Menu.Item
                  data-haptic className={ITEM}
                  onSelect={() => task.projectId && update({ projectId: null, sectionId: null })}
                >
                  <Inbox className={ICON} strokeWidth={1.75} />
                  <span className="flex-1">Inbox</span>
                  {!task.projectId && <Check className={ICON} strokeWidth={2} />}
                </Menu.Item>
                {projects.length > 0 && <Menu.Separator className={SEPARATOR} />}
                {projects.map((p) => (
                  <Menu.Item
                    key={p.id}
                    data-haptic className={ITEM}
                    onSelect={() => p.id !== task.projectId && update({ projectId: p.id, sectionId: null })}
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cssColor(p.color) }} />
                    <span className="flex-1 truncate">{p.name}</span>
                    {task.projectId === p.id && <Check className={ICON} strokeWidth={2} />}
                  </Menu.Item>
                ))}
              </Menu.SubContent>
            </Menu.Portal>
          </Menu.Sub>

          {categories.length > 0 && (
            <Menu.Sub>
              <Menu.SubTrigger data-haptic className={SUB_TRIGGER}>
                <Tag className={SUB_ICON} strokeWidth={1.75} />
                <span className="flex-1">Category</span>
                <ChevronRight className={SUB_ICON} strokeWidth={1.75} />
              </Menu.SubTrigger>
              <Menu.Portal>
                <Menu.SubContent
                  className={cn(CONTENT, "min-w-[180px] max-h-[300px] overflow-y-auto")}
                  sideOffset={4}
                  alignOffset={-4}
                >
                  {categories.map((c) => (
                    <Menu.Item
                      key={c.id}
                      data-haptic
                      className={ITEM}
                      onSelect={() => c.id !== task.categoryId && update({ categoryId: c.id })}
                    >
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cssColor(c.color) }} />
                      <span className="flex-1 truncate">{c.name}</span>
                      {task.categoryId === c.id && <Check className={ICON} strokeWidth={2} />}
                    </Menu.Item>
                  ))}
                  <Menu.Separator className={SEPARATOR} />
                  <Menu.Item
                    data-haptic
                    className={ITEM}
                    onSelect={() => task.categoryId && update({ categoryId: null })}
                  >
                    <span className="w-2 shrink-0" />
                    <span className="flex-1">None</span>
                    {!task.categoryId && <Check className={ICON} strokeWidth={2} />}
                  </Menu.Item>
                </Menu.SubContent>
              </Menu.Portal>
            </Menu.Sub>
          )}

          <Menu.Separator className={SEPARATOR} />

          <Menu.Item
            className={DANGER_ITEM}
            onSelect={() => onDelete(task.id)}
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
            Delete
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** How long a finger rests on a task before its menu opens (Radix waits 700ms). */
const LONG_PRESS_MS = 380;
/** A finger can drift this far and still count as holding still. */
const LONG_PRESS_SLOP = 10;

/**
 * A quicker touch long-press for the menu. When it fires it sends the row a
 * `contextmenu` event at the finger, which opens the Radix menu there, plays a
 * firm tick, and swallows the click that lifting the finger would otherwise
 * send (so the task doesn't open as well). Mouse right-click is untouched.
 */
function useLongPress() {
  const state = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  const firedAt = useRef(0);

  const clear = () => {
    if (state.current) window.clearTimeout(state.current.timer);
    state.current = null;
  };

  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse") return;
      clear();
      const target = e.currentTarget;
      const { clientX: x, clientY: y } = e;
      const timer = window.setTimeout(() => {
        state.current = null;
        firedAt.current = Date.now();
        haptic("medium");
        target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      }, LONG_PRESS_MS);
      state.current = { timer, x, y, fired: false };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const s = state.current;
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > LONG_PRESS_SLOP) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onClickCapture: (e: React.MouseEvent) => {
      // The lift after a long press is not a tap.
      if (Date.now() - firedAt.current < 800) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
  };
}
