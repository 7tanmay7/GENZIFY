import { createAppError, slugify } from "@genzify/shared";
import { isPgUniqueViolation } from "../../lib/http.js";
import type { CategoryRepository, CategoryRow } from "./repository.js";
import type { CreateCategoryInput, UpdateCategoryInput } from "./schemas.js";

export function createCategoryService(repo: CategoryRepository) {
  async function listCategories(): Promise<CategoryRow[]> {
    return repo.listActive();
  }

  async function createCategory(input: CreateCategoryInput): Promise<CategoryRow> {
    if (input.parentId) {
      const parent = await repo.findById(input.parentId);
      if (!parent) {
        throw createAppError({
          code: "BAD_REQUEST",
          statusCode: 400,
          message: "Parent category does not exist"
        });
      }
    }
    const slug = slugify(input.name);
    if (!slug) {
      throw createAppError({
        code: "VALIDATION_ERROR",
        statusCode: 400,
        message: "Category name must contain alphanumeric characters"
      });
    }
    try {
      return await repo.create({
        name: input.name,
        slug,
        parentId: input.parentId,
        attributeSchema: input.attributeSchema,
        sortOrder: input.sortOrder
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw createAppError({
          code: "CONFLICT",
          statusCode: 409,
          message: `Category '${slug}' already exists`
        });
      }
      throw err;
    }
  }

  async function updateCategory(id: string, input: UpdateCategoryInput): Promise<CategoryRow> {
    const existing = await repo.findById(id);
    if (!existing) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Category not found" });
    }
    const updated = await repo.update(id, {
      name: input.name,
      slug: input.name ? slugify(input.name) : undefined,
      attributeSchema: input.attributeSchema,
      sortOrder: input.sortOrder,
      isActive: input.isActive
    });
    return updated!;
  }

  return { listCategories, createCategory, updateCategory };
}

export type CategoryService = ReturnType<typeof createCategoryService>;
