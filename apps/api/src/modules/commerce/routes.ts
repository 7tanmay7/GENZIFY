import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { buildPageMeta, clampPageSize, createAppError, extractInclusiveTaxPaise, hasSellerPermission } from "@genzify/shared";
import type { AppEnv } from "../../config/env.js";
import { hashToken } from "../../lib/crypto.js";
import { isPgUniqueViolation, parseInput } from "../../lib/http.js";
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  type RazorpayAdapter
} from "../../lib/razorpay.js";
import { createAuthHooks } from "../../plugins/auth-guard.js";
import type { CompanyRepository } from "../companies/repository.js";
import type { CommerceRepository } from "./repository.js";
import {
  addCartItemSchema,
  addressSchema,
  createOrderSchema,
  createReviewSchema,
  markNotificationsReadSchema,
  returnRequestSchema,
  sellerOrderStatusSchema,
  updateCartItemSchema,
  verifyPaymentSchema
} from "./schemas.js";

const GUEST_CART_COOKIE = "gz_cart";

export interface CommerceRouteDeps {
  repo: CommerceRepository;
  companyRepo: Pick<CompanyRepository, "findMembershipByUserId">;
  razorpay: RazorpayAdapter;
  env: Pick<AppEnv, "JWT_ACCESS_SECRET" | "COOKIE_SECURE">;
  razorpayKeySecret: string;
  razorpayWebhookSecret: string;
}

