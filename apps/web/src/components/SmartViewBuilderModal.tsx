import { useMemo, useState } from "react";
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
import { Badge, Button, FieldLabel, Input, Select, SpotlightDialog } from "./ui";

interface SmartViewBuilderModalProps {
  open: boolean;
  tasks: Task[];
  projects: Project[];
  onClose: () => void;
  onSave: (input: { name: string; color: string; filterAst: FilterGroup; pinned: boolean }) => void;
}

export function SmartViewBuilderModal({
  open,
  tasks,
  projects,
  onClose,
  onSave,
}: SmartViewBuilderModalProps) {
  const [name, setName] = useState("");
  const [color, setColor] = useState("#8E8E93");
  const [logic, setLogic] = useState<"AND" | "OR">("AND");
  const [conditions, setConditions] = useState<FilterCondition[]>([
    { kind: "condition", field: "priority", op: "lte", value: 2 },
  ]);

  const ast: FilterGroup = useMemo(
    () => ({ kind: "group", version: 1, logic, children: conditions }),
    [logic, conditions]
  );

  const todayIso = getLocalToday();
  const matchCount = useMemo(
    () => tasks.filter((t) => evaluateFilterAst(t, ast, todayIso)).length,
    [tasks, ast, todayIso]
  );

  const updateCond = (idx: number, patch: Partial<FilterCondition>) => {
    setConditions((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  };

  return (
    <SpotlightDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="New Custom Smart View"
      className="max-w-[600px] p-5 space-y-4"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-[16px] font-semibold tracking-[-0.015em]">Create Smart View</h2>
        <Badge tone="accent">{matchCount} matching tasks</Badge>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="col-span-2">
          <FieldLabel label="View Name">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. High-Priority Follow-ups"
            />
          </FieldLabel>
        </div>
        <FieldLabel label="Match Logic">
          <Select value={logic} onChange={(e) => setLogic(e.target.value as "AND" | "OR")}>
            <option value="AND">Match ALL (AND)</option>
            <option value="OR">Match ANY (OR)</option>
          </Select>
        </FieldLabel>
      </div>

      <div className="space-y-2">
        {conditions.map((cond, idx) => (
          <div key={idx} className="grid grid-cols-12 gap-2 items-center">
            <div className="col-span-4">
              <Select
                value={cond.field}
                onChange={(e) => updateCond(idx, { field: e.target.value as FilterField })}
              >
                <option value="priority">Priority (1-4)</option>
                <option value="status">Status</option>
                <option value="projectId">Project</option>
                <option value="labelName">Label</option>
                <option value="scheduledDate">Scheduled Date</option>
                <option value="deadline">Deadline</option>
                <option value="estimatedMinutes">Minutes</option>
                <option value="title">Title</option>
              </Select>
            </div>
            <div className="col-span-3">
              <Select
                value={cond.op}
                onChange={(e) => updateCond(idx, { op: e.target.value as FilterOperator })}
              >
                <option value="eq">is</option>
                <option value="neq">is not</option>
                <option value="lte">≤</option>
                <option value="gte">≥</option>
                <option value="contains">contains</option>
                <option value="is_empty">is empty</option>
                <option value="is_not_empty">is set</option>
              </Select>
            </div>
            <div className="col-span-4">
              {cond.op === "is_empty" || cond.op === "is_not_empty" ? (
                <span className="orbit-meta text-[var(--text-tertiary)] px-2">—</span>
              ) : cond.field === "projectId" ? (
                <Select
                  value={String(cond.value ?? "")}
                  onChange={(e) => updateCond(idx, { value: e.target.value })}
                >
                  <option value="">Select project…</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </Select>
              ) : (
                <Input
                  value={String(cond.value ?? "")}
                  onChange={(e) =>
                    updateCond(idx, {
                      value:
                        cond.field === "priority" || cond.field === "estimatedMinutes"
                          ? Number(e.target.value)
                          : e.target.value,
                    })
                  }
                  placeholder={cond.field.includes("Date") ? "$today or YYYY-MM-DD" : "Value…"}
                />
              )}
            </div>
            <div className="col-span-1 flex justify-end">
              <Button
                variant="danger"
                size="icon"
                onClick={() => setConditions((prev) => prev.filter((_, i) => i !== idx))}
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              </Button>
            </div>
          </div>
        ))}

        <Button
          variant="subtle"
          size="sm"
          onClick={() =>
            setConditions((prev) => [
              ...prev,
              { kind: "condition", field: "status", op: "eq", value: "waiting" },
            ])
          }
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={1.5} /> Add Rule
        </Button>
      </div>

      <div className="flex items-center justify-between pt-2 border-t border-[var(--border-hairline)]">
        <input
          type="color"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent"
          title="View accent color"
        />
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!name.trim()}
            onClick={() => {
              onSave({ name: name.trim(), color, filterAst: ast, pinned: true });
              setName("");
              onClose();
            }}
          >
            Save &amp; Pin View
          </Button>
        </div>
      </div>
    </SpotlightDialog>
  );
}
