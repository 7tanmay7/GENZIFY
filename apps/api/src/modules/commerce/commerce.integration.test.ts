import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "@genzify/db";
import { loadEnv } from "../../config/env.js";
import { createTestRazorpayAdapter } from "../../lib/razorpay.js";
import { expireStaleReservations } from "../../workers/reservation-expiry.js";
import { buildApp } from "../../app.js";
import { createAuthRepository } from "../auth/repository.js";
import { createAuthService } from "../auth/service.js";
import { createCompanyRepository } from "../companies/repository.js";
import { createCategoryRepository } from "../categories/repository.js";
import { createProductRepository } from "../products/repository.js";
import { createCommerceRepository } from "./repository.js";
import { createTestDb, type TestDbHandle } from "../../test/test-db.js";

const RZP_KEY_SECRET = "test-rzp-key-secret";
const RZP_WEBHOOK_SECRET = "test-rzp-webhook-secret";

function signPayment(orderId: string, paymentId: string) {
  return createHmac("sha256", RZP_KEY_SECRET).update(`${orderId}|${paymentId}`).digest("hex");
}

function signWebhook(body: unknown) {
  return createHmac("sha256", RZP_WEBHOOK_SECRET).update(JSON.stringify(body)).digest("hex");
}

describe("cart, atomic stock, checkout, Razorpay webhooks, orders & verified reviews (integration)", () => {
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

  it("merges guest cart, splits multi-seller orders, guarantees idempotency, prevents overselling, verifies webhooks, expires stale holds, and gates reviews to delivered buyers", async () => {
    const authRepo = createAuthRepository(testDb.db);
    const authService = createAuthService({
      repo: authRepo,
      env,
      emailSender: { send: async () => {} }
    });
    const companyRepo = createCompanyRepository(testDb.db);
    const categoryRepo = createCategoryRepository(testDb.db);
    const productRepo = createProductRepository(testDb.db);
    const commerceRepo = createCommerceRepository(testDb.db);

    const app = await buildApp({
      env,
      authService,
      commerceDeps: {
        repo: commerceRepo,
        companyRepo,
        razorpay: createTestRazorpayAdapter(),
        env,
        razorpayKeySecret: RZP_KEY_SECRET,
        razorpayWebhookSecret: RZP_WEBHOOK_SECRET
      },
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });

    async function makeToken(email: string, role: "buyer" | "seller") {
      await app.inject({
        method: "POST",
        url: "/api/v1/auth/register",
        payload: { email, password: "Str0ng!Password", name: email, role }
      });
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email, password: "Str0ng!Password" }
      });
      return {
        token: login.json().data.accessToken as string,
        userId: login.json().data.user.id as string
      };
    }

    const sellerA = await makeToken("shop-a@sell.in", "seller");
    const sellerB = await makeToken("shop-b@sell.in", "seller");
    const buyer1 = await makeToken("buyer-one@buy.in", "buyer");
    const buyer2 = await makeToken("buyer-two@buy.in", "buyer");

    const coA = await companyRepo.createCompanyWithOwner({
      legalName: "Alpha Co",
      brandName: "Alpha",
      slug: "alpha-comm",
      businessType: "private_limited",
      addressJson: { line1: "1 St", city: "Pune", state: "MH", pincode: "411001" },
      ownerUserId: sellerA.userId
    });
    const coB = await companyRepo.createCompanyWithOwner({
      legalName: "Beta Co",
      brandName: "Beta",
      slug: "beta-comm",
      businessType: "private_limited",
      addressJson: { line1: "2 St", city: "Pune", state: "MH", pincode: "411001" },
      ownerUserId: sellerB.userId
    });
    const cat = await categoryRepo.create({
      name: "Daily",
      slug: "daily-comm",
      attributeSchema: {},
      sortOrder: 1
    });

    const pA = await productRepo.createProductWithVariants({
      companyId: coA.id,
      categoryId: cat.id,
      title: "Alpha Coffee 250g",
      slug: "alpha-coffee-250g",
      description: "Medium roast filter coffee",
      brand: "Alpha",
      attributes: {},
      taxRateBps: 500,
      variants: [{ sku: "ALP-COF", mrpPaise: 40000, sellingPricePaise: 35000, stock: 5 }]
    });
    const pB = await productRepo.createProductWithVariants({
      companyId: coB.id,
      categoryId: cat.id,
      title: "Beta Mug",
      slug: "beta-mug-rare",
      description: "Handmade ceramic coffee mug",
      brand: "Beta",
      attributes: {},
      taxRateBps: 1200,
      variants: [{ sku: "BET-MUG", mrpPaise: 30000, sellingPricePaise: 25000, stock: 1 }]
    });

    for (const p of [pA, pB]) {
      await testDb.db
        .update(schema.products)
        .set({ status: "live" })
        .where(eq(schema.products.id, p.product.id));
    }

    const varA = pA.variants[0]!.id;
    const varB = pB.variants[0]!.id;

    // 1. Guest cart survives login via merge
    const guestAdd = await app.inject({
      method: "POST",
      url: "/api/v1/cart/items",
      payload: { variantId: varA, qty: 1 }
    });
    expect(guestAdd.statusCode).toBe(200);
    const setCookie = guestAdd.headers["set-cookie"];
    const guestLine = (Array.isArray(setCookie) ? setCookie : [setCookie ?? ""]).find((c) =>
      c.startsWith("gz_cart=")
    )!;
    const guestCookiePair = guestLine.split(";")[0]!;

    await app.inject({
      method: "POST",
      url: "/api/v1/cart/merge",
      headers: { authorization: `Bearer ${buyer1.token}`, cookie: guestCookiePair }
    });
    await app.inject({
      method: "POST",
      url: "/api/v1/cart/items",
      headers: { authorization: `Bearer ${buyer1.token}` },
      payload: { variantId: varB, qty: 1 }
    });

    const cartView = await app.inject({
      method: "GET",
      url: "/api/v1/cart",
      headers: { authorization: `Bearer ${buyer1.token}` }
    });
    expect(cartView.json().data.groups).toHaveLength(2);
    expect(cartView.json().data.subtotalPaise).toBe(60000);

    // 2. Two buyers racing for the LAST 1 unit of Beta Mug
    await app.inject({
      method: "POST",
      url: "/api/v1/cart/items",
      headers: { authorization: `Bearer ${buyer2.token}` },
      payload: { variantId: varB, qty: 1 }
    });

    const addr1 = await app.inject({
      method: "POST",
      url: "/api/v1/addresses",
      headers: { authorization: `Bearer ${buyer1.token}` },
      payload: {
        label: "Home",
        recipientName: "Buyer One",
        phone: "9876543210",
        line1: "100 Main Road",
        city: "Mumbai",
        state: "MH",
        pincode: "400001"
      }
    });
    const addr2 = await app.inject({
      method: "POST",
      url: "/api/v1/addresses",
      headers: { authorization: `Bearer ${buyer2.token}` },
      payload: {
        label: "Home",
        recipientName: "Buyer Two",
        phone: "9876543211",
        line1: "200 Main Road",
        city: "Mumbai",
        state: "MH",
        pincode: "400001"
      }
    });
    const addr1Id = addr1.json().data.address.id as string;
    const addr2Id = addr2.json().data.address.id as string;

    const [res1, res2] = await Promise.all([
      app.inject({
        method: "POST",
        url: "/api/v1/checkout/orders",
        headers: {
          authorization: `Bearer ${buyer1.token}`,
          "idempotency-key": "idem-order-buyer1-001"
        },
        payload: { addressId: addr1Id }
      }),
      app.inject({
        method: "POST",
        url: "/api/v1/checkout/orders",
        headers: {
          authorization: `Bearer ${buyer2.token}`,
          "idempotency-key": "idem-order-buyer2-001"
        },
        payload: { addressId: addr2Id }
      })
    ]);

    const statuses = [res1.statusCode, res2.statusCode].sort();
    expect(statuses).toEqual([201, 409]);

    const winningRes = res1.statusCode === 201 ? res1 : res2;
    const winningBuyer = res1.statusCode === 201 ? buyer1 : buyer2;
    const winningIdem = res1.statusCode === 201 ? "idem-order-buyer1-001" : "idem-order-buyer2-001";
    const winningAddr = res1.statusCode === 201 ? addr1Id : addr2Id;

    const orderId = winningRes.json().data.order.id as string;
    const providerOrderId = winningRes.json().data.payment.providerOrderId as string;

    // 3. Idempotency replay returns same order without creating a duplicate
    const replay = await app.inject({
      method: "POST",
      url: "/api/v1/checkout/orders",
      headers: {
        authorization: `Bearer ${winningBuyer.token}`,
        "idempotency-key": winningIdem
      },
      payload: { addressId: winningAddr }
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().meta.replayed).toBe(true);
    expect(replay.json().data.order.id).toBe(orderId);

    // 4. Payment signature check & webhook dedup
    const badSig = await app.inject({
      method: "POST",
      url: "/api/v1/checkout/payments/verify",
      headers: { authorization: `Bearer ${winningBuyer.token}` },
      payload: {
        orderId,
        providerOrderId,
        providerPaymentId: "pay_test_123",
        signature: "0000000000000000deadbeef"
      }
    });
    expect(badSig.statusCode).toBe(400);

    const goodVerify = await app.inject({
      method: "POST",
      url: "/api/v1/checkout/payments/verify",
      headers: { authorization: `Bearer ${winningBuyer.token}` },
      payload: {
        orderId,
        providerOrderId,
        providerPaymentId: "pay_test_123",
        signature: signPayment(providerOrderId, "pay_test_123")
      }
    });
    expect(goodVerify.statusCode).toBe(200);

    const webhookPayload = {
      event: "payment.captured",
      event_id: "evt_rzp_001",
      payload: { payment: { entity: { id: "pay_test_123", order_id: providerOrderId, notes: { orderId } } } }
    };
    const wh1 = await app.inject({
      method: "POST",
      url: "/api/v1/webhooks/razorpay",
      headers: { "x-razorpay-signature": signWebhook(webhookPayload) },
      payload: webhookPayload
    });
    expect(wh1.statusCode).toBe(200);
    expect(wh1.json().data.processed).toBe(true);

    const wh2 = await app.inject({
      method: "POST",
      url: "/api/v1/webhooks/razorpay",
      headers: { "x-razorpay-signature": signWebhook(webhookPayload) },
      payload: webhookPayload
    });
    expect(wh2.statusCode).toBe(200);
    expect(wh2.json().data.duplicate).toBe(true);

    // 5. Verified review only after delivery
    const orderDetail = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${orderId}`,
      headers: { authorization: `Bearer ${winningBuyer.token}` }
    });
    const betaSo = orderDetail.json().data.sellerOrders.find(
      (s: { companyId: string }) => s.companyId === coB.id
    );
    const betaItem = orderDetail.json().data.items.find(
      (i: { productId: string }) => i.productId === pB.product.id
    );

    const earlyReview = await app.inject({
      method: "POST",
      url: `/api/v1/products/${pB.product.id}/reviews`,
      headers: { authorization: `Bearer ${winningBuyer.token}` },
      payload: { orderItemId: betaItem.id, rating: 5, body: "Great mug!" }
    });
    expect(earlyReview.statusCode).toBe(403);

    await app.inject({
      method: "PATCH",
      url: `/api/v1/orders/seller/${betaSo.id}/status`,
      headers: { authorization: `Bearer ${sellerB.token}` },
      payload: { status: "delivered" }
    });

    const okReview = await app.inject({
      method: "POST",
      url: `/api/v1/products/${pB.product.id}/reviews`,
      headers: { authorization: `Bearer ${winningBuyer.token}` },
      payload: { orderItemId: betaItem.id, rating: 5, body: "Sturdy ceramic!" }
    });
    expect(okReview.statusCode).toBe(201);

    // 6. Stale reservation expiry restores stock
    const [resInvBefore] = await testDb.db
      .select()
      .from(schema.inventory)
      .where(eq(schema.inventory.variantId, varA));
    await testDb.db.insert(schema.stockReservations).values({
      variantId: varA,
      orderId: pA.product.id,
      qty: 2,
      status: "active",
      expiresAt: new Date(Date.now() - 60_000)
    });
    const expiredCount = await expireStaleReservations(testDb.db);
    expect(expiredCount).toBe(1);
    const [resInvAfter] = await testDb.db
      .select()
      .from(schema.inventory)
      .where(eq(schema.inventory.variantId, varA));
    expect(resInvAfter!.availableQty).toBe(resInvBefore!.availableQty + 2);

    // 7. Wishlist & notification present
    await app.inject({
      method: "POST",
      url: `/api/v1/wishlist/${pB.product.id}`,
      headers: { authorization: `Bearer ${winningBuyer.token}` }
    });
    const wishlist = await app.inject({
      method: "GET",
      url: "/api/v1/wishlist",
      headers: { authorization: `Bearer ${winningBuyer.token}` }
    });
    expect(wishlist.json().data.items).toHaveLength(1);

    const notifs = await app.inject({
      method: "GET",
      url: "/api/v1/notifications",
      headers: { authorization: `Bearer ${winningBuyer.token}` }
    });
    expect(notifs.json().data.notifications.length).toBeGreaterThanOrEqual(1);

    await app.close();
  });
});
