import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Check, ChevronDown, Inbox, X } from "./ui/Icon";
import {
  getLocalToday,
  parseLocalDate,
  parseQuickCapture,
  type CreateTaskInput,
  type Label,
  type Project,
} from "@orbit/shared";
import { Badge, Button, Kbd, ProjectDot, SpotlightDialog } from "./ui";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/Popover";
import { paletteVar } from "../lib/colors";
import { useMediaQuery } from "../hooks/useMediaQuery";

interface QuickCaptureModalProps {
  open: boolean;
  projects: Project[];
  labels: Label[];
  defaultProjectId?: string | null;
  defaultScheduledDate?: string | null;
  onClose: () => void;
  onCreate: (input: CreateTaskInput) => void;
  /**
   * Draw just the card, with no dialog or scrim around it: the desktop app's
   * floating quick-add window is the dialog. Escape closes it.
   */
  bare?: boolean;
}

export function QuickCaptureModal({
  open,
  projects,
  labels,
  defaultProjectId,
  defaultScheduledDate,
  onClose,
  onCreate,
  bare = false,
}: QuickCaptureModalProps) {
  const [raw, setRaw] = useState("");
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [justAdded, setJustAdded] = useState(false);
  const [pickedProjectId, setPickedProjectId] = useState<string | null>(defaultProjectId ?? null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const todayIso = getLocalToday();

  useEffect(() => {
    if (open) {
      setRaw("");
      setDismissedIds(new Set());
      setJustAdded(false);
      setPickedProjectId(defaultProjectId ?? null);
      setPickerOpen(false);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const parsed = useMemo(
    () => parseQuickCapture(raw, { todayIso, dismissedTokenIds: dismissedIds }),
    [raw, todayIso, dismissedIds]
  );

  const matchedProject = useMemo(() => {
    if (!parsed.projectQuery) return null;
    // Autocomplete inserts "My Project" as "#My-Project", so compare with hyphens.
    const norm = (v: string) => v.toLowerCase().replace(/[\s_]+/g, "-");
    const q = norm(parsed.projectQuery);
    return (
      projects.find((p) => norm(p.name) === q) ??
      projects.find((p) => norm(p.name).startsWith(q)) ??
      null
    );
  }, [parsed.projectQuery, projects]);

  // A typed #project wins over the picker; otherwise the picker (defaults to the current project).
  const effectiveProject =
    matchedProject ?? (pickedProjectId ? projects.find((p) => p.id === pickedProjectId) ?? null : null);

  const pickProject = (id: string | null) => {
    setPickedProjectId(id);
    setPickerOpen(false);
    // Drop a typed #project token so the pick isn't overridden by it.
    const tok = parsed.tokens.find((t) => t.kind === "project");
    if (tok && matchedProject) {
      setRaw(`${raw.slice(0, tok.start)}${raw.slice(tok.end)}`.replace(/\s{2,}/g, " ").trimStart());
    }
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  // Quiet inline Tab-autocomplete for trailing #project or @label token
  const autocomplete = useMemo(() => {
    const projMatch = raw.match(/(?:^|\s)#([a-zA-Z0-9_-]*)$/);
    if (projMatch) {
      const q = (projMatch[1] ?? "").toLowerCase();
      const items = projects
        .filter((p) => p.name.toLowerCase().includes(q))
        .slice(0, 4)
        .map((p) => ({
          kind: "project" as const,
          label: p.name,
          insert: `#${p.name.replace(/\s+/g, "-")}`,
          color: p.color,
        }));
      return items.length > 0 ? { prefix: `#${projMatch[1] ?? ""}`, items } : null;
    }

    const lblMatch = raw.match(/(?:^|\s)@([a-zA-Z0-9_-]*)$/);
    if (lblMatch) {
      const q = (lblMatch[1] ?? "").toLowerCase();
      const items = labels
        .filter((l) => l.name.toLowerCase().includes(q))
        .slice(0, 4)
        .map((l) => ({
          kind: "label" as const,
          label: l.name,
          insert: `@${l.name}`,
          color: l.color,
        }));
      return items.length > 0 ? { prefix: `@${lblMatch[1] ?? ""}`, items } : null;
    }
    return null;
  }, [raw, projects, labels]);

  const applyAutocomplete = (insert: string) => {
    if (!autocomplete) return;
    const idx = raw.lastIndexOf(autocomplete.prefix);
    if (idx === -1) return;
    setRaw(`${raw.slice(0, idx)}${insert} `);
    inputRef.current?.focus();
  };

  const submit = (keepOpen: boolean) => {
    const title = parsed.title.trim();
    if (!title) return;

    onCreate({
      title,
      status: parsed.status,
      priority: parsed.priority ?? 3,
      projectId: effectiveProject?.id ?? null,
      scheduledDate: parsed.scheduledDate ?? defaultScheduledDate ?? null,
      deadline: parsed.deadline ?? null,
      estimatedMinutes: parsed.estimatedMinutes ?? null,
      labelNames: parsed.labelNames,
    });

    if (keepOpen) {
      setRaw("");
      setDismissedIds(new Set());
      setJustAdded(true);
      window.setTimeout(() => setJustAdded(false), 1400);
      inputRef.current?.focus();
    } else {
      onClose();
    }
  };

  const body = (
    <>
      {/* Phones: the field scrolls and the footer stays pinned above the keyboard. */}
      <div className="px-4 pt-4 pb-3 max-md:px-5 max-md:pt-1 max-md:min-h-0 max-md:overflow-y-auto max-md:overscroll-contain">
        <input
          ref={inputRef}
          type="text"
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Tab" && autocomplete && autocomplete.items[0]) {
              e.preventDefault();
              applyAutocomplete(autocomplete.items[0].insert);
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              submit(e.metaKey || e.ctrlKey);
            }
            if (e.key === "Escape" && bare && !pickerOpen) {
              e.preventDefault();
              onClose();
            }
          }}
          enterKeyHint="done"
          // The full token hint does not fit a phone; the suggestions below cover it.
          placeholder={isDesktop ? "New task... (#project, @label, p1–p4, tom, due:fri, 15m, !waiting)" : "New task…  #project  @label  p1  tom"}
          className="w-full bg-transparent text-[15px] leading-[22px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
        />

        {/* Date picked from the calendar (typed dates like "fri" take over) */}
        {defaultScheduledDate && !parsed.scheduledDate && defaultScheduledDate !== todayIso && (
          <div className="mt-2.5 inline-flex items-center gap-1.5 orbit-meta text-[var(--text-secondary)]">
            <CalendarDays className="w-3.5 h-3.5 text-[var(--text-tertiary)]" strokeWidth={1.5} />
            {parseLocalDate(defaultScheduledDate).toLocaleDateString(undefined, {
              weekday: "short",
              month: "short",
              day: "numeric",
            })}
          </div>
        )}

        {/* Quiet Tab-autocomplete suggestions */}
        {autocomplete && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {autocomplete.items.map((item, idx) => (
              <button
                key={item.insert}
                type="button"
                onClick={() => applyAutocomplete(item.insert)}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] text-[12px] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] text-[var(--text-primary)] cursor-pointer"
              >
                <ProjectDot color={item.color} />
                <span>{item.label}</span>
                {idx === 0 && <Kbd className="ml-0.5">Tab</Kbd>}
              </button>
            ))}
          </div>
        )}

        {/* Parsed inline chips (click any chip to dismiss) */}
        {parsed.tokens.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {parsed.tokens.map((tok) => (
              <button
                key={tok.id}
                type="button"
                onClick={() => setDismissedIds((prev) => new Set([...prev, tok.id]))}
                title="Click to keep as plain text"
                className="cursor-pointer hover:opacity-80"
              >
                <Badge
                  tone={
                    tok.kind === "waiting"
                      ? "waiting"
                      : tok.kind === "deadline"
                        ? "urgent"
                        : "accent"
                  }
                >
                  <span>
                    {tok.kind === "project" && matchedProject
                      ? `#${matchedProject.name}`
                      : tok.label}
                  </span>
                  <X className="w-3 h-3" strokeWidth={1.75} />
                </Badge>
              </button>
            ))}
          </div>
        )}
      </div>

      <div
        className="shrink-0 flex items-center justify-between gap-3 px-4 py-2.5 max-md:py-3 orbit-meta text-[var(--text-secondary)]"
        style={{ borderTop: "1px solid var(--border-hairline)" }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                title="Project"
                className="inline-flex items-center gap-1.5 max-w-[160px] px-2 py-1 max-md:px-3 max-md:h-9 max-md:text-[13.5px] max-md:rounded-full -ml-1 rounded-[7px] text-[12px] font-medium text-[var(--text-primary)] bg-[var(--bg-hover)] hover:bg-[var(--bg-active)] cursor-pointer"
              >
                {effectiveProject ? (
                  <ProjectDot color={effectiveProject.color} />
                ) : (
                  <Inbox className="w-3 h-3" strokeWidth={1.75} style={{ color: paletteVar("blue") }} />
                )}
                <span className="truncate">{effectiveProject?.name ?? "Inbox"}</span>
                <ChevronDown className="w-3 h-3 text-[var(--text-tertiary)] shrink-0" strokeWidth={1.75} />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-[210px] p-1 max-h-[280px] overflow-y-auto">
              {[{ id: null as string | null, name: "Inbox", color: null as string | null }, ...projects].map(
                (p) => {
                  const selected = (effectiveProject?.id ?? null) === p.id;
                  return (
                    <button
                      key={p.id ?? "inbox"}
                      type="button"
                      onClick={() => pickProject(p.id)}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-[7px] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      {p.color ? (
                        <ProjectDot color={p.color} />
                      ) : (
                        <Inbox className="w-3 h-3" strokeWidth={1.75} style={{ color: paletteVar("blue") }} />
                      )}
                      <span className="truncate flex-1 text-left">{p.name}</span>
                      {selected && <Check className="w-3.5 h-3.5 text-[var(--text-secondary)]" strokeWidth={2} />}
                    </button>
                  );
                }
              )}
            </PopoverContent>
          </Popover>
          {justAdded ? (
            <span className="inline-flex items-center gap-1 text-[var(--status-success)] font-medium">
              <Check className="w-3.5 h-3.5" strokeWidth={2} /> Added · Ready for next
            </span>
          ) : (
            <>
              <span className="max-md:hidden">
                <Kbd>↵</Kbd> Save
              </span>
              <span className="max-md:hidden">
                <Kbd>⌘↵</Kbd> Save &amp; next
              </span>
            </>
          )}
        </div>
        <Button
          variant="primary"
          size="sm"
          className="shrink-0 max-md:h-9 max-md:px-4 max-md:text-[13.5px] max-md:rounded-full"
          onClick={() => submit(false)}
          disabled={!parsed.title.trim()}
        >
          Add Task
        </Button>
      </div>
    </>
  );

  if (bare) {
    return (
      <div role="dialog" aria-label="Quick Capture" className="surface-z4 overflow-hidden rounded-[14px]">
        {body}
      </div>
    );
  }

  return (
    <SpotlightDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Quick Capture"
    >
      {body}
    </SpotlightDialog>
  );
}
