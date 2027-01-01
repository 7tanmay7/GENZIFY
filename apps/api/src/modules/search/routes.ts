import type { FastifyInstance } from "fastify";
import { createAppError } from "@genzify/shared";
import type { SearchSort } from "./repository.js";
import type { SearchService } from "./service.js";

const VALID_SORTS = new Set<SearchSort>(["relevance", "price_asc", "price_desc", "rating_desc", "newest"]);

export async function registerSearchRoutes(
  app: FastifyInstance,
  searchService: SearchService
): Promise<void> {
  app.get<{
    Querystring: {
      q?: string;
      categoryId?: string;
      brand?: string;
      minPricePaise?: string;
      maxPricePaise?: string;
      minRating?: string;
      inStock?: string;
      sort?: string;
      cursor?: string;
      limit?: string;
    };
  }>("/api/v1/search", async (req) => {
    const sort = req.query.sort as SearchSort | undefined;
    if (sort && !VALID_SORTS.has(sort)) {
      throw createAppError({
        code: "VALIDATION_ERROR",
        statusCode: 400,
        message: `Invalid sort option: ${sort}`
      });
    }

    const toNum = (v: string | undefined) => {
      if (v === undefined || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };

    const result = await searchService.search({
      q: req.query.q,
      categoryId: req.query.categoryId,
      brand: req.query.brand,
      minPricePaise: toNum(req.query.minPricePaise),
      maxPricePaise: toNum(req.query.maxPricePaise),
      minRating: toNum(req.query.minRating),
      inStockOnly: req.query.inStock === "true",
      sort,
      cursor: req.query.cursor,
      limit: toNum(req.query.limit)
    });

    return {
      data: result.rows,
      meta: { ...result.meta, mode: result.mode },
      requestId: String(req.id)
    };
  });

  app.get<{ Querystring: { q?: string } }>("/api/v1/search/autocomplete", async (req) => {
    const suggestions = await searchService.autocomplete(req.query.q ?? "");
    return { data: { suggestions }, requestId: String(req.id) };
  });
}
