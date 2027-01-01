import type { FastifyInstance } from "fastify";
import { createAppError } from "@genzify/shared";
import type { AppEnv } from "../../config/env.js";
import { parseInput } from "../../lib/http.js";
import { createAuthHooks } from "../../plugins/auth-guard.js";
import type { ProductService } from "./service.js";
import {
  PRODUCT_STATUSES,
  attachProductImageSchema,
  bulkImportPreviewSchema,
  createProductSchema,
  reorderImagesSchema,
  sellerProductStatusSchema,
  updatePriceStockSchema,
  updateProductSchema
} from "./schemas.js";

export async function registerProductRoutes(
  app: FastifyInstance,
  productService: ProductService,
  env: Pick<AppEnv, "JWT_ACCESS_SECRET">
): Promise<void> {
  const { requireAuth } = createAuthHooks(env.JWT_ACCESS_SECRET);

  // Public live catalog
  app.get<{ Querystring: { categoryId?: string; cursor?: string; limit?: string } }>(
    "/api/v1/products",
    async (req) => {
      const limitNum = req.query.limit ? Number(req.query.limit) : undefined;
      const result = await productService.listLiveProducts({
        categoryId: req.query.categoryId,
        cursor: req.query.cursor,
        limit: Number.isFinite(limitNum) ? limitNum : undefined
      });
      return { data: result.rows, meta: result.meta, requestId: String(req.id) };
    }
  );

  app.get<{ Params: { slug: string } }>("/api/v1/products/:slug", async (req) => {
    const detail = await productService.getLiveProductBySlug(req.params.slug);
    return { data: detail, requestId: String(req.id) };
  });

  // Seller product CRUD
  app.get<{ Querystring: { status?: string; cursor?: string; limit?: string } }>(
    "/api/v1/products/seller",
    { preHandler: [requireAuth] },
    async (req) => {
      if (
        req.query.status !== undefined &&
        !(PRODUCT_STATUSES as readonly string[]).includes(req.query.status)
      ) {
        throw createAppError({
          code: "VALIDATION_ERROR",
          statusCode: 400,
          message: `Invalid product status filter: ${req.query.status}`
        });
      }
      const limitNum = req.query.limit ? Number(req.query.limit) : undefined;
      const result = await productService.listSellerProducts(req.auth!.userId, {
        status: req.query.status,
        cursor: req.query.cursor,
        limit: Number.isFinite(limitNum) ? limitNum : undefined
      });
      return { data: result.rows, meta: result.meta, requestId: String(req.id) };
    }
  );

  app.post("/api/v1/products", { preHandler: [requireAuth] }, async (req, reply) => {
    const input = parseInput(createProductSchema, req.body);
    const detail = await productService.createProduct(req.auth!.userId, input);
    reply.status(201).send({ data: detail, requestId: String(req.id) });
  });

  app.get<{ Params: { id: string } }>(
    "/api/v1/products/seller/:id",
    { preHandler: [requireAuth] },
    async (req) => {
      const detail = await productService.getSellerProduct(req.auth!.userId, req.params.id);
      return { data: detail, requestId: String(req.id) };
    }
  );

  app.patch<{ Params: { id: string } }>(
    "/api/v1/products/seller/:id",
    { preHandler: [requireAuth] },
    async (req) => {
      const input = parseInput(updateProductSchema, req.body);
      const result = await productService.updateProduct(req.auth!.userId, req.params.id, input);
      return { data: result, requestId: String(req.id) };
    }
  );

  app.patch<{ Params: { id: string } }>(
    "/api/v1/products/seller/:id/price-stock",
    { preHandler: [requireAuth] },
    async (req) => {
      const input = parseInput(updatePriceStockSchema, req.body);
      const detail = await productService.updatePriceStock(req.auth!.userId, req.params.id, input);
      return { data: detail, requestId: String(req.id) };
    }
  );

  app.delete<{ Params: { id: string } }>(
    "/api/v1/products/seller/:id",
    { preHandler: [requireAuth] },
    async (req) => {
      const result = await productService.deleteProduct(req.auth!.userId, req.params.id);
      return { data: result, requestId: String(req.id) };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/products/seller/:id/submit",
    { preHandler: [requireAuth] },
    async (req) => {
      const product = await productService.submitProductForReview(req.auth!.userId, req.params.id);
      return { data: { product }, requestId: String(req.id) };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/products/seller/:id/status",
    { preHandler: [requireAuth] },
    async (req) => {
      const input = parseInput(sellerProductStatusSchema, req.body);
      const product = await productService.changeSellerProductStatus(
        req.auth!.userId,
        req.params.id,
        input.status
      );
      return { data: { product }, requestId: String(req.id) };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/products/seller/:id/ai-suggest",
    { preHandler: [requireAuth] },
    async (req) => {
      const suggestion = await productService.suggestForProduct(req.auth!.userId, req.params.id);
      return { data: suggestion, requestId: String(req.id) };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/products/seller/:id/images",
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const input = parseInput(attachProductImageSchema, req.body);
      const image = await productService.addImage(req.auth!.userId, req.params.id, input);
      reply.status(201).send({ data: { image }, requestId: String(req.id) });
    }
  );

  app.put<{ Params: { id: string } }>(
    "/api/v1/products/seller/:id/images/order",
    { preHandler: [requireAuth] },
    async (req) => {
      const input = parseInput(reorderImagesSchema, req.body);
      const images = await productService.reorderImages(
        req.auth!.userId,
        req.params.id,
        input.imageIds
      );
      return { data: { images }, requestId: String(req.id) };
    }
  );

  app.post(
    "/api/v1/products/seller/bulk-import/preview",
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const input = parseInput(bulkImportPreviewSchema, req.body);
      const result = await productService.previewAndSaveCsvImport(req.auth!.userId, input);
      reply.status(201).send({ data: result, requestId: String(req.id) });
    }
  );

  app.post<{ Params: { jobId: string } }>(
    "/api/v1/products/seller/bulk-import/:jobId/confirm",
    { preHandler: [requireAuth] },
    async (req) => {
      const input = parseInput(bulkImportPreviewSchema, req.body);
      const result = await productService.confirmCsvImport(
        req.auth!.userId,
        req.params.jobId,
        input.csvText
      );
      return { data: { job: result }, requestId: String(req.id) };
    }
  );
}
