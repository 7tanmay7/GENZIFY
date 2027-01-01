import { asc, eq } from "drizzle-orm";
import { schema } from "@genzify/db";
import type { AppDb } from "../auth/repository.js";

export type CategoryRow = typeof schema.categories.$inferSelect;

export function createCategoryRepository(db: AppDb) {
  async function listActive(): Promise<CategoryRow[]> {
    return db
      .select()
      .from(schema.categories)
      .where(eq(schema.categories.isActive, true))
      .orderBy(asc(schema.categories.sortOrder), asc(schema.categories.name));
  }

  async function findById(id: string): Promise<CategoryRow | null> {
    const [row] = await db
      .select()
      .from(schema.categories)
      .where(eq(schema.categories.id, id))
      .limit(1);
    return row ?? null;
  }

  async function findBySlug(slug: string): Promise<CategoryRow | null> {
    const [row] = await db
      .select()
      .from(schema.categories)
      .where(eq(schema.categories.slug, slug))
      .limit(1);
    return row ?? null;
  }

  async function create(input: {
    name: string;
    slug: string;
    parentId?: string | undefined;
    attributeSchema: Record<string, unknown>;
    sortOrder: number;
  }): Promise<CategoryRow> {
    const [row] = await db
      .insert(schema.categories)
      .values({
        name: input.name,
        slug: input.slug,
        parentId: input.parentId ?? null,
        attributeSchema: input.attributeSchema,
        sortOrder: input.sortOrder
      })
      .returning();
    if (!row) {
      throw new Error("Failed to create category");
    }
    return row;
  }

  async function update(
    id: string,
    patch: {
      name?: string | undefined;
      slug?: string | undefined;
      attributeSchema?: Record<string, unknown> | undefined;
      sortOrder?: number | undefined;
      isActive?: boolean | undefined;
    }
  ): Promise<CategoryRow | null> {
    const values: Partial<typeof schema.categories.$inferInsert> = {};
    if (patch.name !== undefined) values.name = patch.name;
    if (patch.slug !== undefined) values.slug = patch.slug;
    if (patch.attributeSchema !== undefined) values.attributeSchema = patch.attributeSchema;
    if (patch.sortOrder !== undefined) values.sortOrder = patch.sortOrder;
    if (patch.isActive !== undefined) values.isActive = patch.isActive;

    const [row] = await db
      .update(schema.categories)
      .set(values)
      .where(eq(schema.categories.id, id))
      .returning();
    return row ?? null;
  }

  return { listActive, findById, findBySlug, create, update };
}

export type CategoryRepository = ReturnType<typeof createCategoryRepository>;
