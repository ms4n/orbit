import { useId, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Plus, Trash2 } from "./ui/Icon";
import {
  evaluateFilterAst,
  getLocalToday,
  type FilterCondition,
  type FilterField,
  type FilterGroup,
  type FilterOperator,
  type Project,
  type Task,
} from "@orbit/shared";
import { Badge, BottomSheet, Button, Input, Select, SpotlightDialog, cn } from "./ui";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { DEFAULT_PROJECT_COLOR, PALETTE, paletteFor } from "../lib/colors";
import { haptic } from "../lib/haptics";
import { INDICATOR_SPRING } from "../lib/motion";

interface SmartViewBuilderModalProps {
  open: boolean;
  tasks: Task[];
  projects: Project[];
  onClose: () => void;
  onSave: (input: { name: string; color: string; filterAst: FilterGroup; pinned: boolean }) => void;
}

type Logic = "AND" | "OR";

const FIELDS: Array<{ value: FilterField; label: string }> = [
  { value: "priority", label: "Priority" },
  { value: "status", label: "Status" },
  { value: "projectId", label: "Project" },
  { value: "labelName", label: "Label" },
  { value: "scheduledDate", label: "Scheduled date" },
  { value: "deadline", label: "Deadline" },
  { value: "estimatedMinutes", label: "Estimate (minutes)" },
  { value: "title", label: "Title" },
];

const DATE_FIELDS = new Set<FilterField>(["scheduledDate", "deadline"]);

/** Only the operators that make sense for each field. */
const OPS_BY_FIELD: Partial<Record<FilterField, FilterOperator[]>> = {
  priority: ["eq", "neq", "lte", "gte"],
  status: ["eq", "neq"],
  projectId: ["eq", "neq", "is_empty", "is_not_empty"],
  labelName: ["eq", "neq", "contains", "is_empty", "is_not_empty"],
  scheduledDate: ["eq", "lte", "gte", "is_empty", "is_not_empty"],
  deadline: ["eq", "lte", "gte", "is_empty", "is_not_empty"],
  estimatedMinutes: ["eq", "lte", "gte", "is_empty", "is_not_empty"],
  title: ["contains", "eq", "neq"],
};
const ALL_OPS: FilterOperator[] = ["eq", "neq", "lte", "gte", "contains", "is_empty", "is_not_empty"];

function opsFor(field: FilterField): FilterOperator[] {
  return OPS_BY_FIELD[field] ?? ALL_OPS;
}

function opLabel(op: FilterOperator, field: FilterField): string {
  const date = DATE_FIELDS.has(field);
  switch (op) {
    case "eq":
      return date ? "is on" : "is";
    case "neq":
      return "is not";
    case "lt":
      return date ? "before" : "below";
    case "lte":
      return date ? "on or before" : field === "priority" ? "at least" : "at most";
    case "gt":
      return date ? "after" : "above";
    case "gte":
      return date ? "on or after" : field === "priority" ? "at most" : "at least";
    case "contains":
      return "contains";
    case "is_empty":
      return "is empty";
    case "is_not_empty":
      return "is set";
  }
}

const PRIORITY_OPTIONS = [
  { value: 1, label: "P1 · Urgent" },
  { value: 2, label: "P2 · High" },
  { value: 3, label: "P3 · Normal" },
  { value: 4, label: "P4 · Low" },
];

const STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "waiting", label: "Waiting" },
  { value: "completed", label: "Completed" },
];

const isValueless = (op: FilterOperator) => op === "is_empty" || op === "is_not_empty";

function defaultValue(field: FilterField, projects: Project[]): FilterCondition["value"] {
  switch (field) {
    case "priority":
      return 2;
    case "status":
      return "open";
    case "projectId":
      return projects[0]?.id ?? "";
    case "estimatedMinutes":
      return 30;
    case "scheduledDate":
    case "deadline":
      return "$today";
    default:
      return "";
  }
}

const INITIAL_CONDITIONS: FilterCondition[] = [{ kind: "condition", field: "priority", op: "lte", value: 2 }];

/**
 * Builds a smart view from a few rules. A Spotlight dialog on wide screens; on
 * phones a bottom sheet with stacked rule cards and a sticky footer.
 */
