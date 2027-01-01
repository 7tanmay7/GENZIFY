import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@genzify/db";
import { loadEnv } from "../../config/env.js";
import { createNoopCache } from "../../lib/cache.js";
import { buildApp } from "../../app.js";
import { createAuthRepository } from "../auth/repository.js";
import { createAuthService } from "../auth/service.js";
import { createCompanyRepository } from "../companies/repository.js";
import { createCategoryRepository } from "../categories/repository.js";
import { createProductRepository } from "../products/repository.js";
import { createSearchRepository } from "./repository.js";
import { createSearchService } from "./service.js";
import { mergeWithRrf } from "./rrf.js";
import { DEFAULT_HINGLISH_SYNONYMS, expandQueryWithSynonyms } from "./synonyms.js";
import { createTestDb, type TestDbHandle } from "../../test/test-db.js";

describe("search, Hinglish synonyms, RRF & cursor pagination", () => {
  let testDb: TestDbHandle;
  const env = loadEnv({
    NODE_ENV: "test",
    PORT: "4000",
    LOG_LEVEL: "silent",
    WEB_URL: "http://localhost:3000",
    API_URL: "http://localhost:4000"
  });

  beforeAll(async () => {
    testDb = await createTestDb();
  }, 30_000);

  afterAll(async () => {
    await testDb?.close();
  });

  it("expands Hinglish terms and merges ranked lists with RRF deterministically", () => {
    const exp = expandQueryWithSynonyms("doodh", DEFAULT_HINGLISH_SYNONYMS);
    expect(exp.expandedTerms).toContain("milk");
    expect(exp.expandedTerms).toContain("dairy");

    const merged = mergeWithRrf([
      ["p1", "p2", "p3"],
      ["p2", "p4", "p1"]
    ]);
    // p2 = 1/62 + 1/61 > p1 = 1/61 + 1/63
    expect(merged[0]?.id).toBe("p2");
    expect(merged[1]?.id).toBe("p1");
    expect(merged[0]!.score).toBeGreaterThan(merged[1]!.score);
  });

  it("searches by Hinglish synonym, typo tolerance, filters, sort, cursor pagination, and prints EXPLAIN ANALYZE", async () => {
    const authRepo = createAuthRepository(testDb.db);
    const authService = createAuthService({
      repo: authRepo,
      env,
      emailSender: { send: async () => {} }
    });
    const companyRepo = createCompanyRepository(testDb.db);
    const categoryRepo = createCategoryRepository(testDb.db);
    const productRepo = createProductRepository(testDb.db);
    const searchRepo = createSearchRepository(testDb.db);
    const searchService = createSearchService({ repo: searchRepo, cache: createNoopCache() });

    const app = await buildApp({
      env,
      authService,
      searchService,
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });

    const user = await authRepo.createUser({
      email: "search-seller@shop.in",
      passwordHash: "hash",
      name: "Search Seller",
      role: "seller",
      emailVerified: true
    });
    const co = await companyRepo.createCompanyWithOwner({
      legalName: "Daily Essentials Pvt Ltd",
      brandName: "DailyMart",
      slug: "dailymart-search",
      businessType: "private_limited",
      addressJson: { line1: "1 Main St", city: "Mumbai", state: "MH", pincode: "400001" },
      ownerUserId: user.id
    });
    const dairy = await categoryRepo.create({
      name: "Dairy",
      slug: "dairy-s",
      attributeSchema: {},
      sortOrder: 1
    });
    const staples = await categoryRepo.create({
      name: "Staples",
      slug: "staples-s",
      attributeSchema: {},
      sortOrder: 2
    });

    const p1 = await productRepo.createProductWithVariants({
      companyId: co.id,
      categoryId: dairy.id,
      title: "Fresh Farm Milk 1L",
      slug: "fresh-farm-milk-1l-s",
      description: "Pure toned dairy milk delivered chilled",
      brand: "FarmPure",
      attributes: {},
      taxRateBps: 500,
      variants: [{ sku: "S-MILK-1", mrpPaise: 7000, sellingPricePaise: 6200, stock: 20 }]
    });
    const p2 = await productRepo.createProductWithVariants({
      companyId: co.id,
      categoryId: staples.id,
      title: "Whole Wheat Atta 5kg",
      slug: "whole-wheat-atta-5kg-s",
      description: "Stone ground chakki fresh flour",
      brand: "GrainCo",
      attributes: {},
      taxRateBps: 500,
      variants: [{ sku: "S-ATTA-5", mrpPaise: 29900, sellingPricePaise: 25900, stock: 12 }]
    });
    const p3 = await productRepo.createProductWithVariants({
      companyId: co.id,
      categoryId: staples.id,
      title: "Premium Basmati Rice 1kg",
      slug: "basmati-rice-1kg-s",
      description: "Aged long grain aromatic rice",
      brand: "GrainCo",
      attributes: {},
      taxRateBps: 500,
      variants: [{ sku: "S-RICE-1", mrpPaise: 18000, sellingPricePaise: 15000, stock: 0 }]
    });

    for (const p of [p1, p2, p3]) {
      await testDb.db
        .update(schema.products)
        .set({ status: "live" })
        .where(eq(schema.products.id, p.product.id));
    }

    // Hinglish synonym search: "doodh" -> "milk"
    const doodh = await app.inject({ method: "GET", url: "/api/v1/search?q=doodh" });
    expect(doodh.statusCode).toBe(200);
    expect(doodh.json().data.map((r: { id: string }) => r.id)).toContain(p1.product.id);

    // Typo tolerance: "whol wheet" matches "Whole Wheat Atta"
    const typo = await app.inject({ method: "GET", url: "/api/v1/search?q=whol%20wheet" });
    expect(typo.statusCode).toBe(200);
    expect(typo.json().data.map((r: { id: string }) => r.id)).toContain(p2.product.id);

    // Filters: brand + inStock=true excludes out-of-stock rice
    const filtered = await app.inject({
      method: "GET",
      url: "/api/v1/search?brand=GrainCo&inStock=true"
    });
    expect(filtered.statusCode).toBe(200);
    expect(filtered.json().data).toHaveLength(1);
    expect(filtered.json().data[0].id).toBe(p2.product.id);

    // Cursor pagination (limit=2 -> nextCursor -> page 2)
    const page1 = await app.inject({ method: "GET", url: "/api/v1/search?sort=price_asc&limit=2" });
    expect(page1.statusCode).toBe(200);
    expect(page1.json().data).toHaveLength(2);
    expect(page1.json().meta.hasMore).toBe(true);
    expect(page1.json().data[0].minPricePaise).toBe(6200);

    const page2 = await app.inject({
      method: "GET",
      url: `/api/v1/search?sort=price_asc&limit=2&cursor=${encodeURIComponent(page1.json().meta.nextCursor)}`
    });
    expect(page2.statusCode).toBe(200);
    expect(page2.json().data).toHaveLength(1);
    expect(page2.json().meta.hasMore).toBe(false);

    // Autocomplete
    const ac = await app.inject({ method: "GET", url: "/api/v1/search/autocomplete?q=fre" });
    expect(ac.statusCode).toBe(200);
    expect(ac.json().data.suggestions[0].slug).toBe("fresh-farm-milk-1l-s");

    // Invalid sort rejected
    const badSort = await app.inject({ method: "GET", url: "/api/v1/search?sort=drop_table" });
    expect(badSort.statusCode).toBe(400);

    // Real EXPLAIN ANALYZE output
    const plan = await searchRepo.explainSearch("milk");
    expect(plan.length).toBeGreaterThan(0);
    console.log("EXPLAIN ANALYZE (search):\n" + plan.join("\n"));

    await app.close();
  });
});
