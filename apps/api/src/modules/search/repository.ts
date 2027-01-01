import { and, asc, desc, eq, gte, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { schema } from "@genzify/db";
import type { AppDb } from "../auth/repository.js";
import type { SynonymEntry } from "./synonyms.js";

export type SearchSort = "relevance" | "price_asc" | "price_desc" | "rating_desc" | "newest";

export interface SearchFilterInput {
  expandedTerms: string[];
  rawQuery: string;
  categoryId?: string | undefined;
  brand?: string | undefined;
  minPricePaise?: number | undefined;
  maxPricePaise?: number | undefined;
  minRating?: number | undefined;
  inStockOnly?: boolean | undefined;
  sort: SearchSort;
  limit: number;
  cursor?: { sortValue: string | number; id: string } | undefined;
}

export interface SearchHitRow {
  id: string;
  slug: string;
  title: string;
  brand: string;
  categoryId: string;
  companyId: string;
  minPricePaise: number;
  hasInStock: boolean;
  ratingAvg: string;
  ratingCount: number;
  createdAt: Date;
}

export function createSearchRepository(db: AppDb) {
  async function loadSynonyms(): Promise<SynonymEntry[]> {
    const rows = await db
      .select({
        term: schema.searchSynonyms.term,
        canonicalTerms: schema.searchSynonyms.canonicalTerms,
        lang: schema.searchSynonyms.lang
      })
      .from(schema.searchSynonyms);
    return rows.map((r) => ({
      term: r.term,
      canonicalTerms: r.canonicalTerms,
      lang: r.lang as "en" | "hi" | "hinglish"
    }));
  }

  function buildFilterConditions(input: SearchFilterInput): SQL[] {
    const conditions: SQL[] = [
      eq(schema.products.status, "live"),
      isNull(schema.products.deletedAt)
    ];

    if (input.categoryId) {
      conditions.push(eq(schema.products.categoryId, input.categoryId));
    }
    if (input.brand) {
      conditions.push(sql`LOWER(${schema.products.brand}) = LOWER(${input.brand})`);
    }
    if (input.minPricePaise !== undefined) {
      conditions.push(gte(schema.products.minPricePaise, input.minPricePaise));
    }
    if (input.maxPricePaise !== undefined) {
      conditions.push(lte(schema.products.minPricePaise, input.maxPricePaise));
    }
    if (input.minRating !== undefined) {
      conditions.push(gte(schema.products.ratingAvg, input.minRating.toFixed(2)));
    }
    if (input.inStockOnly) {
      conditions.push(eq(schema.products.hasInStock, true));
    }

    if (input.rawQuery) {
      const ftsBranches = input.expandedTerms.map(
        (term) => sql`${schema.products.searchTsv} @@ plainto_tsquery('english', ${term})`
      );
      const trgmBranches = input.expandedTerms.map(
        (term) =>
          sql`(${term} <% ${schema.products.title} OR ${schema.products.title} % ${term} OR ${schema.products.brand} % ${term} OR word_similarity(${term}, ${schema.products.title}) > 0.45 OR similarity(${schema.products.title}, ${term}) > 0.25)`
      );
      conditions.push(sql`(${sql.join([...ftsBranches, ...trgmBranches], sql` OR `)})`);
    }

    return conditions;
  }

  async function searchProducts(input: SearchFilterInput): Promise<SearchHitRow[]> {
    const conditions = buildFilterConditions(input);

    if (input.cursor) {
      if (input.sort === "price_asc") {
        const val = Number(input.cursor.sortValue);
        conditions.push(
          or(
            sql`${schema.products.minPricePaise} > ${val}`,
            and(
              eq(schema.products.minPricePaise, val),
              sql`${schema.products.id} > ${input.cursor.id}`
            )
          )!
        );
      } else if (input.sort === "price_desc") {
        const val = Number(input.cursor.sortValue);
        conditions.push(
          or(
            lt(schema.products.minPricePaise, val),
            and(eq(schema.products.minPricePaise, val), lt(schema.products.id, input.cursor.id))
          )!
        );
      } else if (input.sort === "rating_desc") {
        const val = String(input.cursor.sortValue);
        conditions.push(
          or(
            sql`${schema.products.ratingAvg} < ${val}::numeric`,
            and(
              sql`${schema.products.ratingAvg} = ${val}::numeric`,
              lt(schema.products.id, input.cursor.id)
            )
          )!
        );
      } else {
        const cursorDate = new Date(String(input.cursor.sortValue));
        conditions.push(
          or(
            lt(schema.products.createdAt, cursorDate),
            and(
              eq(schema.products.createdAt, cursorDate),
              lt(schema.products.id, input.cursor.id)
            )
          )!
        );
      }
    }

    const orderBy = (() => {
      switch (input.sort) {
        case "price_asc":
          return [asc(schema.products.minPricePaise), asc(schema.products.id)];
        case "price_desc":
          return [desc(schema.products.minPricePaise), desc(schema.products.id)];
        case "rating_desc":
          return [desc(schema.products.ratingAvg), desc(schema.products.id)];
        case "relevance":
          if (input.rawQuery) {
            return [
              desc(
                sql`COALESCE(ts_rank(${schema.products.searchTsv}, plainto_tsquery('english', ${input.rawQuery})), 0) + similarity(${schema.products.title}, ${input.rawQuery})`
              ),
              desc(schema.products.id)
            ];
          }
          return [desc(schema.products.createdAt), desc(schema.products.id)];
        case "newest":
        default:
          return [desc(schema.products.createdAt), desc(schema.products.id)];
      }
    })();

    return db
      .select({
        id: schema.products.id,
        slug: schema.products.slug,
        title: schema.products.title,
        brand: schema.products.brand,
        categoryId: schema.products.categoryId,
        companyId: schema.products.companyId,
        minPricePaise: schema.products.minPricePaise,
        hasInStock: schema.products.hasInStock,
        ratingAvg: schema.products.ratingAvg,
        ratingCount: schema.products.ratingCount,
        createdAt: schema.products.createdAt
      })
      .from(schema.products)
      .where(and(...conditions))
      .orderBy(...orderBy)
      .limit(input.limit + 1);
  }

  async function autocomplete(expandedTerms: string[], rawQuery: string, limit = 8) {
    if (!rawQuery) return [];
    const prefix = `${rawQuery}%`;
    const trgmMatches = expandedTerms.map(
      (term) => sql`similarity(${schema.products.title}, ${term}) > 0.2`
    );

    return db
      .select({
        id: schema.products.id,
        slug: schema.products.slug,
        title: schema.products.title,
        brand: schema.products.brand,
        minPricePaise: schema.products.minPricePaise
      })
      .from(schema.products)
      .where(
        and(
          eq(schema.products.status, "live"),
          isNull(schema.products.deletedAt),
          sql`(${schema.products.title} ILIKE ${prefix} OR ${sql.join(trgmMatches, sql` OR `)})`
        )
      )
      .orderBy(desc(sql`similarity(${schema.products.title}, ${rawQuery})`), asc(schema.products.title))
      .limit(limit);
  }

  async function explainSearch(queryText: string): Promise<string[]> {
    const result = await db.execute(
      sql`EXPLAIN ANALYZE SELECT id, title, min_price_paise FROM products WHERE status = 'live' AND deleted_at IS NULL AND (search_tsv @@ plainto_tsquery('english', ${queryText}) OR similarity(title, ${queryText}) > 0.25) ORDER BY created_at DESC, id DESC LIMIT 20`
    );
    const rows = (result as unknown as { rows?: Array<{ "QUERY PLAN"?: string }> }).rows ?? [];
    return rows.map((r) => r["QUERY PLAN"] ?? JSON.stringify(r));
  }

  return { loadSynonyms, searchProducts, autocomplete, explainSearch };
}

export type SearchRepository = ReturnType<typeof createSearchRepository>;
