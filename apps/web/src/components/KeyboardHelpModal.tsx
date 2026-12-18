import { Kbd, SpotlightDialog } from "./ui";

const GROUPS: Array<{ title: string; items: Array<[string[], string]> }> = [
  {
    title: "Capture & Search",
    items: [
      [["N"], "Quick Capture"],
      [["⌘", "K"], "Command Palette"],
      [["⌘", "F"], "Global Search"],
      [["⌘", "B"], "Show / hide sidebar"],
      [["V"], "Speak a command (V again to send)"],
      [["/"], "Type a command"],
      [["?"], "Keyboard Shortcuts"],
    ],
  },
  {
    title: "Navigation",
    items: [
      [["J", "K"], "Move task focus"],
      [["G", "I"], "Go to Inbox"],
      [["G", "T"], "Go to Today"],
      [["G", "U"], "Go to Upcoming"],
      [["G", "W"], "Go to Waiting"],
      [["G", "A"], "Go to All"],
    ],
  },
  {
    title: "Task Actions",
    items: [
      [["Space"], "Complete focused task"],
      [["Enter"], "Open details"],
      [["D"], "Quick reschedule"],
      [["1–4"], "Set priority P1–P4"],
      [["W"], "Toggle Waiting status"],
      [["X"], "Toggle multi-select"],
      [["⌘", "Z"], "Undo last action"],
    ],
  },
];

export function KeyboardHelpModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <SpotlightDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Keyboard Shortcuts"
      className="max-w-[520px] p-5 max-md:pt-1 space-y-4"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em]">Keyboard Shortcuts</h2>
        <span className="max-md:hidden">
          <Kbd>Esc</Kbd>
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        {GROUPS.map((g) => (
          <div key={g.title} className="space-y-2">
            <div className="orbit-section-header text-[var(--text-tertiary)]">{g.title}</div>
            <div className="space-y-1.5">
              {g.items.map(([keys, label]) => (
                <div key={label} className="flex items-center justify-between text-[12.5px]">
                  <span className="text-[var(--text-secondary)]">{label}</span>
                  <span className="flex items-center gap-1">
                    {keys.map((k) => (
                      <Kbd key={k}>{k}</Kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SpotlightDialog>
  );
}
