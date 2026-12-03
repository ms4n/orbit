import { addDays } from "./dates";
import type { FilterCondition, FilterField, FilterGroup, FilterOperator, Task } from "./types";

export const ALLOWED_FILTER_FIELDS = new Set<FilterField>([
  "status",
  "priority",
  "projectId",
  "labelName",
  "scheduledDate",
  "deadline",
  "estimatedMinutes",
  "hasDeadline",
  "title",
]);

export const ALLOWED_FILTER_OPS = new Set<FilterOperator>([
  "eq",
  "neq",
  "lt",
  "lte",
  "gt",
  "gte",
  "contains",
  "is_empty",
  "is_not_empty",
]);

const MAX_DEPTH = 3;
const MAX_CONDITIONS = 20;

export function validateFilterAst(ast: FilterGroup): { valid: boolean; error?: string } {
  let conditionCount = 0;

  function walk(node: FilterGroup | FilterCondition, depth: number): string | null {
    if (depth > MAX_DEPTH) return `Filter nesting exceeds max depth of ${MAX_DEPTH}`;
    if (node.kind === "condition") {
      conditionCount += 1;
      if (conditionCount > MAX_CONDITIONS) {
        return `Filter exceeds max of ${MAX_CONDITIONS} conditions`;
      }
      if (!ALLOWED_FILTER_FIELDS.has(node.field)) return `Unsupported field: ${node.field}`;
      if (!ALLOWED_FILTER_OPS.has(node.op)) return `Unsupported operator: ${node.op}`;
      return null;
    }
    if (node.kind === "group") {
      if (node.logic !== "AND" && node.logic !== "OR") return "Invalid logic operator";
      for (const child of node.children) {
        const err = walk(child, depth + 1);
        if (err) return err;
      }
      return null;
    }
    return "Invalid filter node";
  }

  const err = walk(ast, 1);
  return err ? { valid: false, error: err } : { valid: true };
}

function resolveDynamicDateToken(val: unknown, todayIso: string): unknown {
  if (typeof val !== "string") return val;
  if (val === "$today") return todayIso;
  if (val === "$tomorrow") return addDays(todayIso, 1);
  if (val === "$next7d") return addDays(todayIso, 7);
  return val;
}

function matchCondition(task: Task, cond: FilterCondition, todayIso: string): boolean {
  const target = resolveDynamicDateToken(cond.value, todayIso);

  if (cond.field === "labelName") {
    const names = task.labels.map((l) => l.name.toLowerCase());
    if (cond.op === "is_empty") return names.length === 0;
    if (cond.op === "is_not_empty") return names.length > 0;
    const needle = String(target ?? "").toLowerCase();
    if (cond.op === "eq") return names.includes(needle);
    if (cond.op === "neq") return !names.includes(needle);
    if (cond.op === "contains") return names.some((n) => n.includes(needle));
    return false;
  }

  if (cond.field === "hasDeadline") {
    const has = Boolean(task.deadline);
    return cond.op === "neq" ? has !== Boolean(target) : has === Boolean(target);
  }

  const rawVal = task[cond.field as keyof Task];

  if (cond.op === "is_empty") return rawVal === null || rawVal === undefined || rawVal === "";
  if (cond.op === "is_not_empty") return rawVal !== null && rawVal !== undefined && rawVal !== "";
  if (rawVal === null || rawVal === undefined) return cond.op === "neq";

  if (cond.op === "contains") {
    return String(rawVal).toLowerCase().includes(String(target ?? "").toLowerCase());
  }

  if (typeof rawVal === "number") {
    const num = Number(target);
    if (cond.op === "eq") return rawVal === num;
    if (cond.op === "neq") return rawVal !== num;
    if (cond.op === "lt") return rawVal < num;
    if (cond.op === "lte") return rawVal <= num;
    if (cond.op === "gt") return rawVal > num;
    if (cond.op === "gte") return rawVal >= num;
    return false;
  }

  const left = String(rawVal);
  const right = String(target ?? "");
  if (cond.op === "eq") return left === right;
  if (cond.op === "neq") return left !== right;
  if (cond.op === "lt") return left < right;
  if (cond.op === "lte") return left <= right;
  if (cond.op === "gt") return left > right;
  if (cond.op === "gte") return left >= right;
  return false;
}

export function evaluateFilterAst(task: Task, ast: FilterGroup, todayIso: string): boolean {
  if (ast.children.length === 0) return true;
  if (ast.logic === "AND") {
    return ast.children.every((child) =>
      child.kind === "group"
        ? evaluateFilterAst(task, child, todayIso)
        : matchCondition(task, child, todayIso)
    );
  }
  return ast.children.some((child) =>
    child.kind === "group"
      ? evaluateFilterAst(task, child, todayIso)
      : matchCondition(task, child, todayIso)
  );
}
