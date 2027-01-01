import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as OTPAuth from "otpauth";
import { schema } from "@genzify/db";
import { loadEnv } from "../../config/env.js";
import type { EmailMessage } from "../../lib/email.js";
import { createLocalPrivateStorageSigner } from "../../lib/storage.js";
import { buildApp } from "../../app.js";
import { createAuthRepository } from "../auth/repository.js";
import { createAuthService } from "../auth/service.js";
import { createCompanyRepository } from "../companies/repository.js";
import { createCompanyService } from "../companies/service.js";
import { createCategoryRepository } from "../categories/repository.js";
import { createCategoryService } from "../categories/service.js";
import { createProductRepository } from "./repository.js";
import { createProductService } from "./service.js";
import { createTestDb, type TestDbHandle } from "../../test/test-db.js";

function extractToken(text: string): string {
  const m = text.match(/token=([A-Za-z0-9_-]+)/);
  if (!m?.[1]) throw new Error("Token missing");
  return m[1];
}

describe("products, categories & uploads endpoints (integration)", () => {
  let testDb: TestDbHandle;
  const sentEmails: EmailMessage[] = [];
  const env = loadEnv({
    NODE_ENV: "test",
    PORT: "4000",
    LOG_LEVEL: "silent",
    WEB_URL: "http://localhost:3000",
    API_URL: "http://localhost:4000"
  });

  async function buildTestApp() {
    const authRepo = createAuthRepository(testDb.db);
    const authService = createAuthService({
      repo: authRepo,
      env,
      emailSender: { send: async (m) => void sentEmails.push(m) }
    });
    const companyRepo = createCompanyRepository(testDb.db);
    const storage = createLocalPrivateStorageSigner(env.API_URL, env.CSRF_SECRET);
    const companyService = createCompanyService({ repo: companyRepo, authRepo, storage, env });
    const categoryRepo = createCategoryRepository(testDb.db);
    const categoryService = createCategoryService(categoryRepo);
    const productRepo = createProductRepository(testDb.db);
    const productService = createProductService({ repo: productRepo, companyRepo, categoryRepo });

    const app = await buildApp({
      env,
      authService,
      companyService,
      companyRepoForUploads: companyRepo,
      categoryService,
      productService,
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });

    return { app };
  }

  async function createVerifiedSeller(
    app: Awaited<ReturnType<typeof buildTestApp>>["app"],
    email: string,
    brand: string
  ) {
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email, password: "Str0ng!Password", name: brand, role: "seller" }
    });
    const msg = [...sentEmails].reverse().find((m) => m.to === email);
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/verify-email",
      payload: { token: extractToken(msg!.text) }
    });
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "Str0ng!Password" }
    });
    const token = login.json().data.accessToken as string;
    const co = await app.inject({
      method: "POST",
      url: "/api/v1/companies",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        legalName: `${brand} Pvt Ltd`,
        brandName: brand,
        businessType: "private_limited",
        address: { line1: "12 MG Road", city: "Pune", state: "MH", pincode: "411001" }
      }
    });
    return { token, companyId: co.json().data.company.id as string };
  }

  async function createAdminToken(
    app: Awaited<ReturnType<typeof buildTestApp>>["app"],
    email: string
  ) {
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email, password: "Admin!Password1", name: "Cat Admin" }
    });
    await testDb.db.update(schema.users).set({ role: "admin" }).where(eq(schema.users.email, email));
    const ch = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "Admin!Password1" }
    });
    const pendingToken = ch.json().data.pendingToken as string;
    const setup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/admin/totp/setup",
      payload: { pendingToken }
    });
    const code = new OTPAuth.TOTP({
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(setup.json().data.secret as string)
    }).generate();
    const ok = await app.inject({
      method: "POST",
      url: "/api/v1/auth/admin/totp/verify",
      payload: { pendingToken, code }
    });
    return ok.json().data.accessToken as string;
  }

  beforeAll(async () => {
    testDb = await createTestDb();
  }, 30_000);

  afterAll(async () => {
    await testDb?.close();
  });

  it("handles categories, presigned uploads, product CRUD, image limits/reorder, cross-seller isolation, live revisions, and CSV import", async () => {
    const { app } = await buildTestApp();
    const adminToken = await createAdminToken(app, "prod-admin@genzify.local");
    const sellerA = await createVerifiedSeller(app, "seller-a@shop.in", "Alpha Store");
    const sellerB = await createVerifiedSeller(app, "seller-b@shop.in", "Beta Store");

    // Admin creates category; seller cannot
    const denyCat = await app.inject({
      method: "POST",
      url: "/api/v1/admin/categories",
      headers: { authorization: `Bearer ${sellerA.token}` },
      payload: { name: "Groceries" }
    });
    expect(denyCat.statusCode).toBe(403);

    const catRes = await app.inject({
      method: "POST",
      url: "/api/v1/admin/categories",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: "Groceries" }
    });
    expect(catRes.statusCode).toBe(201);
    const categoryId = catRes.json().data.category.id as string;

    // Presign & upload ownership check
    const presign = await app.inject({
      method: "POST",
      url: "/api/v1/uploads/presign",
      headers: { authorization: `Bearer ${sellerA.token}` },
      payload: { purpose: "product_image", mimeType: "image/webp", sizeBytes: 10240 }
    });
    expect(presign.statusCode).toBe(200);
    const storageKeyA = presign.json().data.storageKey as string;
    expect(storageKeyA).toContain(`products/${sellerA.companyId}/`);

    const wrongOwnerComplete = await app.inject({
      method: "POST",
      url: "/api/v1/uploads/complete",
      headers: { authorization: `Bearer ${sellerB.token}` },
      payload: { purpose: "product_image", storageKey: storageKeyA }
    });
    expect(wrongOwnerComplete.statusCode).toBe(403);

    // Reject selling price > MRP
    const badPrice = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers: { authorization: `Bearer ${sellerA.token}` },
      payload: {
        title: "Organic Milk 1L",
        description: "Fresh organic farm milk delivered cold",
        brand: "FarmPure",
        categoryId,
        variants: [{ sku: "MILK-1L-BAD", mrpPaise: 6000, sellingPricePaise: 8000, stock: 10 }]
      }
    });
    expect(badPrice.statusCode).toBe(400);

    // Valid product create
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers: { authorization: `Bearer ${sellerA.token}` },
      payload: {
        title: "Organic Milk 1L",
        description: "Fresh organic farm milk delivered cold",
        brand: "FarmPure",
        categoryId,
        taxRateBps: 500,
        variants: [{ sku: "MILK-1L-01", mrpPaise: 8000, sellingPricePaise: 6500, stock: 15 }]
      }
    });
    expect(created.statusCode).toBe(201);
    const productId = created.json().data.product.id as string;
    const variantId = created.json().data.variants[0].id as string;

    // Cross-seller isolation
    const crossRead = await app.inject({
      method: "GET",
      url: `/api/v1/products/seller/${productId}`,
      headers: { authorization: `Bearer ${sellerB.token}` }
    });
    expect(crossRead.statusCode).toBe(403);

    const crossDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/products/seller/${productId}`,
      headers: { authorization: `Bearer ${sellerB.token}` }
    });
    expect(crossDelete.statusCode).toBe(403);

    // Image upload limit (8 max) and reorder
    const imageIds: string[] = [];
    for (let i = 0; i < 8; i++) {
      const img = await app.inject({
        method: "POST",
        url: `/api/v1/products/seller/${productId}/images`,
        headers: { authorization: `Bearer ${sellerA.token}` },
        payload: { storageKey: `products/${sellerA.companyId}/img-${i}.webp`, altText: `Img ${i}` }
      });
      expect(img.statusCode).toBe(201);
      imageIds.push(img.json().data.image.id as string);
    }
    const ninth = await app.inject({
      method: "POST",
      url: `/api/v1/products/seller/${productId}/images`,
      headers: { authorization: `Bearer ${sellerA.token}` },
      payload: { storageKey: `products/${sellerA.companyId}/img-9.webp` }
    });
    expect(ninth.statusCode).toBe(400);

    const reversed = [...imageIds].reverse();
    const reordered = await app.inject({
      method: "PUT",
      url: `/api/v1/products/seller/${productId}/images/order`,
      headers: { authorization: `Bearer ${sellerA.token}` },
      payload: { imageIds: reversed }
    });
    expect(reordered.statusCode).toBe(200);
    expect(reordered.json().data.images[0].id).toBe(reversed[0]);

    // Simulate live product: title edit queues revision, price/stock applies immediately & logs
    await testDb.db
      .update(schema.products)
      .set({ status: "live" })
      .where(eq(schema.products.id, productId));

    const liveEdit = await app.inject({
      method: "PATCH",
      url: `/api/v1/products/seller/${productId}`,
      headers: { authorization: `Bearer ${sellerA.token}` },
      payload: { title: "Updated Organic Milk 1L" }
    });
    expect(liveEdit.statusCode).toBe(200);
    expect(liveEdit.json().data.mode).toBe("revision_queued");
    expect(liveEdit.json().data.product.title).toBe("Organic Milk 1L");

    const priceUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/products/seller/${productId}/price-stock`,
      headers: { authorization: `Bearer ${sellerA.token}` },
      payload: { variantId, sellingPricePaise: 6200, stock: 25 }
    });
    expect(priceUpdate.statusCode).toBe(200);
    expect(priceUpdate.json().data.variants[0].sellingPricePaise).toBe(6200);
    expect(priceUpdate.json().data.variants[0].availableQty).toBe(25);

    const logs = await testDb.db
      .select()
      .from(schema.productPriceStockLogs)
      .where(eq(schema.productPriceStockLogs.variantId, variantId));
    expect(logs).toHaveLength(1);

    // Public catalog lists live product
    const pubList = await app.inject({ method: "GET", url: "/api/v1/products" });
    expect(pubList.statusCode).toBe(200);
    expect(pubList.json().data).toHaveLength(1);

    // Bulk CSV preview & confirm
    const csvText = [
      "title,brand,category_slug,sku,mrp_rupees,selling_price_rupees,tax_rate_percent,stock",
      "Chakki Fresh Atta 5kg,GrainCo,groceries,ATTA-CSV-1,290,250,5,30",
      "Bad Row,GrainCo,missing,BAD-CSV-1,100,120,5,1"
    ].join("\n");
    const previewRes = await app.inject({
      method: "POST",
      url: "/api/v1/products/seller/bulk-import/preview",
      headers: { authorization: `Bearer ${sellerA.token}` },
      payload: { csvText }
    });
    expect(previewRes.statusCode).toBe(201);
    expect(previewRes.json().data.preview.validRows).toHaveLength(1);
    expect(previewRes.json().data.preview.errorRows).toBe(1);
    const jobId = previewRes.json().data.job.id as string;

    const confirmRes = await app.inject({
      method: "POST",
      url: `/api/v1/products/seller/bulk-import/${jobId}/confirm`,
      headers: { authorization: `Bearer ${sellerA.token}` },
      payload: { csvText }
    });
    expect(confirmRes.statusCode).toBe(200);
    expect(confirmRes.json().data.job.successRows).toBe(1);

    // Soft delete hides product from public & seller lists
    const del = await app.inject({
      method: "DELETE",
      url: `/api/v1/products/seller/${productId}`,
      headers: { authorization: `Bearer ${sellerA.token}` }
    });
    expect(del.statusCode).toBe(200);

    const afterDelPub = await app.inject({ method: "GET", url: "/api/v1/products" });
    expect(afterDelPub.json().data).toHaveLength(0);

    await app.close();
  });
});
