import { randomBytes } from "node:crypto";
import {
  buildPageMeta,
  clampPageSize,
  createAppError,
  decodeCursor,
  hasSellerPermission,
  slugify,
  type SellerPermission
} from "@genzify/shared";
import { isPgUniqueViolation } from "../../lib/http.js";
import { analyzeListingDraft } from "../../lib/listing-ai.js";
import { previewProductCsv } from "../../workers/csv-importer.js";
import type { CategoryRepository } from "../categories/repository.js";
import type { CompanyRepository } from "../companies/repository.js";
import type { ProductDetail, ProductRepository } from "./repository.js";
import type {
  AttachProductImageInput,
  CreateProductInput,
  UpdatePriceStockInput,
  UpdateProductInput
} from "./schemas.js";

const MAX_IMAGES_PER_PRODUCT = 8;

export interface ProductServiceDeps {
  repo: ProductRepository;
  companyRepo: Pick<CompanyRepository, "findMembershipByUserId" | "findCompanyById">;
  categoryRepo: Pick<CategoryRepository, "findById" | "listActive">;
}

export function createProductService(deps: ProductServiceDeps) {
  const { repo, companyRepo, categoryRepo } = deps;

  async function requireSellerCompany(userId: string, perm: SellerPermission) {
    const member = await companyRepo.findMembershipByUserId(userId);
    if (!member) {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: "Register a seller company first"
      });
    }
    const role = member.role as "owner" | "staff";
    if (!hasSellerPermission(role, member.permissions, perm)) {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: `Missing permission: ${perm}`
      });
    }
    const company = await companyRepo.findCompanyById(member.companyId);
    if (!company) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Company not found" });
    }
    return company;
  }

  async function requireOwnedProduct(userId: string, productId: string, perm: SellerPermission) {
    const company = await requireSellerCompany(userId, perm);
    const detail = await repo.findDetailById(productId);
    if (!detail) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Product not found" });
    }
    if (detail.product.companyId !== company.id) {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: "You cannot access another seller's product"
      });
    }
    return { company, detail };
  }

  async function createProduct(userId: string, input: CreateProductInput): Promise<ProductDetail> {
    const company = await requireSellerCompany(userId, "products:write");
    const category = await categoryRepo.findById(input.categoryId);
    if (!category || !category.isActive) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Selected category does not exist or is inactive"
      });
    }

    const baseSlug = slugify(input.title) || "product";
    const slug = `${baseSlug}-${randomBytes(3).toString("hex")}`;

    try {
      return await repo.createProductWithVariants({
        companyId: company.id,
        categoryId: input.categoryId,
        title: input.title,
        slug,
        description: input.description,
        brand: input.brand,
        attributes: input.attributes,
        taxRateBps: input.taxRateBps,
        variants: input.variants
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw createAppError({
          code: "CONFLICT",
          statusCode: 409,
          message: "One or more SKUs already exist"
        });
      }
      throw err;
    }
  }

  async function listSellerProducts(
    userId: string,
    query: { status?: string | undefined; cursor?: string | undefined; limit?: number | undefined }
  ) {
    const company = await requireSellerCompany(userId, "products:read");
    const limit = clampPageSize(query.limit);
    const decoded = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && (!decoded || typeof decoded.sortValue !== "string")) {
      throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: "Invalid cursor" });
    }
    const items = await repo.listForSeller({
      companyId: company.id,
      status: query.status,
      limit,
      cursor: decoded ? { sortValue: String(decoded.sortValue), id: decoded.id } : undefined
    });
    const page = buildPageMeta(items, limit, (p) => p.createdAt.toISOString());
    return { rows: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } };
  }

  async function getSellerProduct(userId: string, productId: string): Promise<ProductDetail> {
    const { detail } = await requireOwnedProduct(userId, productId, "products:read");
    return detail;
  }

  async function updateProduct(userId: string, productId: string, input: UpdateProductInput) {
    const { detail } = await requireOwnedProduct(userId, productId, "products:write");
    if (input.categoryId) {
      const cat = await categoryRepo.findById(input.categoryId);
      if (!cat || !cat.isActive) {
        throw createAppError({
          code: "BAD_REQUEST",
          statusCode: 400,
          message: "Selected category does not exist or is inactive"
        });
      }
    }

    // Editing a live product queues a revision while the old version stays live.
    if (detail.product.status === "live") {
      const revision = await repo.createPendingRevision({
        productId,
        submittedBy: userId,
        snapshot: {
          title: input.title ?? detail.product.title,
          description: input.description ?? detail.product.description,
          brand: input.brand ?? detail.product.brand,
          categoryId: input.categoryId ?? detail.product.categoryId,
          attributes: input.attributes ?? detail.product.attributes,
          taxRateBps: input.taxRateBps ?? detail.product.taxRateBps
        }
      });
      return { mode: "revision_queued" as const, revision, product: detail.product };
    }

    const patch: Parameters<typeof repo.updateProductFields>[1] = {};
    if (input.title !== undefined) patch.title = input.title;
    if (input.description !== undefined) patch.description = input.description;
    if (input.brand !== undefined) patch.brand = input.brand;
    if (input.categoryId !== undefined) patch.categoryId = input.categoryId;
    if (input.attributes !== undefined) patch.attributes = input.attributes;
    if (input.taxRateBps !== undefined) patch.taxRateBps = input.taxRateBps;

    const updated = await repo.updateProductFields(productId, patch);
    return { mode: "updated" as const, product: updated! };
  }

  async function updatePriceStock(
    userId: string,
    productId: string,
    input: UpdatePriceStockInput,
    source = "api"
  ): Promise<ProductDetail> {
    const { detail } = await requireOwnedProduct(userId, productId, "inventory:write");
    const variant = detail.variants.find((v) => v.id === input.variantId);
    if (!variant) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Variant not found" });
    }

    const nextMrp = input.mrpPaise ?? variant.mrpPaise;
    const nextPrice = input.sellingPricePaise ?? variant.sellingPricePaise;
    const nextStock = input.stock ?? variant.availableQty;

    if (nextPrice > nextMrp) {
      throw createAppError({
        code: "VALIDATION_ERROR",
        statusCode: 400,
        message: "Selling price cannot exceed MRP"
      });
    }

    await repo.updateVariantPriceAndStock({
      productId,
      variantId: variant.id,
      actorId: userId,
      mrpPaise: nextMrp,
      sellingPricePaise: nextPrice,
      oldPricePaise: variant.sellingPricePaise,
      oldStock: variant.availableQty,
      newStock: nextStock,
      source
    });

    return (await repo.findDetailById(productId))!;
  }

  async function deleteProduct(userId: string, productId: string): Promise<{ deleted: true }> {
    await requireOwnedProduct(userId, productId, "products:write");
    await repo.softDeleteProduct(productId);
    return { deleted: true };
  }

  async function addImage(userId: string, productId: string, input: AttachProductImageInput) {
    const { company } = await requireOwnedProduct(userId, productId, "products:write");
    const expectedPrefix = `products/${company.id}/`;
    if (!input.storageKey.startsWith(expectedPrefix)) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Image storage key must belong to your company folder"
      });
    }

    const existing = await repo.listImages(productId);
    if (existing.length >= MAX_IMAGES_PER_PRODUCT) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: `A product can have at most ${MAX_IMAGES_PER_PRODUCT} images`
      });
    }

    try {
      return await repo.insertImage({
        productId,
        storageKey: input.storageKey,
        sortOrder: existing.length,
        altText: input.altText
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw createAppError({
          code: "CONFLICT",
          statusCode: 409,
          message: "This image key is already attached"
        });
      }
      throw err;
    }
  }

  async function reorderImages(userId: string, productId: string, imageIds: string[]) {
    await requireOwnedProduct(userId, productId, "products:write");
    const existing = await repo.listImages(productId);
    const existingIds = new Set(existing.map((i) => i.id));
    if (imageIds.length !== existing.length || imageIds.some((id) => !existingIds.has(id))) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Image reorder list must contain every image ID of this product exactly once"
      });
    }
    if (new Set(imageIds).size !== imageIds.length) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Duplicate image IDs in reorder list"
      });
    }
    return repo.reorderImages(productId, imageIds);
  }

  async function previewAndSaveCsvImport(
    userId: string,
    input: { csvText: string; fileKey: string }
  ) {
    const company = await requireSellerCompany(userId, "products:write");
    const activeCategories = await categoryRepo.listActive();
    const validSlugs = new Set(activeCategories.map((c) => c.slug));
    const preview = previewProductCsv(input.csvText, validSlugs);

    const job = await repo.createBulkImport({
      companyId: company.id,
      uploadedBy: userId,
      fileKey: input.fileKey,
      totalRows: preview.totalRows,
      errorRows: preview.errorRows,
      rowErrors: preview.rowErrors
    });

    return { job, preview };
  }

  async function confirmCsvImport(userId: string, jobId: string, csvText: string) {
    const company = await requireSellerCompany(userId, "products:write");
    const job = await repo.findBulkImportById(jobId);
    if (!job || job.companyId !== company.id) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Import job not found" });
    }
    if (job.status !== "preview") {
      throw createAppError({
        code: "INVALID_STATE_TRANSITION",
        statusCode: 409,
        message: `Import job is already ${job.status}`
      });
    }

    const activeCategories = await categoryRepo.listActive();
    const slugToId = new Map(activeCategories.map((c) => [c.slug, c.id]));
    const preview = previewProductCsv(csvText, new Set(slugToId.keys()));

    let successRows = 0;
    const errors = [...preview.rowErrors];

    for (const row of preview.validRows) {
      try {
        const categoryId = slugToId.get(row.categorySlug)!;
        await repo.createProductWithVariants({
          companyId: company.id,
          categoryId,
          title: row.title,
          slug: `${slugify(row.title) || "product"}-${randomBytes(3).toString("hex")}`,
          description: row.description,
          brand: row.brand,
          attributes: {},
          taxRateBps: row.taxRateBps,
          variants: [
            {
              sku: row.sku,
              size: row.size ?? undefined,
              color: row.color ?? undefined,
              options: {},
              mrpPaise: row.mrpPaise,
              sellingPricePaise: row.sellingPricePaise,
              stock: row.stock
            }
          ]
        });
        successRows += 1;
      } catch (err) {
        errors.push({
          row: row.row,
          field: "sku",
          message: isPgUniqueViolation(err)
            ? `SKU already exists: ${row.sku}`
            : "Failed to insert row"
        });
      }
    }

    const updated = await repo.updateBulkImportStatus(job.id, {
      status: "completed",
      successRows,
      errorRows: errors.length,
      rowErrors: errors
    });
    return updated;
  }

  async function listLiveProducts(query: {
    categoryId?: string | undefined;
    cursor?: string | undefined;
    limit?: number | undefined;
  }) {
    const limit = clampPageSize(query.limit);
    const decoded = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && (!decoded || typeof decoded.sortValue !== "string")) {
      throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: "Invalid cursor" });
    }
    const items = await repo.listLive({
      categoryId: query.categoryId,
      limit,
      cursor: decoded ? { sortValue: String(decoded.sortValue), id: decoded.id } : undefined
    });
    const page = buildPageMeta(items, limit, (p) => p.createdAt.toISOString());
    return { rows: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } };
  }

  async function getLiveProductBySlug(slug: string): Promise<ProductDetail> {
    const detail = await repo.findLiveDetailBySlug(slug);
    if (!detail) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Product not found" });
    }
    return detail;
  }

  async function submitProductForReview(userId: string, productId: string) {
    const { company, detail } = await requireOwnedProduct(userId, productId, "products:write");
    if (company.status !== "approved") {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: "Your company must be verified and approved before submitting products"
      });
    }
    if (detail.product.status !== "draft" && detail.product.status !== "rejected") {
      throw createAppError({
        code: "INVALID_STATE_TRANSITION",
        statusCode: 409,
        message: `Product in status '${detail.product.status}' cannot be submitted for review`
      });
    }
    if (detail.variants.length === 0) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Add at least one variant before submitting"
      });
    }

    const updated = await repo.setProductStatus({
      productId,
      status: "pending_review",
      actorId: userId,
      action: "submit"
    });
    return updated!;
  }

  async function changeSellerProductStatus(
    userId: string,
    productId: string,
    nextStatus: "live" | "paused" | "archived"
  ) {
    const { detail } = await requireOwnedProduct(userId, productId, "products:write");
    const current = detail.product.status;

    const allowed: Record<string, string[]> = {
      draft: ["archived"],
      rejected: ["archived"],
      approved: ["live", "paused", "archived"],
      live: ["paused", "archived"],
      paused: ["live", "archived"]
    };

    if (!allowed[current]?.includes(nextStatus)) {
      throw createAppError({
        code: "INVALID_STATE_TRANSITION",
        statusCode: 409,
        message: `Cannot transition product from '${current}' to '${nextStatus}'`
      });
    }

    const saved = await repo.setProductStatus({
      productId,
      status: nextStatus,
      actorId: userId,
      action: "submit",
      metadata: { previousStatus: current, nextStatus }
    });
    return saved!;
  }

  async function suggestForProduct(userId: string, productId: string) {
    const { detail } = await requireOwnedProduct(userId, productId, "products:write");
    return analyzeListingDraft({
      title: detail.product.title,
      description: detail.product.description,
      brand: detail.product.brand
    });
  }

  return {
    createProduct,
    listSellerProducts,
    getSellerProduct,
    updateProduct,
    updatePriceStock,
    deleteProduct,
    submitProductForReview,
    changeSellerProductStatus,
    suggestForProduct,
    addImage,
    reorderImages,
    previewAndSaveCsvImport,
    confirmCsvImport,
    listLiveProducts,
    getLiveProductBySlug
  };
}

export type ProductService = ReturnType<typeof createProductService>;