export async function registerCommerceRoutes(
  app: FastifyInstance,
  deps: CommerceRouteDeps
): Promise<void> {
  const { repo, companyRepo, razorpay, env } = deps;
  const { requireAuth } = createAuthHooks(env.JWT_ACCESS_SECRET);

  function resolveCartOwner(req: { auth?: { userId: string }; cookies?: Record<string, string | undefined> }) {
    if (req.auth?.userId) return { userId: req.auth.userId };
    const guest = req.cookies?.[GUEST_CART_COOKIE];
    if (guest) return { guestTokenHash: hashToken(guest) };
    return null;
  }

  // Optional auth reader for cart endpoints
  async function tryAttachAuth(req: { headers: { authorization?: string | undefined }; cookies?: Record<string, string | undefined>; auth?: unknown }) {
    const hasBearer = req.headers.authorization?.startsWith("Bearer ");
    const hasCookie = Boolean(req.cookies?.gz_access);
    if (!hasBearer && !hasCookie) return;
    try {
      await requireAuth(req as Parameters<typeof requireAuth>[0], {} as Parameters<typeof requireAuth>[1]);
    } catch {
      // Guest cart continues safely if token is expired.
    }
  }

  app.get("/api/v1/cart", async (req) => {
    await tryAttachAuth(req);
    const owner = resolveCartOwner(req);
    if (!owner) return { data: { groups: [], subtotalPaise: 0, taxPaise: 0 }, requestId: String(req.id) };

    const cart = await repo.getOrCreateCart(owner);
    const items = await repo.listCartDetails(cart.id);

    const groupMap = new Map<string, { companyId: string; companyName: string; items: typeof items }>();
    let subtotalPaise = 0;
    let taxPaise = 0;
    for (const item of items) {
      const g = groupMap.get(item.companyId) ?? {
        companyId: item.companyId,
        companyName: item.companyName,
        items: []
      };
      g.items.push(item);
      groupMap.set(item.companyId, g);
      const lineTotal = item.sellingPricePaise * item.qty;
      subtotalPaise += lineTotal;
      taxPaise += extractInclusiveTaxPaise(lineTotal, item.taxRateBps);
    }

    return {
      data: { groups: [...groupMap.values()], subtotalPaise, taxPaise },
      requestId: String(req.id)
    };
  });

  app.post("/api/v1/cart/items", async (req, reply) => {
    await tryAttachAuth(req);
    const input = parseInput(addCartItemSchema, req.body);
    let owner = resolveCartOwner(req);
    if (!owner) {
      const guestToken = randomUUID();
      reply.setCookie(GUEST_CART_COOKIE, guestToken, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: env.COOKIE_SECURE,
        maxAge: 7 * 24 * 60 * 60
      });
      owner = { guestTokenHash: hashToken(guestToken) };
    }
    const cart = await repo.getOrCreateCart(owner);
    await repo.addOrIncrementCartItem(cart.id, input.variantId, input.qty);
    return { data: { added: true }, requestId: String(req.id) };
  });

  app.patch<{ Params: { itemId: string } }>("/api/v1/cart/items/:itemId", async (req) => {
    await tryAttachAuth(req);
    const owner = resolveCartOwner(req);
    if (!owner) throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Cart not found" });
    const input = parseInput(updateCartItemSchema, req.body);
    const cart = await repo.getOrCreateCart(owner);
    const updated = await repo.updateCartItemQty(cart.id, req.params.itemId, input.qty);
    if (!updated) throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Cart item not found" });
    return { data: { item: updated }, requestId: String(req.id) };
  });

  app.delete<{ Params: { itemId: string } }>("/api/v1/cart/items/:itemId", async (req) => {
    await tryAttachAuth(req);
    const owner = resolveCartOwner(req);
    if (!owner) throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Cart not found" });
    const cart = await repo.getOrCreateCart(owner);
    const removed = await repo.removeCartItem(cart.id, req.params.itemId);
    if (!removed) throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Cart item not found" });
    return { data: { removed: true }, requestId: String(req.id) };
  });

  app.post("/api/v1/cart/merge", { preHandler: [requireAuth] }, async (req, reply) => {
    const guest = req.cookies?.[GUEST_CART_COOKIE];
    if (guest) {
      await repo.mergeGuestCart(req.auth!.userId, hashToken(guest));
      reply.clearCookie(GUEST_CART_COOKIE, { path: "/" });
    }
    return { data: { merged: true }, requestId: String(req.id) };
  });

  // Addresses
  app.get("/api/v1/addresses", { preHandler: [requireAuth] }, async (req) => {
    const list = await repo.listAddresses(req.auth!.userId);
    return { data: { addresses: list }, requestId: String(req.id) };
  });

  app.post("/api/v1/addresses", { preHandler: [requireAuth] }, async (req, reply) => {
    const input = parseInput(addressSchema, req.body);
    const address = await repo.createAddress(req.auth!.userId, {
      ...input,
      userId: req.auth!.userId,
      line2: input.line2 ?? null
    });
    reply.status(201).send({ data: { address }, requestId: String(req.id) });
  });

  app.delete<{ Params: { id: string } }>("/api/v1/addresses/:id", { preHandler: [requireAuth] }, async (req) => {
    const ok = await repo.deleteAddress(req.auth!.userId, req.params.id);
    if (!ok) throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Address not found" });
    return { data: { deleted: true }, requestId: String(req.id) };
  });

  // Checkout quote + atomic order creation with idempotency
  app.post("/api/v1/checkout/quote", { preHandler: [requireAuth] }, async (req) => {
    const cart = await repo.getOrCreateCart({ userId: req.auth!.userId });
    const items = await repo.listCartDetails(cart.id);
    if (items.length === 0) {
      throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: "Your cart is empty" });
    }
    let subtotalPaise = 0;
    let taxPaise = 0;
    for (const i of items) {
      const ltPaise = i.sellingPricePaise * i.qty;
      subtotalPaise += ltPaise;
      taxPaise += extractInclusiveTaxPaise(ltPaise, i.taxRateBps);
    }
    const shippingPaise = subtotalPaise >= 49900 ? 0 : 4900;
    return {
      data: { subtotalPaise, taxPaise, shippingPaise, totalPaise: subtotalPaise + shippingPaise },
      requestId: String(req.id)
    };
  });

  app.post("/api/v1/checkout/orders", { preHandler: [requireAuth] }, async (req, reply) => {
    const input = parseInput(createOrderSchema, req.body);
    const idempotencyKeyRaw = req.headers["idempotency-key"];
    const idempotencyKey =
      typeof idempotencyKeyRaw === "string" && idempotencyKeyRaw.trim().length >= 8
        ? idempotencyKeyRaw.trim()
        : randomUUID();

    const address = await repo.findAddress(req.auth!.userId, input.addressId);
    if (!address) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Address not found" });
    }

    const cart = await repo.getOrCreateCart({ userId: req.auth!.userId });
    const quoteItems = await repo.listCartDetails(cart.id);
    const quoteSubtotal = quoteItems.reduce((sum, i) => sum + i.sellingPricePaise * i.qty, 0);
    const quoteShipping = quoteSubtotal > 0 && quoteSubtotal < 49900 ? 4900 : 0;

    const rzpOrder = await razorpay.createOrder({
      amountPaise: quoteSubtotal + quoteShipping,
      receipt: idempotencyKey.slice(0, 40)
    });

    const result = await repo.createOrderFromCartAtomic({
      buyerId: req.auth!.userId,
      addressSnapshot: address as unknown as Record<string, unknown>,
      idempotencyKey,
      providerOrderId: rzpOrder.providerOrderId
    });

    reply.status(result.replayed ? 200 : 201).send({
      data: result.response,
      meta: { replayed: result.replayed },
      requestId: String(req.id)
    });
  });

  app.post("/api/v1/checkout/payments/verify", { preHandler: [requireAuth] }, async (req) => {
    const input = parseInput(verifyPaymentSchema, req.body);
    const valid = verifyRazorpayPaymentSignature({
      orderId: input.providerOrderId,
      paymentId: input.providerPaymentId,
      signature: input.signature,
      keySecret: deps.razorpayKeySecret
    });
    if (!valid) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Invalid payment signature"
      });
    }
    const result = await repo.confirmOrderPayment(input);
    return { data: result, requestId: String(req.id) };
  });

  app.post("/api/v1/webhooks/razorpay", async (req, reply) => {
    const rawBody = JSON.stringify(req.body ?? {});
    const sig = req.headers["x-razorpay-signature"];
    const sigStr = typeof sig === "string" ? sig : undefined;

    if (!verifyRazorpayWebhookSignature(rawBody, sigStr, deps.razorpayWebhookSecret)) {
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Invalid webhook signature"
      });
    }

    const body = req.body as {
      event?: string;
      event_id?: string;
      payload?: { payment?: { entity?: { id?: string; order_id?: string; notes?: { orderId?: string } } } };
    };
    const eventId = body.event_id ?? "";
    if (!eventId) {
      throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: "Missing event_id" });
    }

    const isNew = await repo.recordWebhookEventOnce({
      provider: "razorpay",
      eventId,
      eventType: body.event ?? "unknown",
      payload: req.body as Record<string, unknown>
    });
    if (!isNew) {
      reply.status(200).send({ data: { duplicate: true }, requestId: String(req.id) });
      return;
    }

    const paymentEntity = body.payload?.payment?.entity;
    if (body.event === "payment.captured" && paymentEntity?.id && paymentEntity?.order_id && paymentEntity.notes?.orderId) {
      await repo.confirmOrderPayment({
        orderId: paymentEntity.notes.orderId,
        providerOrderId: paymentEntity.order_id,
        providerPaymentId: paymentEntity.id
      });
    }

    reply.status(200).send({ data: { processed: true }, requestId: String(req.id) });
  });

  // Buyer orders
  app.get<{ Querystring: { limit?: string } }>("/api/v1/orders", { preHandler: [requireAuth] }, async (req) => {
    const limit = clampPageSize(req.query.limit ? Number(req.query.limit) : undefined);
    const rows = await repo.listBuyerOrders(req.auth!.userId, limit);
    const page = buildPageMeta(rows, limit, (o) => o.createdAt.toISOString());
    return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore }, requestId: String(req.id) };
  });

  app.get<{ Params: { id: string } }>("/api/v1/orders/:id", { preHandler: [requireAuth] }, async (req) => {
    const detail = await repo.findOrderDetail(req.params.id);
    if (!detail || (detail.order.buyerId !== req.auth!.userId && req.auth!.role !== "admin")) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Order not found" });
    }
    return { data: detail, requestId: String(req.id) };
  });

  app.post<{ Params: { id: string } }>("/api/v1/orders/:id/cancel", { preHandler: [requireAuth] }, async (req) => {
    const order = await repo.cancelBuyerOrder(req.auth!.userId, req.params.id);
    return { data: { order }, requestId: String(req.id) };
  });

  app.post<{ Params: { id: string; soId: string } }>(
    "/api/v1/orders/:id/seller-orders/:soId/return",
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const input = parseInput(returnRequestSchema, req.body);
      const request = await repo.createReturnRequest(req.auth!.userId, req.params.id, req.params.soId, input.reason);
      reply.status(201).send({ data: { returnRequest: request }, requestId: String(req.id) });
    }
  );

  // Seller orders
  app.get("/api/v1/orders/seller", { preHandler: [requireAuth] }, async (req) => {
    const member = await companyRepo.findMembershipByUserId(req.auth!.userId);
    if (!member || !hasSellerPermission(member.role as "owner" | "staff", member.permissions, "orders:read")) {
      throw createAppError({ code: "FORBIDDEN", statusCode: 403, message: "orders:read permission required" });
    }
    const rows = await repo.listSellerOrders(member.companyId, 20);
    const page = buildPageMeta(rows, 20, (o) => o.createdAt.toISOString());
    return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore }, requestId: String(req.id) };
  });

  app.patch<{ Params: { soId: string } }>(
    "/api/v1/orders/seller/:soId/status",
    { preHandler: [requireAuth] },
    async (req) => {
      const member = await companyRepo.findMembershipByUserId(req.auth!.userId);
      if (!member || !hasSellerPermission(member.role as "owner" | "staff", member.permissions, "orders:write")) {
        throw createAppError({ code: "FORBIDDEN", statusCode: 403, message: "orders:write permission required" });
      }
      const input = parseInput(sellerOrderStatusSchema, req.body);
      const updated = await repo.updateSellerOrderStatus({
        companyId: member.companyId,
        sellerOrderId: req.params.soId,
        status: input.status,
        trackingRef: input.trackingRef
      });
      return { data: { sellerOrder: updated }, requestId: String(req.id) };
    }
  );

  // Reviews (verified buyers only)
  app.get<{ Params: { id: string } }>("/api/v1/products/:id/reviews", async (req) => {
    const reviews = await repo.listReviews(req.params.id);
    return { data: { reviews }, requestId: String(req.id) };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/products/:id/reviews",
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const input = parseInput(createReviewSchema, req.body);
      try {
        const review = await repo.createVerifiedReview({
          buyerId: req.auth!.userId,
          productId: req.params.id,
          orderItemId: input.orderItemId,
          rating: input.rating,
          title: input.title,
          body: input.body
        });
        reply.status(201).send({ data: { review }, requestId: String(req.id) });
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw createAppError({ code: "CONFLICT", statusCode: 409, message: "You already reviewed this order item" });
        }
        throw err;
      }
    }
  );

  // Wishlist & notifications
  app.get("/api/v1/wishlist", { preHandler: [requireAuth] }, async (req) => {
    const items = await repo.listWishlist(req.auth!.userId);
    return { data: { items }, requestId: String(req.id) };
  });

  app.post<{ Params: { productId: string } }>("/api/v1/wishlist/:productId", { preHandler: [requireAuth] }, async (req, reply) => {
    await repo.addWishlist(req.auth!.userId, req.params.productId);
    reply.status(201).send({ data: { saved: true }, requestId: String(req.id) });
  });

  app.delete<{ Params: { productId: string } }>("/api/v1/wishlist/:productId", { preHandler: [requireAuth] }, async (req) => {
    await repo.removeWishlist(req.auth!.userId, req.params.productId);
    return { data: { removed: true }, requestId: String(req.id) };
  });

  app.get("/api/v1/notifications", { preHandler: [requireAuth] }, async (req) => {
    const items = await repo.listNotifications(req.auth!.userId);
    return { data: { notifications: items }, requestId: String(req.id) };
  });

  app.post("/api/v1/notifications/read", { preHandler: [requireAuth] }, async (req) => {
    const input = parseInput(markNotificationsReadSchema, req.body ?? {});
    await repo.markNotificationsRead(req.auth!.userId, input.ids);
    return { data: { read: true }, requestId: String(req.id) };
  });
}
