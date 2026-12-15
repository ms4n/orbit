import { useEffect, useRef } from "react";
import type { TaskPriority } from "@orbit/shared";

export type NavTarget = "inbox" | "today" | "upcoming" | "waiting" | "all";

interface ShortcutHandlers {
  disabled?: boolean;
  onQuickCapture: () => void;
  onCommandPalette: () => void;
  onToggleSidebar: () => void;
  onHelp: () => void;
  onUndo: () => void;
  onMoveFocus: (delta: 1 | -1) => void;
  onOpenInspector: () => void;
  onCompleteFocused: () => void;
  onRescheduleFocused: () => void;
  onCyclePriority: () => void;
  onSetPriority: (priority: TaskPriority) => void;
  onToggleWaiting: () => void;
  onToggleMultiSelect: () => void;
  onNavigate: (view: NavTarget) => void;
  onEscape: () => void;
}

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function isRichText(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && el.isContentEditable;
}

export function useKeyboardShortcuts(handlers: ShortcutHandlers) {
  const gPrefixRef = useRef<number | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;

      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === "k" || k === "f") {
          e.preventDefault();
          handlers.onCommandPalette();
          return;
        }
        // In the rich-text notes editor ⌘B means bold, so leave it alone there.
        if (k === "\\" || (k === "b" && !isRichText(e.target))) {
          e.preventDefault();
          handlers.onToggleSidebar();
          return;
        }
        if (k === "z" && !isEditableElement(e.target)) {
          e.preventDefault();
          handlers.onUndo();
          return;
        }
        return;
      }

      if (e.key === "Escape") {
        // Esc inside the notes editor just leaves the editor.
        if (isRichText(e.target)) {
          (e.target as HTMLElement).blur();
          return;
        }
        // Esc in a popover (label picker, format menu) closes only that popover.
        if (e.target instanceof Element && e.target.closest("[data-radix-popper-content-wrapper]")) return;
        // Esc in the assistant's typing box closes only that.
        if (e.target instanceof Element && e.target.closest("[data-voice-dock]")) return;
        handlers.onEscape();
        return;
      }

      if (handlers.disabled || isEditableElement(e.target) || e.altKey) return;

      if (e.key === "?") {
        e.preventDefault();
        handlers.onHelp();
        return;
      }

      const key = e.key.toLowerCase();

      if (gPrefixRef.current !== null && Date.now() - gPrefixRef.current < 800) {
        gPrefixRef.current = null;
        if (key === "i") { e.preventDefault(); handlers.onNavigate("inbox"); return; }
        if (key === "t") { e.preventDefault(); handlers.onNavigate("today"); return; }
        if (key === "u") { e.preventDefault(); handlers.onNavigate("upcoming"); return; }
        if (key === "w") { e.preventDefault(); handlers.onNavigate("waiting"); return; }
        if (key === "a") { e.preventDefault(); handlers.onNavigate("all"); return; }
      }

      if (key === "g") {
        gPrefixRef.current = Date.now();
        return;
      }

      switch (key) {
        case "n": e.preventDefault(); handlers.onQuickCapture(); break;
        case "j":
        case "arrowdown": e.preventDefault(); handlers.onMoveFocus(1); break;
        case "k":
        case "arrowup": e.preventDefault(); handlers.onMoveFocus(-1); break;
        case "enter":
        case "e": e.preventDefault(); handlers.onOpenInspector(); break;
        case " ": e.preventDefault(); handlers.onCompleteFocused(); break;
        case "d": e.preventDefault(); handlers.onRescheduleFocused(); break;
        case "p": e.preventDefault(); handlers.onCyclePriority(); break;
        case "1": e.preventDefault(); handlers.onSetPriority(1); break;
        case "2": e.preventDefault(); handlers.onSetPriority(2); break;
        case "3": e.preventDefault(); handlers.onSetPriority(3); break;
        case "4": e.preventDefault(); handlers.onSetPriority(4); break;
        case "w": e.preventDefault(); handlers.onToggleWaiting(); break;
        case "x": e.preventDefault(); handlers.onToggleMultiSelect(); break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handlers]);
}
