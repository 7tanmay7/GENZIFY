import { createHash } from "node:crypto";
import {
  buildPageMeta,
  clampPageSize,
  createAppError,
  decodeCursor
} from "@genzify/shared";
import type { CacheClient } from "../../lib/cache.js";
import type { SearchRepository, SearchSort } from "./repository.js";
import { DEFAULT_HINGLISH_SYNONYMS, expandQueryWithSynonyms } from "./synonyms.js";

export interface SearchServiceDeps {
  repo: SearchRepository;
  cache: CacheClient;
  vectorSearch?: (queryText: string, limit: number) => Promise<string[]>;
}

export function createSearchService(deps: SearchServiceDeps) {
  const { repo, cache } = deps;

  async function getSynonyms() {
    const dbRows = await repo.loadSynonyms().catch(() => []);
    return dbRows.length > 0 ? dbRows : DEFAULT_HINGLISH_SYNONYMS;
  }

  async function search(input: {
    q?: string | undefined;
    categoryId?: string | undefined;
    brand?: string | undefined;
    minPricePaise?: number | undefined;
    maxPricePaise?: number | undefined;
    minRating?: number | undefined;
    inStockOnly?: boolean | undefined;
    sort?: SearchSort | undefined;
    cursor?: string | undefined;
    limit?: number | undefined;
  }) {
    const limit = clampPageSize(input.limit);
    const sort: SearchSort = input.sort ?? (input.q ? "relevance" : "newest");
    const decoded = input.cursor ? decodeCursor(input.cursor) : null;
    if (input.cursor && !decoded) {
      throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: "Invalid cursor" });
    }

    const cacheKey = `search:${createHash("sha256").update(JSON.stringify({ ...input, limit, sort })).digest("hex").slice(0, 24)}`;
    const cached = await cache.getJson<{
      rows: unknown[];
      meta: { nextCursor: string | null; hasMore: boolean };
      mode: string;
    }>(cacheKey);
    if (cached) {
      return cached;
    }

    const synonyms = await getSynonyms();
    const { normalized, expandedTerms } = expandQueryWithSynonyms(input.q ?? "", synonyms);

    const items = await repo.searchProducts({
      expandedTerms,
      rawQuery: normalized,
      categoryId: input.categoryId,
      brand: input.brand,
      minPricePaise: input.minPricePaise,
      maxPricePaise: input.maxPricePaise,
      minRating: input.minRating,
      inStockOnly: input.inStockOnly,
      sort,
      limit,
      cursor: decoded ?? undefined
    });

    const page = buildPageMeta(items, limit, (p) => {
      if (sort === "price_asc" || sort === "price_desc") return p.minPricePaise;
      if (sort === "rating_desc") return p.ratingAvg;
      return p.createdAt.toISOString();
    });

    const payload = {
      rows: page.rows,
      meta: { nextCursor: page.nextCursor, hasMore: page.hasMore },
      mode: "keyword_fts_trgm"
    };
    await cache.setJson(cacheKey, payload, 30);
    return payload;
  }

  async function autocomplete(rawQuery: string) {
    const synonyms = await getSynonyms();
    const { normalized, expandedTerms } = expandQueryWithSynonyms(rawQuery, synonyms);
    if (!normalized) return [];

    const cacheKey = `ac:${normalized}`;
    const cached = await cache.getJson<unknown[]>(cacheKey);
    if (cached) return cached;

    const suggestions = await repo.autocomplete(expandedTerms, normalized, 8);
    await cache.setJson(cacheKey, suggestions, 60);
    return suggestions;
  }

  return { search, autocomplete };
}

export type SearchService = ReturnType<typeof createSearchService>;