export function SmartViewBuilderModal({ open, tasks, projects, onClose, onSave }: SmartViewBuilderModalProps) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const [name, setName] = useState("");
  const [color, setColor] = useState(DEFAULT_PROJECT_COLOR);
  const [logic, setLogic] = useState<Logic>("AND");
  const [conditions, setConditions] = useState<FilterCondition[]>(INITIAL_CONDITIONS);

  const ast: FilterGroup = useMemo(() => ({ kind: "group", version: 1, logic, children: conditions }), [logic, conditions]);

  const todayIso = getLocalToday();
  const matchCount = useMemo(
    () => tasks.filter((t) => evaluateFilterAst(t, ast, todayIso)).length,
    [tasks, ast, todayIso]
  );

  const updateCond = (idx: number, patch: Partial<FilterCondition>) => {
    setConditions((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  };

  /** A new field keeps the operator when it still applies and starts from that field's own value. */
  const changeField = (idx: number, field: FilterField) => {
    setConditions((prev) =>
      prev.map((c, i) => {
        if (i !== idx) return c;
        const ops = opsFor(field);
        return { ...c, field, op: ops.includes(c.op) ? c.op : ops[0]!, value: defaultValue(field, projects) };
      })
    );
  };

  const save = () => {
    if (!name.trim()) return;
    onSave({ name: name.trim(), color, filterAst: ast, pinned: true });
    setName("");
    setColor(DEFAULT_PROJECT_COLOR);
    setLogic("AND");
    setConditions(INITIAL_CONDITIONS);
    onClose();
  };

  const body = (
    <BuilderBody
      compact={!isDesktop}
      name={name}
      onName={setName}
      logic={logic}
      onLogic={setLogic}
      conditions={conditions}
      projects={projects}
      onChangeField={changeField}
      onUpdate={updateCond}
      onRemove={(idx) => setConditions((prev) => prev.filter((_, i) => i !== idx))}
      onAdd={() =>
        setConditions((prev) => [...prev, { kind: "condition", field: "status", op: "eq", value: "waiting" }])
      }
      color={color}
      onColor={setColor}
    />
  );

  const header = (
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-[16px] max-md:text-[19px] font-semibold tracking-[-0.015em] max-md:tracking-[-0.02em]">
        Create Smart View
      </h2>
      <Badge tone="accent" className="max-md:text-[12px] max-md:px-2 max-md:py-[3px]">
        {matchCount} matching
      </Badge>
    </div>
  );

  if (isDesktop) {
    return (
      <SpotlightDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        title="New Custom Smart View"
        className="max-w-[600px] p-5 space-y-4"
      >
        {header}
        {body}
        <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border-hairline)]">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" disabled={!name.trim()} onClick={save}>
            Save &amp; Pin View
          </Button>
        </div>
      </SpotlightDialog>
    );
  }

  return (
    <AnimatePresence>
      {open && (
        <BottomSheet key="smart-view-sheet" label="New Custom Smart View" onClose={onClose}>
          <div className="shrink-0 px-5 pt-1 pb-3">{header}</div>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pb-5">{body}</div>
          {/* The sheet's own bottom padding already clears the home indicator. */}
          <div className="shrink-0 px-5 pt-3 pb-1 space-y-1.5 border-t border-[var(--border-hairline)]">
            <Button
              variant="primary"
              size="md"
              data-haptic
              className="w-full justify-center max-md:h-11 max-md:rounded-full max-md:text-[15px]"
              disabled={!name.trim()}
              onClick={save}
            >
              Save &amp; Pin View
            </Button>
            <Button
              variant="ghost"
              size="md"
              data-haptic
              className="w-full justify-center max-md:h-11 max-md:rounded-full max-md:text-[15px]"
              onClick={onClose}
            >
              Cancel
            </Button>
          </div>
        </BottomSheet>
      )}
    </AnimatePresence>
  );
}

function SectionLabel({ children, htmlFor, id }: { children: ReactNode; htmlFor?: string; id?: string }) {
  const className = "block pb-1.5 text-[12px] max-md:text-[13px] font-medium text-[var(--text-tertiary)]";
  return htmlFor ? (
    <label htmlFor={htmlFor} id={id} className={className}>
      {children}
    </label>
  ) : (
    <div id={id} className={className}>
      {children}
    </div>
  );
}

/** Phones get 16px text (no zoom on focus) and 40px rows; desktop keeps the compact controls. */
const MOBILE_CONTROL = "max-md:h-10 max-md:pl-3 max-md:rounded-[9px] max-md:text-[16px] max-md:leading-[22px]";

