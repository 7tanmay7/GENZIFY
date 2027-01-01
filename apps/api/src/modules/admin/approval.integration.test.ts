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
import { createProductRepository } from "../products/repository.js";
import { createProductService } from "../products/service.js";
import { createAdminRepository } from "./repository.js";
import { createAdminService } from "./service.js";
import { createTestDb, type TestDbHandle } from "../../test/test-db.js";

function extractToken(text: string): string {
  const m = text.match(/token=([A-Za-z0-9_-]+)/);
  if (!m?.[1]) throw new Error("Token missing");
  return m[1];
}

describe("approval workflow, seller dashboard & admin ops (integration)", () => {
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
    const adminRepo = createAdminRepository(testDb.db);
    const adminService = createAdminService({ repo: adminRepo, productRepo });

    const app = await buildApp({
      env,
      authService,
      companyService,
      companyRepoForUploads: companyRepo,
      categoryService,
      productService,
      adminService,
      adminRepoForDashboard: adminRepo,
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });

    return { app };
  }

  async function setupActor(
    app: Awaited<ReturnType<typeof buildTestApp>>["app"],
    email: string,
    role: "seller" | "admin"
  ) {
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email, password: "Str0ng!Password", name: email, role: "seller" }
    });
    const msg = [...sentEmails].reverse().find((m) => m.to === email);
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/verify-email",
      payload: { token: extractToken(msg!.text) }
    });

    if (role === "admin") {
      await testDb.db.update(schema.users).set({ role: "admin" }).where(eq(schema.users.email, email));
      const ch = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email, password: "Str0ng!Password" }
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
      const verified = await app.inject({
        method: "POST",
        url: "/api/v1/auth/admin/totp/verify",
        payload: { pendingToken, code }
      });
      return verified.json().data.accessToken as string;
    }

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "Str0ng!Password" }
    });
    return login.json().data.accessToken as string;
  }

  beforeAll(async () => {
    testDb = await createTestDb();
  }, 30_000);

  afterAll(async () => {
    await testDb?.close();
  });

  it("enforces full approval lifecycle, side-by-side revision diff, seller dashboard, and admin controls", async () => {
    const { app } = await buildTestApp();
    const adminToken = await setupActor(app, "ops-admin@genzify.local", "admin");
    const sellerToken = await setupActor(app, "ops-seller@shop.in", "seller");

    const cat = await app.inject({
      method: "POST",
      url: "/api/v1/admin/categories",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: "Snacks" }
    });
    const categoryId = cat.json().data.category.id as string;

    const co = await app.inject({
      method: "POST",
      url: "/api/v1/companies",
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: {
        legalName: "Crunch Foods Pvt Ltd",
        brandName: "CrunchCo",
        businessType: "private_limited",
        address: { line1: "10 FC Road", city: "Pune", state: "MH", pincode: "411004" }
      }
    });
    const companyId = co.json().data.company.id as string;

    const prod = await app.inject({
      method: "POST",
      url: "/api/v1/products",
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: {
        title: "Roasted Makhana 100g",
        description: "Lightly salted guaranteed cure fox nuts snack",
        brand: "CrunchCo",
        categoryId,
        variants: [{ sku: "MAKH-100G", mrpPaise: 15000, sellingPricePaise: 12000, stock: 3 }]
      }
    });
    const productId = prod.json().data.product.id as string;

    // Draft cannot jump directly to live
    const skipReview = await app.inject({
      method: "POST",
      url: `/api/v1/products/seller/${productId}/status`,
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: { status: "live" }
    });
    expect(skipReview.statusCode).toBe(409);

    // Unapproved company cannot submit product
    const unapprovedSubmit = await app.inject({
      method: "POST",
      url: `/api/v1/products/seller/${productId}/submit`,
      headers: { authorization: `Bearer ${sellerToken}` }
    });
    expect(unapprovedSubmit.statusCode).toBe(403);

    // AI suggestion flags risky claim & requires human approval
    const ai = await app.inject({
      method: "POST",
      url: `/api/v1/products/seller/${productId}/ai-suggest`,
      headers: { authorization: `Bearer ${sellerToken}` }
    });
    expect(ai.statusCode).toBe(200);
    expect(ai.json().data.humanApprovalRequired).toBe(true);
    expect(ai.json().data.riskFlags.length).toBeGreaterThan(0);

    // Admin approves company, seller submits product
    await app.inject({
      method: "POST",
      url: `/api/v1/admin/companies/${companyId}/decision`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { decision: "approve" }
    });

    const submitted = await app.inject({
      method: "POST",
      url: `/api/v1/products/seller/${productId}/submit`,
      headers: { authorization: `Bearer ${sellerToken}` }
    });
    expect(submitted.statusCode).toBe(200);
    expect(submitted.json().data.product.status).toBe("pending_review");

    // Admin reject requires reason
    const badReject = await app.inject({
      method: "POST",
      url: `/api/v1/admin/products/${productId}/decision`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { decision: "reject" }
    });
    expect(badReject.statusCode).toBe(400);

    // Reject -> fix -> resubmit -> approve
    const rejected = await app.inject({
      method: "POST",
      url: `/api/v1/admin/products/${productId}/decision`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { decision: "reject", reason: "Remove medical claim from description" }
    });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json().data.product.status).toBe("rejected");

    await app.inject({
      method: "PATCH",
      url: `/api/v1/products/seller/${productId}`,
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: { description: "Lightly salted crunchy roasted fox nuts snack" }
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/products/seller/${productId}/submit`,
      headers: { authorization: `Bearer ${sellerToken}` }
    });

    const approved = await app.inject({
      method: "POST",
      url: `/api/v1/admin/products/${productId}/decision`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { decision: "approve", publishImmediately: true }
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().data.product.status).toBe("live");

    // Edit live product -> revision queued -> side-by-side diff -> admin approve
    await app.inject({
      method: "PATCH",
      url: `/api/v1/products/seller/${productId}`,
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: { title: "Peri Peri Roasted Makhana 100g" }
    });

    const diffRes = await app.inject({
      method: "GET",
      url: `/api/v1/admin/products/${productId}/diff`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(diffRes.statusCode).toBe(200);
    expect(diffRes.json().data.changes).toEqual([
      {
        field: "title",
        current: "Roasted Makhana 100g",
        proposed: "Peri Peri Roasted Makhana 100g"
      }
    ]);

    const revApproved = await app.inject({
      method: "POST",
      url: `/api/v1/admin/products/${productId}/decision`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { decision: "approve" }
    });
    expect(revApproved.statusCode).toBe(200);
    expect(revApproved.json().data.target).toBe("revision");
    expect(revApproved.json().data.product.title).toBe("Peri Peri Roasted Makhana 100g");

    // Pause and resume
    const paused = await app.inject({
      method: "POST",
      url: `/api/v1/products/seller/${productId}/status`,
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: { status: "paused" }
    });
    expect(paused.json().data.product.status).toBe("paused");

    const resumed = await app.inject({
      method: "POST",
      url: `/api/v1/products/seller/${productId}/status`,
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: { status: "live" }
    });
    expect(resumed.json().data.product.status).toBe("live");

    // Seller dashboard shows product & low stock alert (stock 3 <= default threshold 5)
    const sellerDash = await app.inject({
      method: "GET",
      url: "/api/v1/companies/me/dashboard",
      headers: { authorization: `Bearer ${sellerToken}` }
    });
    expect(sellerDash.statusCode).toBe(200);
    expect(sellerDash.json().data.totalProducts).toBe(1);
    expect(sellerDash.json().data.lowStockCount).toBe(1);

    // Admin overview, users, audit log
    const overview = await app.inject({
      method: "GET",
      url: "/api/v1/admin/overview",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(overview.statusCode).toBe(200);
    expect(overview.json().data.liveProducts).toBe(1);

    const audits = await app.inject({
      method: "GET",
      url: "/api/v1/admin/audit-logs",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(audits.statusCode).toBe(200);
    expect(audits.json().data.length).toBeGreaterThanOrEqual(4);

    // Buyer/seller cannot access admin overview
    const sellerDeny = await app.inject({
      method: "GET",
      url: "/api/v1/admin/overview",
      headers: { authorization: `Bearer ${sellerToken}` }
    });
    expect(sellerDeny.statusCode).toBe(403);

    await app.close();
  });
});
