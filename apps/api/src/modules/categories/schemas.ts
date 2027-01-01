import { z } from "zod";

export const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(100),
  parentId: z.uuid().optional(),
  attributeSchema: z.record(z.string(), z.unknown()).default({}),
  sortOrder: z.number().int().min(0).max(9999).default(0)
});

export const updateCategorySchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  attributeSchema: z.record(z.string(), z.unknown()).optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional()
});

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
