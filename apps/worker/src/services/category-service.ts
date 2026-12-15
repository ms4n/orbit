import { asc, eq } from "drizzle-orm";
import type { Category, CreateCategoryInput, UpdateCategoryInput } from "@orbit/shared";
import { categories, tasks } from "../db/schema";
import type { AccountDb } from "../db/account-db";
import { HttpError, nextSortOrder, toCategory } from "./task-service";

/** Colours handed out to new categories in turn: the web palette's light values (apps/web/src/lib/colors.ts), so they adapt to dark mode. */
export const CATEGORY_COLORS = ["#007AFF", "#FF9500", "#34C759", "#AF52DE", "#FF2D55", "#30B0C7", "#5856D6", "#FF3B30"];

/** One account's categories. Deleting one leaves its tasks uncategorized. */
export class CategoryService {
  constructor(private db: AccountDb) {}

  async list(): Promise<Category[]> {
    const rows = await this.db.select(categories).orderBy(asc(categories.sortOrder));
    return rows.map(toCategory);
  }

  /** Creates a category, or returns the existing one with that name (any case). */
  async create(input: CreateCategoryInput, existing?: Category[]): Promise<Category> {
    const all = existing ?? (await this.list());
    const same = all.find((c) => c.name.toLowerCase() === input.name.toLowerCase());
    if (same) return same;
    const now = new Date().toISOString();
    const category: Category = {
      id: crypto.randomUUID(),
      name: input.name,
      color: input.color ?? CATEGORY_COLORS[all.length % CATEGORY_COLORS.length]!,
      sortOrder: nextSortOrder(),
      createdAt: now,
      updatedAt: now,
    };
    // Two windows sorting at once can race to the same name: keep the first.
    await this.db.insert(categories, category).onConflictDoNothing();
    const [stored] = await this.db.select(categories, eq(categories.name, input.name)).limit(1);
    const result = stored ? toCategory(stored) : category;
    all.push(result);
    return result;
  }

  async update(id: string, input: UpdateCategoryInput): Promise<Category> {
    const [row] = await this.db.select(categories, eq(categories.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Category not found");
    if (input.name && input.name.toLowerCase() !== row.name.toLowerCase()) {
      const all = await this.list();
      if (all.some((c) => c.id !== id && c.name.toLowerCase() === input.name!.toLowerCase())) {
        throw new HttpError(409, `There's already a category called "${input.name}"`);
      }
    }
    await this.db.update(
      categories,
      {
        name: input.name ?? row.name,
        color: input.color ?? row.color,
        sortOrder: input.sortOrder ?? row.sortOrder,
        updatedAt: new Date().toISOString(),
      },
      eq(categories.id, id)
    );
    const [updated] = await this.db.select(categories, eq(categories.id, id)).limit(1);
    return toCategory(updated!);
  }

  async remove(id: string): Promise<void> {
    const [row] = await this.db.select(categories, eq(categories.id, id)).limit(1);
    if (!row) throw new HttpError(404, "Category not found");
    // tasks.category_id is ON DELETE SET NULL too; clearing it here first
    // doesn't depend on foreign keys being enforced.
    const now = new Date().toISOString();
    await this.db.transaction(async (tx) => {
      await tx.update(tasks, { categoryId: null, updatedAt: now }, eq(tasks.categoryId, id));
      await tx.delete(categories, eq(categories.id, id));
    });
  }
}
