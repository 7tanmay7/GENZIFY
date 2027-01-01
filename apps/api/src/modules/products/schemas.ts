import { z } from "zod";

export const PRODUCT_STATUSES = [
  "draft",
  "pending_review",
  "approved",
  "rejected",
  "live",
  "paused",
  "archived"
] as const;

export const variantInputSchema = z
  .object({
    sku: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .transform((v) => v.toUpperCase()),
    size: z.string().trim().max(40).optional(),
    color: z.string().trim().max(40).optional(),
    options: z.record(z.string(), z.unknown()).default({}),
    mrpPaise: z.number().int().min(100, "MRP must be at least 100 paise (₹1)"),
    sellingPricePaise: z.number().int().min(100, "Selling price must be at least 100 paise (₹1)"),
    stock: z.number().int().min(0).default(0)
  })
  .superRefine((v, ctx) => {
    if (v.sellingPricePaise > v.mrpPaise) {
      ctx.addIssue({
        code: "custom",
        path: ["sellingPricePaise"],
        message: "Selling price cannot exceed MRP"
      });
    }
  });

export const createProductSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(10).max(5000),
  brand: z.string().trim().min(1).max(100),
  categoryId: z.uuid(),
  attributes: z.record(z.string(), z.unknown()).default({}),
  taxRateBps: z.number().int().min(0).max(10000).default(1800),
  variants: z.array(variantInputSchema).min(1).max(50)
});

export const updateProductSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  description: z.string().trim().min(10).max(5000).optional(),
  brand: z.string().trim().min(1).max(100).optional(),
  categoryId: z.uuid().optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  taxRateBps: z.number().int().min(0).max(10000).optional()
});

export const updatePriceStockSchema = z.object({
  variantId: z.uuid(),
  mrpPaise: z.number().int().min(100).optional(),
  sellingPricePaise: z.number().int().min(100).optional(),
  stock: z.number().int().min(0).optional()
});

export const attachProductImageSchema = z.object({
  storageKey: z
    .string()
    .trim()
    .min(4)
    .max(255)
    .regex(/^[a-zA-Z0-9/_.-]+$/)
    .refine((k) => !k.includes("..") && !k.startsWith("/"), "Invalid storage key"),
  altText: z.string().trim().max(200).optional()
});

export const reorderImagesSchema = z.object({
  imageIds: z.array(z.uuid()).min(1).max(8)
});

export const bulkImportPreviewSchema = z.object({
  csvText: z.string().min(10).max(2 * 1024 * 1024),
  fileKey: z.string().trim().max(255).default("inline-upload.csv")
});

export const sellerProductStatusSchema = z.object({
  status: z.enum(["live", "paused", "archived"])
});

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type UpdatePriceStockInput = z.infer<typeof updatePriceStockSchema>;
export type AttachProductImageInput = z.infer<typeof attachProductImageSchema>;
