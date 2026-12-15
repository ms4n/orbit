import { useEffect, useRef, useState } from "react";
import { REPORT_TYPE_LABELS, type ReportProject, type ReportType } from "@orbit/shared";
import { Button, Kbd, Popover, PopoverContent, PopoverTrigger, ProjectDot, SpotlightDialog } from "./ui";
import { Check, ChevronDown } from "./ui/Icon";
import { PublicToggle } from "./ReportPanel";
import { haptic } from "../lib/haptics";

interface NewReportDialogProps {
  type: ReportType | null;
  projects: ReportProject[];
  /** Resolves with the new report's id; the board then opens it. */
  onCreate: (input: {
    type: ReportType;
    title: string;
    body: string;
    project: string | null;
    hiddenFromPublic: boolean;
  }) => Promise<string>;
  onClose: () => void;
}

/** A quick way to file a report by hand, laid out like Quick Capture. */
export function NewReportDialog({ type, projects, onCreate, onClose }: NewReportDialogProps) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);
  /** Only matters in a public project: shown on In the Works or not. Starts private. */
  const [isPublic, setIsPublic] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!type) return;
    setTitle("");
    setBody("");
    setError(null);
    setSaving(false);
    setIsPublic(false);
  }, [type]);

  const project = projects.find((p) => p.id === projectId) ?? null;
  const submit = async () => {
    if (!type || !title.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onCreate({
        type,
        title: title.trim(),
        body: body.trim(),
        project: projectId,
        hiddenFromPublic: !(project?.isPublic && isPublic),
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save it. Try again.");
      setSaving(false);
    }
  };

  const label = type ? REPORT_TYPE_LABELS[type].one : "Report";
  return (
    <SpotlightDialog open={!!type} onOpenChange={(next) => !next && onClose()} title={`New ${label.toLowerCase()}`}>
      <div className="px-4 pt-4 pb-3 space-y-2 max-md:px-5 max-md:pt-5 max-md:space-y-3">
        <input
          ref={inputRef}
          autoFocus
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
          enterKeyHint="done"
          placeholder={type === "feature" ? "What should Orbit do?" : "What went wrong?"}
          className="w-full bg-transparent text-[15px] leading-[22px] max-md:text-[16px] max-md:leading-[24px] max-md:py-1 text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
        />
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void submit();
            }
          }}
          rows={4}
          placeholder="Details in markdown (optional). You can add screenshots after saving."
          className="w-full resize-none bg-transparent text-[13.5px] leading-[20px] max-md:text-[16px] max-md:leading-[23px] text-[var(--text-secondary)] placeholder:text-[var(--text-tertiary)] outline-none"
        />
        {error && (
          <p role="alert" className="orbit-meta text-[var(--p1-urgent)]">
            {error}
          </p>
        )}
      </div>

      <div
        className="flex items-center justify-between gap-3 px-4 py-2.5 max-md:px-4 max-md:py-3 orbit-meta text-[var(--text-secondary)]"
        style={{ borderTop: "1px solid var(--border-hairline)" }}
      >
        <div className="flex flex-1 items-center gap-3 max-md:gap-2 min-w-0">
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                title="Project"
                data-haptic
                // On a phone it takes the room the row has and truncates only when truly out of it.
                className="inline-flex items-center gap-1.5 min-w-0 max-w-[160px] max-md:max-w-[240px] px-2 py-1 max-md:px-3 max-md:h-9 max-md:text-[13.5px] max-md:rounded-full -ml-1 rounded-[7px] text-[12px] font-medium text-[var(--text-primary)] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation"
              >
                {project && <ProjectDot color={project.color} />}
                <span className="truncate">{project?.name ?? "No project"}</span>
                <ChevronDown className="w-3 h-3 text-[var(--text-tertiary)] shrink-0" strokeWidth={1.75} />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-[210px] max-md:w-[260px] max-w-[calc(100vw-2rem)] p-1 max-h-[280px] max-md:max-h-[min(360px,50dvh)] overflow-y-auto overscroll-contain">
              {[{ id: null as string | null, name: "No project", color: null as string | null }, ...projects].map((p) => (
                <button
                  key={p.id ?? "none"}
                  type="button"
                  onClick={() => {
                    haptic("light");
                    setProjectId(p.id);
                    setPickerOpen(false);
                    inputRef.current?.focus();
                  }}
                  className="w-full flex items-center gap-2 px-2 py-1.5 max-md:px-3 max-md:min-h-[42px] max-md:text-[14.5px] max-md:gap-2.5 rounded-[7px] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)] cursor-pointer touch-manipulation"
                >
                  {p.color ? <ProjectDot color={p.color} /> : <span className="w-2 h-2" />}
                  <span className="truncate flex-1 text-left">{p.name}</span>
                  {projectId === p.id && <Check className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={2} />}
                </button>
              ))}
            </PopoverContent>
          </Popover>
          {project?.isPublic && (
            <span className="shrink-0 inline-flex">
              <PublicToggle
                on={isPublic}
                onToggle={() => setIsPublic((on) => !on)}
                label="Show on In the Works"
                title={
                  isPublic
                    ? "Shown on In the Works, the public board. Click to keep it private."
                    : "Only Orbit users see it. Click to show it on In the Works."
                }
              />
            </span>
          )}
          <span className="max-md:hidden">
            <Kbd>↵</Kbd> Save
          </span>
        </div>
        <Button
          variant="primary"
          size="sm"
          className="shrink-0 max-md:h-9 max-md:px-4 max-md:text-[13.5px] max-md:rounded-full"
          onClick={() => void submit()}
          disabled={!title.trim() || saving}
        >
          Add {label}
        </Button>
      </div>
    </SpotlightDialog>
  );
}
