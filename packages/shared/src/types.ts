export type TaskStatus = "open" | "waiting" | "completed" | "cancelled";
export type TaskPriority = 1 | 2 | 3 | 4;
export type TaskSource = "manual" | "mcp" | "api" | "assistant";
export type SmartView = "inbox" | "today" | "upcoming" | "waiting" | "completed" | "trash";

export interface RecurrenceRule {
  freq: "daily" | "weekly" | "weekdays" | "monthly";
  interval: number;
  mode: "scheduled" | "after_completion";
  endDate?: string;
}

export interface Label {
  id: string;
  name: string;
  color: string;
  createdAt: string;
}

/** A task's category: one per task, suggested and assigned by AI, editable. */
export interface Category {
  id: string;
  name: string;
  color: string;
  sortOrder: string;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  color: string;
  icon: string | null;
  sortOrder: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Section {
  id: string;
  projectId: string;
  name: string;
  sortOrder: string;
  createdAt: string;
}

/**
 * An extra Markdown tab on a task, after its notes (`description`, shown as
 * "Notes"), without its text: what task lists carry. Up to 20 per task;
 * titles are unique per task, ignoring ASCII case.
 */
export interface TaskPageSummary {
  id: string;
  title: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** A task tab with its text: from GET /api/v1/tasks/:id, MCP get_task and the page endpoints. */
export interface TaskPage extends TaskPageSummary {
  /** Markdown. */
  body: string;
}

export interface Task {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  projectId: string | null;
  categoryId: string | null;
  sectionId: string | null;
  parentTaskId: string | null;
  scheduledDate: string | null;
  scheduledTime: string | null;
  deadline: string | null;
  estimatedMinutes: number | null;
  externalUrl: string | null;
  recurrenceRule: string | null;
  recurrenceInstanceKey?: string | null;
  sortOrder: string;
  source: TaskSource;
  version: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  deletedAt: string | null;
  labels: Label[];
  /**
   * Extra tabs after Notes, by sortOrder then createdAt, without their text
   * (read one task with GET /api/v1/tasks/:id for that). Older servers leave it out.
   */
  pages: TaskPageSummary[];
}

/** One task with its tabs in full: GET /api/v1/tasks/:id and MCP get_task. */
export interface TaskDetail extends Omit<Task, "pages"> {
  pages: TaskPage[];
}

export type FilterField =
  | "status"
  | "priority"
  | "projectId"
  | "labelName"
  | "scheduledDate"
  | "deadline"
  | "estimatedMinutes"
  | "hasDeadline"
  | "title";

export type FilterOperator =
  | "eq"
  | "neq"
  | "lt"
  | "lte"
  | "gt"
  | "gte"
  | "contains"
  | "is_empty"
  | "is_not_empty";

export interface FilterCondition {
  kind: "condition";
  field: FilterField;
  op: FilterOperator;
  value?: string | number | boolean | null;
}

export interface FilterGroup {
  kind: "group";
  version: 1;
  logic: "AND" | "OR";
  children: Array<FilterCondition | FilterGroup>;
}

export interface SavedView {
  id: string;
  name: string;
  icon: string | null;
  color: string;
  filterAst: FilterGroup;
  pinned: boolean;
  sortOrder: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApiToken {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface ActivityLogEntry {
  id: string;
  entityType: "task" | "project" | "label" | "view" | "category";
  entityId: string;
  action: string;
  source: TaskSource;
  summary: string;
  diffJson: string | null;
  createdAt: string;
}

export interface Reminder {
  id: string;
  taskId: string;
  remindAt: string;
  sentAt: string | null;
  createdAt: string;
}

/** A Google account signed in on this browser. */
export interface AccountProfile {
  email: string;
  name?: string;
  picture?: string;
}

export interface BootstrapPayload {
  /** The active account: every other field of this payload is its data. */
  user: AccountProfile;
  /** Every account signed in on this browser (the active one included). */
  accounts?: AccountProfile[];
  tasks: Task[];
  projects: Project[];
  sections: Section[];
  labels: Label[];
  categories: Category[];
  savedViews: SavedView[];
  reminders: Reminder[];
  syncedAt: string;
}

export interface QuickCaptureToken {
  id: string;
  kind: "project" | "label" | "priority" | "scheduledDate" | "deadline" | "duration" | "waiting";
  raw: string;
  label: string;
  value: string | number;
  start: number;
  end: number;
}

export interface ParsedQuickCapture {
  title: string;
  projectQuery: string | null;
  labelNames: string[];
  priority: TaskPriority | null;
  scheduledDate: string | null;
  deadline: string | null;
  estimatedMinutes: number | null;
  status: "open" | "waiting";
  tokens: QuickCaptureToken[];
}
