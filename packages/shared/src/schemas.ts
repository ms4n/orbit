import { z } from "zod";
import type { FilterCondition, FilterGroup } from "./types";

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD local date");

export const timeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM 24-hour time");

export const taskStatusSchema = z.enum(["open", "waiting", "completed", "cancelled"]);
export const taskPrioritySchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]);

export const recurrenceRuleSchema = z.object({
  freq: z.enum(["daily", "weekly", "weekdays", "monthly"]),
  interval: z.number().int().min(1).max(365).default(1),
  mode: z.enum(["scheduled", "after_completion"]).default("scheduled"),
  endDate: isoDateSchema.optional(),
});

export const createTaskSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(500),
  description: z.string().max(10000).nullable().optional(),
  status: z.enum(["open", "waiting"]).default("open"),
  priority: taskPrioritySchema.default(3),
  projectId: z.string().min(1).nullable().optional(),
  /** Left out: AI picks one (when the account has categories). null: none. */
  categoryId: z.string().min(1).nullable().optional(),
  sectionId: z.string().min(1).nullable().optional(),
  parentTaskId: z.string().min(1).nullable().optional(),
  scheduledDate: isoDateSchema.nullable().optional(),
  scheduledTime: timeSchema.nullable().optional(),
  deadline: isoDateSchema.nullable().optional(),
  estimatedMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  externalUrl: z.string().url().max(2048).nullable().optional(),
  recurrenceRule: z.string().max(500).nullable().optional(),
  labelIds: z.array(z.string().min(1)).max(20).optional(),
  labelNames: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
});

export const updateTaskSchema = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  description: z.string().max(10000).nullable().optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  projectId: z.string().min(1).nullable().optional(),
  categoryId: z.string().min(1).nullable().optional(),
  sectionId: z.string().min(1).nullable().optional(),
  parentTaskId: z.string().min(1).nullable().optional(),
  scheduledDate: isoDateSchema.nullable().optional(),
  scheduledTime: timeSchema.nullable().optional(),
  deadline: isoDateSchema.nullable().optional(),
  estimatedMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  externalUrl: z.string().url().max(2048).nullable().optional(),
  recurrenceRule: z.string().max(500).nullable().optional(),
  sortOrder: z.string().min(1).max(128).optional(),
  labelIds: z.array(z.string().min(1)).max(20).optional(),
  version: z.number().int().positive().optional(),
  force: z.boolean().optional(),
});

/** Most extra tabs one task can have (Notes not counted). */
export const MAX_TASK_PAGES = 20;
export const MAX_TASK_PAGE_TITLE = 60;
export const MAX_TASK_PAGE_BODY = 50_000;

export const createTaskPageSchema = z.object({
  title: z.string().trim().min(1).max(MAX_TASK_PAGE_TITLE),
  body: z.string().max(MAX_TASK_PAGE_BODY).optional(),
});

export const updateTaskPageSchema = z.object({
  title: z.string().trim().min(1).max(MAX_TASK_PAGE_TITLE).optional(),
  body: z.string().max(MAX_TASK_PAGE_BODY).optional(),
  sortOrder: z.number().int().min(-2_147_483_648).max(2_147_483_647).optional(),
});

export const bulkUpdateTasksSchema = z.object({
  taskIds: z.array(z.string().min(1)).min(1).max(100),
  patch: z.object({
    scheduledDate: isoDateSchema.nullable().optional(),
    projectId: z.string().min(1).nullable().optional(),
    categoryId: z.string().min(1).nullable().optional(),
    priority: taskPrioritySchema.optional(),
    status: taskStatusSchema.optional(),
    delete: z.boolean().optional(),
  }),
});

export const taskQuerySchema = z.object({
  view: z.enum(["inbox", "today", "upcoming", "waiting", "completed", "trash"]).optional(),
  projectId: z.string().min(1).optional(),
  today: isoDateSchema.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const createProjectSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(80),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#3B6EF8"),
  icon: z.string().max(32).nullable().optional(),
});

export const updateProjectSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  icon: z.string().max(32).nullable().optional(),
  sortOrder: z.string().min(1).max(128).optional(),
  archivedAt: z.string().datetime().nullable().optional(),
});

export const createSectionSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
});

export const updateSectionSchema = z.object({
  name: z.string().trim().min(1).max(80),
});

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, "Category name is required").max(40),
  color: hexColor.optional(),
});

export const updateCategorySchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  color: hexColor.optional(),
  sortOrder: z.string().min(1).max(128).optional(),
});

export const createLabelSchema = z.object({
  name: z.string().trim().min(1, "Label name is required").max(50),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#5E6676"),
});

const filterConditionSchema: z.ZodType<FilterCondition> = z.object({
  kind: z.literal("condition"),
  field: z.enum([
    "status",
    "priority",
    "projectId",
    "labelName",
    "scheduledDate",
    "deadline",
    "estimatedMinutes",
    "hasDeadline",
    "title",
  ]),
  op: z.enum([
    "eq",
    "neq",
    "lt",
    "lte",
    "gt",
    "gte",
    "contains",
    "is_empty",
    "is_not_empty",
  ]),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
});

export const filterGroupSchema: z.ZodType<FilterGroup> = z.lazy(() =>
  z.object({
    kind: z.literal("group"),
    version: z.literal(1),
    logic: z.enum(["AND", "OR"]),
    children: z.array(z.union([filterConditionSchema, filterGroupSchema])).max(20),
  })
);

export const createSavedViewSchema = z.object({
  name: z.string().trim().min(1).max(60),
  icon: z.string().max(32).nullable().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#3B6EF8"),
  filterAst: filterGroupSchema,
  pinned: z.boolean().default(true),
});

export const createApiTokenSchema = z.object({
  name: z.string().trim().min(1).max(60),
  scopes: z.string().max(200).default("tasks:read tasks:write projects:read projects:write"),
});

export const createReminderSchema = z.object({
  taskId: z.string().min(1),
  remindAt: z.string().datetime(),
});

export const pushSubscribeSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

export const importPayloadSchema = z.object({
  dryRun: z.boolean().default(true),
  projects: z.array(z.object({ id: z.string().optional(), name: z.string().min(1), color: z.string().optional() })).default([]),
  tasks: z
    .array(
      createTaskSchema.extend({
        id: z.string().optional(),
        /** Extra tabs (an export carries them); extra fields are ignored. */
        pages: z.array(createTaskPageSchema).max(MAX_TASK_PAGES).optional(),
      })
    )
    .default([]),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type CreateTaskPageInput = z.infer<typeof createTaskPageSchema>;
export type UpdateTaskPageInput = z.infer<typeof updateTaskPageSchema>;
export type BulkUpdateTasksInput = z.infer<typeof bulkUpdateTasksSchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type CreateSectionInput = z.infer<typeof createSectionSchema>;
export type UpdateSectionInput = z.infer<typeof updateSectionSchema>;
export type CreateLabelInput = z.infer<typeof createLabelSchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type CreateSavedViewInput = z.infer<typeof createSavedViewSchema>;
export type ImportPayloadInput = z.infer<typeof importPayloadSchema>;