function BuilderBody({
  compact,
  name,
  onName,
  logic,
  onLogic,
  conditions,
  projects,
  onChangeField,
  onUpdate,
  onRemove,
  onAdd,
  color,
  onColor,
}: {
  compact: boolean;
  name: string;
  onName: (name: string) => void;
  logic: Logic;
  onLogic: (logic: Logic) => void;
  conditions: FilterCondition[];
  projects: Project[];
  onChangeField: (idx: number, field: FilterField) => void;
  onUpdate: (idx: number, patch: Partial<FilterCondition>) => void;
  onRemove: (idx: number) => void;
  onAdd: () => void;
  color: string;
  onColor: (hex: string) => void;
}) {
  const uid = useId();
  const nameId = `${uid}-name`;
  const selectedKey = paletteFor(color)?.key;

  return (
    <div className="space-y-4 max-md:space-y-5">
      <div>
        <SectionLabel htmlFor={nameId}>Title</SectionLabel>
        <Input
          id={nameId}
          name="smart-view-title"
          value={name}
          onChange={(e) => onName(e.target.value)}
          placeholder="e.g. High-priority follow-ups"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          className="max-md:h-11 max-md:px-3 max-md:rounded-[10px] max-md:text-[16px]"
        />
      </div>

      <div>
        <SectionLabel id={`${uid}-logic`}>Match Logic</SectionLabel>
        <Segmented
          labelledBy={`${uid}-logic`}
          value={logic}
          onChange={onLogic}
          options={[
            { value: "AND", label: "Match all" },
            { value: "OR", label: "Match any" },
          ]}
        />
      </div>

      <div>
        <SectionLabel>Rules</SectionLabel>
        <div className={compact ? "space-y-2.5" : "space-y-2"}>
          {conditions.length === 0 && (
            <p className="text-[12.5px] max-md:text-[14px] text-[var(--text-tertiary)]">No rules yet: every task matches.</p>
          )}
          {conditions.map((cond, idx) => (
            <RuleRow
              key={idx}
              compact={compact}
              cond={cond}
              projects={projects}
              onChangeField={(field) => onChangeField(idx, field)}
              onUpdate={(patch) => onUpdate(idx, patch)}
              onRemove={() => onRemove(idx)}
            />
          ))}
          <Button
            variant="subtle"
            size="sm"
            data-haptic
            onClick={onAdd}
            className="max-md:h-10 max-md:w-full max-md:justify-center max-md:rounded-[10px] max-md:text-[15px]"
          >
            <Plus className="w-3.5 h-3.5 max-md:w-4 max-md:h-4" strokeWidth={1.75} /> Add Rule
          </Button>
        </div>
      </div>

      <div>
        <SectionLabel id={`${uid}-color`}>Color</SectionLabel>
        <div role="group" aria-labelledby={`${uid}-color`} className="flex flex-wrap items-center gap-2.5 max-md:gap-3 px-0.5 py-0.5">
          {PALETTE.map((c) => {
            const selected = selectedKey === c.key;
            return (
              <button
                key={c.key}
                type="button"
                aria-pressed={selected}
                aria-label={c.label}
                title={c.label}
                data-haptic
                onClick={() => {
                  if (!selected) haptic("light");
                  onColor(c.light);
                }}
                className="w-7 h-7 max-md:w-8 max-md:h-8 shrink-0 rounded-full cursor-pointer transition-transform duration-150 hover:scale-110 active:scale-95 motion-reduce:transition-none"
                style={{
                  backgroundColor: `var(--palette-${c.key})`,
                  // A transparent gap, so the ring reads on any surface in both themes.
                  outline: selected ? `2px solid var(--palette-${c.key})` : "none",
                  outlineOffset: 2,
                }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Orbit's segmented control (the view switcher's look): a hairline track with a sliding raised pill. */
function Segmented<T extends string>({
  value,
  onChange,
  options,
  labelledBy,
}: {
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string }>;
  labelledBy: string;
}) {
  const pillId = useId();
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className="flex w-full md:w-auto md:inline-flex p-[3px] rounded-full md:rounded-[9px] bg-[var(--bg-hover)] border border-[var(--border-hairline)]"
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            data-haptic
            onClick={() => {
              if (on) return;
              haptic("light");
              onChange(o.value);
            }}
            className={cn(
              "relative flex-1 md:flex-none h-[26px] md:px-4 max-md:h-10 rounded-full md:rounded-[6px] text-[12.5px] max-md:text-[15px] font-medium cursor-pointer transition-colors duration-150",
              on ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
            )}
          >
            {on && (
              <motion.span
                layoutId={pillId}
                transition={INDICATOR_SPRING}
                className="mobile-tabbar-active absolute inset-0 rounded-full md:rounded-[6px]"
              />
            )}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function RuleRow({
  compact,
  cond,
  projects,
  onChangeField,
  onUpdate,
  onRemove,
}: {
  compact: boolean;
  cond: FilterCondition;
  projects: Project[];
  onChangeField: (field: FilterField) => void;
  onUpdate: (patch: Partial<FilterCondition>) => void;
  onRemove: () => void;
}) {
  const ops = opsFor(cond.field);
  const valueless = isValueless(cond.op);

  const fieldSelect = (
    <Select
      aria-label="Field"
      value={cond.field}
      onChange={(e) => onChangeField(e.target.value as FilterField)}
      className={MOBILE_CONTROL}
    >
      {FIELDS.map((f) => (
        <option key={f.value} value={f.value}>
          {f.label}
        </option>
      ))}
    </Select>
  );

  const opSelect = (
    <Select
      aria-label="Condition"
      value={cond.op}
      onChange={(e) => onUpdate({ op: e.target.value as FilterOperator })}
      className={MOBILE_CONTROL}
    >
      {(ops.includes(cond.op) ? ops : [cond.op, ...ops]).map((op) => (
        <option key={op} value={op}>
          {opLabel(op, cond.field)}
        </option>
      ))}
    </Select>
  );

  const valueControl = valueless ? null : (
    <ValueControl cond={cond} projects={projects} onUpdate={onUpdate} />
  );

  const removeButton = (
    <Button
      variant="danger"
      size="icon"
      data-haptic
      aria-label="Remove rule"
      title="Remove rule"
      onClick={onRemove}
      className={compact ? "shrink-0 !h-10 !w-10 !rounded-[9px]" : "shrink-0"}
    >
      <Trash2 className={compact ? "w-[18px] h-[18px]" : "w-3.5 h-3.5"} strokeWidth={1.6} />
    </Button>
  );

  if (compact) {
    return (
      <div className="rounded-[12px] p-3 bg-[var(--bg-hover)] border border-[var(--border-hairline)] space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0">{fieldSelect}</div>
          {removeButton}
        </div>
        <div className={cn("grid gap-2", valueless ? "grid-cols-1" : "grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]")}>
          {opSelect}
          {valueControl}
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "grid gap-2 items-center",
        valueless
          ? "grid-cols-[minmax(0,1.2fr)_minmax(0,2.5fr)_auto]"
          : "grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.5fr)_auto]"
      )}
    >
      {fieldSelect}
      {opSelect}
      {valueControl}
      {removeButton}
    </div>
  );
}

function ValueControl({
  cond,
  projects,
  onUpdate,
}: {
  cond: FilterCondition;
  projects: Project[];
  onUpdate: (patch: Partial<FilterCondition>) => void;
}) {
  if (cond.field === "priority") {
    return (
      <Select
        aria-label="Priority"
        value={String(cond.value ?? 2)}
        onChange={(e) => onUpdate({ value: Number(e.target.value) })}
        className={MOBILE_CONTROL}
      >
        {PRIORITY_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    );
  }
  if (cond.field === "status") {
    return (
      <Select
        aria-label="Status"
        value={String(cond.value ?? "open")}
        onChange={(e) => onUpdate({ value: e.target.value })}
        className={MOBILE_CONTROL}
      >
        {STATUS_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    );
  }
  if (cond.field === "projectId") {
    return (
      <Select
        aria-label="Project"
        value={String(cond.value ?? "")}
        onChange={(e) => onUpdate({ value: e.target.value })}
        className={MOBILE_CONTROL}
      >
        <option value="">Select project…</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </Select>
    );
  }
  const numeric = cond.field === "estimatedMinutes";
  return (
    <Input
      aria-label="Value"
      type={numeric ? "number" : "text"}
      inputMode={numeric ? "numeric" : undefined}
      min={numeric ? 0 : undefined}
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      value={String(cond.value ?? "")}
      onChange={(e) => onUpdate({ value: numeric ? Number(e.target.value) : e.target.value })}
      placeholder={DATE_FIELDS.has(cond.field) ? "e.g. $today" : numeric ? "Minutes" : "Value…"}
      className={MOBILE_CONTROL}
    />
  );
}
