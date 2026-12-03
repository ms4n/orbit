import { addDays, getLocalToday } from "@orbit/shared";
import { Input, SpotlightDialog } from "./ui";

interface ReschedulePopoverProps {
  open: boolean;
  onClose: () => void;
  onPickDate: (isoDate: string | null) => void;
}

export function ReschedulePopover({ open, onClose, onPickDate }: ReschedulePopoverProps) {
  const today = getLocalToday();
  const options: Array<{ label: string; value: string | null }> = [
    { label: "Today", value: today },
    { label: "Tomorrow", value: addDays(today, 1) },
    { label: "Next Week", value: addDays(today, 7) },
    { label: "No Date", value: null },
  ];

  return (
    <SpotlightDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Reschedule Task"
      className="max-w-[280px] p-2 space-y-1"
    >
      <div className="px-2.5 py-1 orbit-section-header uppercase text-[var(--text-tertiary)]">
        Reschedule Task
      </div>
      {options.map((opt) => (
        <button
          key={opt.label}
          type="button"
          onClick={() => {
            onPickDate(opt.value);
            onClose();
          }}
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-[7px] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <span>{opt.label}</span>
          <span className="orbit-meta text-[var(--text-tertiary)]">{opt.value ?? "—"}</span>
        </button>
      ))}
      <div className="pt-1.5 border-t border-[var(--border-hairline)]">
        <Input
          type="date"
          onChange={(e) => {
            if (e.target.value) {
              onPickDate(e.target.value);
              onClose();
            }
          }}
        />
      </div>
    </SpotlightDialog>
  );
}
