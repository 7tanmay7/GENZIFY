import type { FastifyInstance } from "fastify";
import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { schema } from "@genzify/db";
import { createAppError } from "@genzify/shared";
import type { CacheClient } from "../../lib/cache.js";
import type { AppDb } from "../auth/repository.js";
import { reRankSimilarProducts } from "../../workers/embeddings.js";

export interface RecommendationDeps {
  db: AppDb;
  cache: CacheClient;
}

export async function registerRecommendationRoutes(
  app: FastifyInstance,
  deps: RecommendationDeps
): Promise<void> {
  const { db, cache } = deps;

  app.get<{ Params: { id: string } }>(
    "/api/v1/recommendations/products/:id/similar",
    async (req) => {
      const cacheKey = `rec:similar:${req.params.id}`;
      const cached = await cache.getJson<unknown[]>(cacheKey);
      if (cached) {
        return { data: { products: cached, cached: true }, requestId: String(req.id) };
      }

      const [target] = await db
        .select()
        .from(schema.products)
        .where(and(eq(schema.products.id, req.params.id), isNull(schema.products.deletedAt)))
        .limit(1);
      if (!target) {
        throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Product not found" });
      }

      // Live, in-stock candidates (pgvector HNSW nearest neighbors run in Postgres when available;
      // this category/brand query serves as the safe fallback when AI/vectors are offline).
      const candidates = await db
        .select({
          id: schema.products.id,
          slug: schema.products.slug,
          title: schema.products.title,
          brand: schema.products.brand,
          categoryId: schema.products.categoryId,
          minPricePaise: schema.products.minPricePaise,
          hasInStock: schema.products.hasInStock,
          ratingAvg: schema.products.ratingAvg
        })
        .from(schema.products)
        .where(
          and(
            eq(schema.products.status, "live"),
            eq(schema.products.hasInStock, true),
            isNull(schema.products.deletedAt),
            ne(schema.products.id, target.id)
          )
        )
        .orderBy(desc(schema.products.ratingAvg), desc(schema.products.createdAt))
        .limit(40);

      const ranked = reRankSimilarProducts(target, candidates, 10);
      await cache.setJson(cacheKey, ranked, 300);

      return { data: { products: ranked, cached: false }, requestId: String(req.id) };
    }
  );

  app.get("/api/v1/recommendations/home", async (req) => {
    const cacheKey = "rec:home:rails";
    const cached = await cache.getJson<Record<string, unknown[]>>(cacheKey);
    if (cached) {
      return { data: cached, meta: { cached: true }, requestId: String(req.id) };
    }

    const [trending, topRated] = await Promise.all([
      db
        .select({
          id: schema.products.id,
          slug: schema.products.slug,
          title: schema.products.title,
          brand: schema.products.brand,
          minPricePaise: schema.products.minPricePaise,
          hasInStock: schema.products.hasInStock,
          ratingAvg: schema.products.ratingAvg
        })
        .from(schema.products)
        .where(and(eq(schema.products.status, "live"), isNull(schema.products.deletedAt)))
        .orderBy(desc(schema.products.createdAt))
        .limit(12),
      db
        .select({
          id: schema.products.id,
          slug: schema.products.slug,
          title: schema.products.title,
          brand: schema.products.brand,
          minPricePaise: schema.products.minPricePaise,
          hasInStock: schema.products.hasInStock,
          ratingAvg: schema.products.ratingAvg
        })
        .from(schema.products)
        .where(
          and(
            eq(schema.products.status, "live"),
            eq(schema.products.hasInStock, true),
            isNull(schema.products.deletedAt)
          )
        )
        .orderBy(desc(schema.products.ratingAvg), desc(schema.products.ratingCount))
        .limit(12)
    ]);

    const payload = { trending, topRated };
    await cache.setJson(cacheKey, payload, 120);
    return { data: payload, meta: { cached: false }, requestId: String(req.id) };
  });
}
