import { addDays, getLocalToday } from "@orbit/shared";
import { Input, SpotlightClose, SpotlightDialog } from "./ui";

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
      className="md:max-w-[280px] p-2 space-y-1 max-md:px-3 max-md:pt-0 max-md:pb-2"
    >
      <SpotlightClose>
        {(close) => (
          <>
            <div className="px-2.5 py-1 max-md:pb-2 orbit-section-header uppercase text-[var(--text-tertiary)]">
              Reschedule Task
            </div>
            {options.map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => {
                  onPickDate(opt.value);
                  close();
                }}
                className="w-full flex items-center justify-between px-2.5 py-1.5 max-md:px-3 max-md:min-h-12 rounded-[7px] max-md:rounded-[10px] text-[13px] max-md:text-[15px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation"
              >
                <span>{opt.label}</span>
                <span className="orbit-meta text-[var(--text-tertiary)] tabular-nums">{opt.value ?? ""}</span>
              </button>
            ))}
            <div className="pt-1.5 max-md:pt-2.5 max-md:mt-1 border-t border-[var(--border-hairline)]">
              <Input
                type="date"
                aria-label="Pick a date"
                className="max-md:h-11 max-md:rounded-[10px]"
                onChange={(e) => {
                  if (e.target.value) {
                    onPickDate(e.target.value);
                    close();
                  }
                }}
              />
            </div>
          </>
        )}
      </SpotlightClose>
    </SpotlightDialog>
  );
}
