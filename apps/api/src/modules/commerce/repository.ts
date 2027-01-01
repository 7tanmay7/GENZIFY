import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { schema } from "@genzify/db";
import { createAppError, extractInclusiveTaxPaise } from "@genzify/shared";
import type { AppDb } from "../auth/repository.js";

const DEFAULT_SHIPPING_PAISE = 4900;
const FREE_SHIPPING_THRESHOLD_PAISE = 49900;
const RESERVATION_TTL_MS = 15 * 60 * 1000;

export function createCommerceRepository(db: AppDb) {
  async function getOrCreateCart(owner: { userId?: string; guestTokenHash?: string }) {
    if (owner.userId) {
      const [existing] = await db
        .select()
        .from(schema.carts)
        .where(eq(schema.carts.userId, owner.userId))
        .limit(1);
      if (existing) return existing;
      const [created] = await db
        .insert(schema.carts)
        .values({ userId: owner.userId })
        .returning();
      return created!;
    }
    if (!owner.guestTokenHash) {
      throw new Error("Either userId or guestTokenHash is required");
    }
    const [existing] = await db
      .select()
      .from(schema.carts)
      .where(eq(schema.carts.guestTokenHash, owner.guestTokenHash))
      .limit(1);
    if (existing) return existing;
    const [created] = await db
      .insert(schema.carts)
      .values({
        guestTokenHash: owner.guestTokenHash,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      })
      .returning();
    return created!;
  }

  async function listCartDetails(cartId: string) {
    return db
      .select({
        itemId: schema.cartItems.id,
        variantId: schema.cartItems.variantId,
        qty: schema.cartItems.qty,
        productId: schema.products.id,
        productTitle: schema.products.title,
        productSlug: schema.products.slug,
        productStatus: schema.products.status,
        taxRateBps: schema.products.taxRateBps,
        companyId: schema.companies.id,
        companyName: schema.companies.brandName,
        sku: schema.productVariants.sku,
        size: schema.productVariants.size,
        color: schema.productVariants.color,
        mrpPaise: schema.productVariants.mrpPaise,
        sellingPricePaise: schema.productVariants.sellingPricePaise,
        availableQty: sql<number>`COALESCE(${schema.inventory.availableQty}, 0)`
      })
      .from(schema.cartItems)
      .innerJoin(
        schema.productVariants,
        eq(schema.productVariants.id, schema.cartItems.variantId)
      )
      .innerJoin(schema.products, eq(schema.products.id, schema.productVariants.productId))
      .innerJoin(schema.companies, eq(schema.companies.id, schema.products.companyId))
      .leftJoin(schema.inventory, eq(schema.inventory.variantId, schema.productVariants.id))
      .where(and(eq(schema.cartItems.cartId, cartId), isNull(schema.products.deletedAt)));
  }

  async function addOrIncrementCartItem(cartId: string, variantId: string, qty: number) {
    await db
      .insert(schema.cartItems)
      .values({ cartId, variantId, qty })
      .onConflictDoUpdate({
        target: [schema.cartItems.cartId, schema.cartItems.variantId],
        set: {
          qty: sql`LEAST(50, ${schema.cartItems.qty} + ${qty})`,
          updatedAt: new Date()
        }
      });
  }

  async function updateCartItemQty(cartId: string, itemId: string, qty: number) {
    const [row] = await db
      .update(schema.cartItems)
      .set({ qty, updatedAt: new Date() })
      .where(and(eq(schema.cartItems.id, itemId), eq(schema.cartItems.cartId, cartId)))
      .returning();
    return row ?? null;
  }

  async function removeCartItem(cartId: string, itemId: string) {
    const deleted = await db
      .delete(schema.cartItems)
      .where(and(eq(schema.cartItems.id, itemId), eq(schema.cartItems.cartId, cartId)))
      .returning({ id: schema.cartItems.id });
    return deleted.length > 0;
  }

  async function mergeGuestCart(userId: string, guestTokenHash: string) {
    await db.transaction(async (tx) => {
      const [guestCart] = await tx
        .select()
        .from(schema.carts)
        .where(eq(schema.carts.guestTokenHash, guestTokenHash))
        .limit(1);
      if (!guestCart) return;

      let [userCart] = await tx
        .select()
        .from(schema.carts)
        .where(eq(schema.carts.userId, userId))
        .limit(1);
      if (!userCart) {
        [userCart] = await tx.insert(schema.carts).values({ userId }).returning();
      }

      const guestItems = await tx
        .select()
        .from(schema.cartItems)
        .where(eq(schema.cartItems.cartId, guestCart.id));
      for (const item of guestItems) {
        await tx
          .insert(schema.cartItems)
          .values({ cartId: userCart!.id, variantId: item.variantId, qty: item.qty })
          .onConflictDoUpdate({
            target: [schema.cartItems.cartId, schema.cartItems.variantId],
            set: {
              qty: sql`LEAST(50, ${schema.cartItems.qty} + ${item.qty})`,
              updatedAt: new Date()
            }
          });
      }

      await tx.delete(schema.carts).where(eq(schema.carts.id, guestCart.id));
    });
  }

  async function listAddresses(userId: string) {
    return db.select().from(schema.addresses).where(eq(schema.addresses.userId, userId));
  }

  async function findAddress(userId: string, addressId: string) {
    const [row] = await db
      .select()
      .from(schema.addresses)
      .where(and(eq(schema.addresses.id, addressId), eq(schema.addresses.userId, userId)))
      .limit(1);
    return row ?? null;
  }

  async function createAddress(userId: string, input: typeof schema.addresses.$inferInsert) {
    const [row] = await db
      .insert(schema.addresses)
      .values({ ...input, userId })
      .returning();
    return row!;
  }

  async function deleteAddress(userId: string, addressId: string) {
    const rows = await db
      .delete(schema.addresses)
      .where(and(eq(schema.addresses.id, addressId), eq(schema.addresses.userId, userId)))
      .returning({ id: schema.addresses.id });
    return rows.length > 0;
  }

  async function createOrderFromCartAtomic(input: {
    buyerId: string;
    addressSnapshot: Record<string, unknown>;
    idempotencyKey: string;
    providerOrderId: string;
  }) {
    return db.transaction(async (tx) => {
      // Check idempotency key first so duplicate clicks never create a second order.
      const [existingIdem] = await tx
        .select()
        .from(schema.idempotencyKeys)
        .where(eq(schema.idempotencyKeys.key, input.idempotencyKey))
        .limit(1);
      if (existingIdem) {
        return { replayed: true as const, response: existingIdem.responseBody };
      }

      const [cart] = await tx
        .select()
        .from(schema.carts)
        .where(eq(schema.carts.userId, input.buyerId))
        .limit(1);
      if (!cart) {
        throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: "Your cart is empty" });
      }

      const rows = await tx
        .select({
          itemId: schema.cartItems.id,
          variantId: schema.cartItems.variantId,
          qty: schema.cartItems.qty,
          productId: schema.products.id,
          productTitle: schema.products.title,
          productStatus: schema.products.status,
          taxRateBps: schema.products.taxRateBps,
          companyId: schema.products.companyId,
          sku: schema.productVariants.sku,
          size: schema.productVariants.size,
          color: schema.productVariants.color,
          sellingPricePaise: schema.productVariants.sellingPricePaise
        })
        .from(schema.cartItems)
        .innerJoin(schema.productVariants, eq(schema.productVariants.id, schema.cartItems.variantId))
        .innerJoin(schema.products, eq(schema.products.id, schema.productVariants.productId))
        .where(and(eq(schema.cartItems.cartId, cart.id), isNull(schema.products.deletedAt)));

      if (rows.length === 0) {
        throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: "Your cart is empty" });
      }

      // Atomic stock reservation per variant: prevents two buyers from buying the last item.
      for (const r of rows) {
        if (r.productStatus !== "live") {
          throw createAppError({
            code: "CONFLICT",
            statusCode: 409,
            message: `${r.productTitle} is no longer available`
          });
        }
        const reserved = await tx
          .update(schema.inventory)
          .set({
            availableQty: sql`${schema.inventory.availableQty} - ${r.qty}`,
            reservedQty: sql`${schema.inventory.reservedQty} + ${r.qty}`,
            updatedAt: new Date()
          })
          .where(
            and(
              eq(schema.inventory.variantId, r.variantId),
              sql`${schema.inventory.availableQty} >= ${r.qty}`
            )
          )
          .returning({ variantId: schema.inventory.variantId });

        if (reserved.length === 0) {
          throw createAppError({
            code: "INSUFFICIENT_STOCK",
            statusCode: 409,
            message: `Insufficient stock for ${r.productTitle}`
          });
        }
      }

      // Group by seller to split into seller sub-orders
      const bySeller = new Map<string, typeof rows>();
      let orderSubtotal = 0;
      let orderTax = 0;
      for (const r of rows) {
        const group = bySeller.get(r.companyId) ?? [];
        group.push(r);
        bySeller.set(r.companyId, group);
        const lineTotal = r.sellingPricePaise * r.qty;
        orderSubtotal += lineTotal;
        orderTax += extractInclusiveTaxPaise(lineTotal, r.taxRateBps);
      }

      const shippingPaise =
        orderSubtotal >= FREE_SHIPPING_THRESHOLD_PAISE ? 0 : DEFAULT_SHIPPING_PAISE;
      const totalPaise = orderSubtotal + shippingPaise;
      const orderNumber = `GZ-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString("hex").toUpperCase()}`;

      const [order] = await tx
        .insert(schema.orders)
        .values({
          orderNumber,
          buyerId: input.buyerId,
          shippingAddressSnapshot: input.addressSnapshot,
          subtotalPaise: orderSubtotal,
          taxPaise: orderTax,
          shippingPaise,
          totalPaise,
          status: "awaiting_payment"
        })
        .returning();

      const sellerOrderSummaries = [];
      for (const [companyId, sellerItems] of bySeller.entries()) {
        let subTotal = 0;
        let subTax = 0;
        for (const r of sellerItems) {
          const ltPaise = r.sellingPricePaise * r.qty;
          subTotal += ltPaise;
          subTax += extractInclusiveTaxPaise(ltPaise, r.taxRateBps);
        }

        const [so] = await tx
          .insert(schema.sellerOrders)
          .values({
            orderId: order!.id,
            companyId,
            subtotalPaise: subTotal,
            taxPaise: subTax,
            totalPaise: subTotal,
            status: "pending"
          })
          .returning();
        sellerOrderSummaries.push(so!);

        await tx.insert(schema.orderItems).values(
          sellerItems.map((r) => {
            const ltPaise = r.sellingPricePaise * r.qty;
            return {
              sellerOrderId: so!.id,
              productId: r.productId,
              variantId: r.variantId,
              titleSnapshot: r.productTitle,
              variantSnapshot: [r.size, r.color].filter(Boolean).join(" / ") || null,
              skuSnapshot: r.sku,
              unitPricePaise: r.sellingPricePaise,
              taxRateBps: r.taxRateBps,
              taxPaise: extractInclusiveTaxPaise(ltPaise, r.taxRateBps),
              qty: r.qty,
              lineTotalPaise: ltPaise
            };
          })
        );
      }

      const expiresAt = new Date(Date.now() + RESERVATION_TTL_MS);
      await tx.insert(schema.stockReservations).values(
        rows.map((r) => ({
          variantId: r.variantId,
          orderId: order!.id,
          qty: r.qty,
          status: "active",
          expiresAt
        }))
      );

      const [payment] = await tx
        .insert(schema.payments)
        .values({
          orderId: order!.id,
          provider: "razorpay",
          providerOrderId: input.providerOrderId,
          amountPaise: totalPaise,
          currency: "INR",
          status: "created",
          idempotencyKey: input.idempotencyKey
        })
        .returning();

      await tx.delete(schema.cartItems).where(eq(schema.cartItems.cartId, cart.id));

      const response = {
        order: order!,
        sellerOrders: sellerOrderSummaries,
        payment: {
          id: payment!.id,
          providerOrderId: payment!.providerOrderId,
          amountPaise: payment!.amountPaise,
          currency: payment!.currency
        }
      };

      await tx.insert(schema.idempotencyKeys).values({
        key: input.idempotencyKey,
        userId: input.buyerId,
        route: "POST /api/v1/checkout/orders",
        statusCode: 201,
        responseBody: response,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      });

      return { replayed: false as const, response };
    });
  }

  async function confirmOrderPayment(input: {
    orderId: string;
    providerOrderId: string;
    providerPaymentId: string;
  }) {
    return db.transaction(async (tx) => {
      const [payment] = await tx
        .select()
        .from(schema.payments)
        .where(
          and(
            eq(schema.payments.orderId, input.orderId),
            eq(schema.payments.providerOrderId, input.providerOrderId)
          )
        )
        .limit(1);
      if (!payment) {
        throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Payment not found" });
      }
      if (payment.status === "captured") {
        return { alreadyCaptured: true as const, orderId: input.orderId };
      }

      await tx
        .update(schema.payments)
        .set({
          status: "captured",
          providerPaymentId: input.providerPaymentId,
          updatedAt: new Date()
        })
        .where(eq(schema.payments.id, payment.id));

      const reservations = await tx
        .update(schema.stockReservations)
        .set({ status: "consumed" })
        .where(
          and(
            eq(schema.stockReservations.orderId, input.orderId),
            eq(schema.stockReservations.status, "active")
          )
        )
        .returning();

      for (const r of reservations) {
        await tx
          .update(schema.inventory)
          .set({
            reservedQty: sql`GREATEST(0, ${schema.inventory.reservedQty} - ${r.qty})`,
            updatedAt: new Date()
          })
          .where(eq(schema.inventory.variantId, r.variantId));
      }

      const [order] = await tx
        .update(schema.orders)
        .set({ status: "confirmed", updatedAt: new Date() })
        .where(eq(schema.orders.id, input.orderId))
        .returning();

      await tx
        .update(schema.sellerOrders)
        .set({ status: "confirmed", updatedAt: new Date() })
        .where(eq(schema.sellerOrders.orderId, input.orderId));

      await tx.insert(schema.notifications).values({
        userId: order!.buyerId,
        channel: "in_app",
        type: "order_confirmed",
        title: "Order confirmed",
        body: `Your order ${order!.orderNumber} is confirmed.`,
        data: { orderId: order!.id }
      });

      return { alreadyCaptured: false as const, orderId: input.orderId };
    });
  }

  async function recordWebhookEventOnce(input: {
    provider: string;
    eventId: string;
    eventType: string;
    payload: Record<string, unknown>;
  }): Promise<boolean> {
    const inserted = await db
      .insert(schema.webhookEvents)
      .values({
        provider: input.provider,
        eventId: input.eventId,
        eventType: input.eventType,
        payload: input.payload,
        status: "processed",
        processedAt: new Date()
      })
      .onConflictDoNothing()
      .returning({ id: schema.webhookEvents.id });
    return inserted.length > 0;
  }

  async function findOrderDetail(orderId: string) {
    const [order] = await db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.id, orderId))
      .limit(1);
    if (!order) return null;

    const subs = await db
      .select()
      .from(schema.sellerOrders)
      .where(eq(schema.sellerOrders.orderId, order.id));
    const items =
      subs.length > 0
        ? await db
            .select()
            .from(schema.orderItems)
            .where(
              inArray(
                schema.orderItems.sellerOrderId,
                subs.map((s) => s.id)
              )
            )
        : [];
    return { order, sellerOrders: subs, items };
  }

  async function listBuyerOrders(buyerId: string, limit: number, cursor?: { sortValue: string; id: string }) {
    const conditions = [eq(schema.orders.buyerId, buyerId)];
    if (cursor) {
      const dt = new Date(cursor.sortValue);
      conditions.push(
        or(lt(schema.orders.createdAt, dt), and(eq(schema.orders.createdAt, dt), lt(schema.orders.id, cursor.id)))!
      );
    }
    return db
      .select()
      .from(schema.orders)
      .where(and(...conditions))
      .orderBy(desc(schema.orders.createdAt), desc(schema.orders.id))
      .limit(limit + 1);
  }

  async function cancelBuyerOrder(buyerId: string, orderId: string) {
    return db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(schema.orders)
        .where(and(eq(schema.orders.id, orderId), eq(schema.orders.buyerId, buyerId)))
        .limit(1);
      if (!order) {
        throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Order not found" });
      }
      if (order.status !== "awaiting_payment" && order.status !== "confirmed") {
        throw createAppError({
          code: "INVALID_STATE_TRANSITION",
          statusCode: 409,
          message: `Order in status '${order.status}' cannot be cancelled`
        });
      }

      const activeRes = await tx
        .update(schema.stockReservations)
        .set({ status: "released" })
        .where(
          and(
            eq(schema.stockReservations.orderId, orderId),
            eq(schema.stockReservations.status, "active")
          )
        )
        .returning();

      for (const r of activeRes) {
        await tx
          .update(schema.inventory)
          .set({
            availableQty: sql`${schema.inventory.availableQty} + ${r.qty}`,
            reservedQty: sql`GREATEST(0, ${schema.inventory.reservedQty} - ${r.qty})`,
            updatedAt: new Date()
          })
          .where(eq(schema.inventory.variantId, r.variantId));
      }

      const [updated] = await tx
        .update(schema.orders)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(eq(schema.orders.id, orderId))
        .returning();
      await tx
        .update(schema.sellerOrders)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(eq(schema.sellerOrders.orderId, orderId));
      return updated!;
    });
  }

  async function listSellerOrders(companyId: string, limit: number) {
    return db
      .select()
      .from(schema.sellerOrders)
      .where(eq(schema.sellerOrders.companyId, companyId))
      .orderBy(desc(schema.sellerOrders.createdAt), desc(schema.sellerOrders.id))
      .limit(limit + 1);
  }

  async function updateSellerOrderStatus(input: {
    companyId: string;
    sellerOrderId: string;
    status: string;
    trackingRef?: string | undefined;
  }) {
    const [existing] = await db
      .select()
      .from(schema.sellerOrders)
      .where(eq(schema.sellerOrders.id, input.sellerOrderId))
      .limit(1);
    if (!existing) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Sub-order not found" });
    }
    if (existing.companyId !== input.companyId) {
      throw createAppError({ code: "FORBIDDEN", statusCode: 403, message: "Not your seller order" });
    }
    const [updated] = await db
      .update(schema.sellerOrders)
      .set({
        status: input.status,
        ...(input.trackingRef !== undefined ? { trackingRef: input.trackingRef } : {}),
        updatedAt: new Date()
      })
      .where(eq(schema.sellerOrders.id, input.sellerOrderId))
      .returning();
    return updated!;
  }

  async function createReturnRequest(buyerId: string, orderId: string, sellerOrderId: string, reason: string) {
    const [so] = await db
      .select({ id: schema.sellerOrders.id, status: schema.sellerOrders.status, buyerId: schema.orders.buyerId })
      .from(schema.sellerOrders)
      .innerJoin(schema.orders, eq(schema.orders.id, schema.sellerOrders.orderId))
      .where(and(eq(schema.sellerOrders.id, sellerOrderId), eq(schema.sellerOrders.orderId, orderId)))
      .limit(1);
    if (!so || so.buyerId !== buyerId) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Order not found" });
    }
    if (so.status !== "delivered") {
      throw createAppError({
        code: "INVALID_STATE_TRANSITION",
        statusCode: 409,
        message: "Returns are only available for delivered items"
      });
    }
    const [created] = await db
      .insert(schema.returnRequests)
      .values({ sellerOrderId, buyerId, reason, status: "requested" })
      .returning();
    return created!;
  }

  async function createVerifiedReview(input: {
    buyerId: string;
    productId: string;
    orderItemId: string;
    rating: number;
    title?: string | undefined;
    body?: string | undefined;
  }) {
    return db.transaction(async (tx) => {
      const [purchase] = await tx
        .select({
          orderItemId: schema.orderItems.id,
          productId: schema.orderItems.productId,
          buyerId: schema.orders.buyerId,
          soStatus: schema.sellerOrders.status
        })
        .from(schema.orderItems)
        .innerJoin(schema.sellerOrders, eq(schema.sellerOrders.id, schema.orderItems.sellerOrderId))
        .innerJoin(schema.orders, eq(schema.orders.id, schema.sellerOrders.orderId))
        .where(eq(schema.orderItems.id, input.orderItemId))
        .limit(1);

      if (!purchase || purchase.buyerId !== input.buyerId || purchase.productId !== input.productId) {
        throw createAppError({
          code: "FORBIDDEN",
          statusCode: 403,
          message: "Only verified buyers can review this product"
        });
      }
      if (purchase.soStatus !== "delivered") {
        throw createAppError({
          code: "FORBIDDEN",
          statusCode: 403,
          message: "You can review a product after it has been delivered"
        });
      }

      const [review] = await tx
        .insert(schema.reviews)
        .values({
          productId: input.productId,
          buyerId: input.buyerId,
          orderItemId: input.orderItemId,
          rating: input.rating,
          title: input.title ?? null,
          body: input.body ?? null,
          isVerifiedPurchase: true
        })
        .returning();

      const [agg] = await tx
        .select({
          avg: sql<string>`ROUND(AVG(${schema.reviews.rating})::numeric, 2)`,
          cnt: sql<number>`COUNT(*)`
        })
        .from(schema.reviews)
        .where(eq(schema.reviews.productId, input.productId));

      await tx
        .update(schema.products)
        .set({
          ratingAvg: agg?.avg ?? "0.00",
          ratingCount: Number(agg?.cnt ?? 0),
          updatedAt: new Date()
        })
        .where(eq(schema.products.id, input.productId));

      return review!;
    });
  }

  async function listReviews(productId: string, limit = 20) {
    return db
      .select({
        id: schema.reviews.id,
        rating: schema.reviews.rating,
        title: schema.reviews.title,
        body: schema.reviews.body,
        isVerifiedPurchase: schema.reviews.isVerifiedPurchase,
        createdAt: schema.reviews.createdAt,
        buyerName: schema.users.name
      })
      .from(schema.reviews)
      .innerJoin(schema.users, eq(schema.users.id, schema.reviews.buyerId))
      .where(eq(schema.reviews.productId, productId))
      .orderBy(desc(schema.reviews.createdAt))
      .limit(limit);
  }

  async function listWishlist(userId: string) {
    return db
      .select({
        productId: schema.products.id,
        slug: schema.products.slug,
        title: schema.products.title,
        brand: schema.products.brand,
        minPricePaise: schema.products.minPricePaise,
        hasInStock: schema.products.hasInStock
      })
      .from(schema.wishlists)
      .innerJoin(schema.products, eq(schema.products.id, schema.wishlists.productId))
      .where(and(eq(schema.wishlists.userId, userId), isNull(schema.products.deletedAt)));
  }

  async function addWishlist(userId: string, productId: string) {
    await db.insert(schema.wishlists).values({ userId, productId }).onConflictDoNothing();
  }

  async function removeWishlist(userId: string, productId: string) {
    await db
      .delete(schema.wishlists)
      .where(and(eq(schema.wishlists.userId, userId), eq(schema.wishlists.productId, productId)));
  }

  async function listNotifications(userId: string, limit = 20) {
    return db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, userId))
      .orderBy(desc(schema.notifications.createdAt))
      .limit(limit);
  }

  async function markNotificationsRead(userId: string, ids?: string[]) {
    const predicate =
      ids && ids.length > 0
        ? and(eq(schema.notifications.userId, userId), inArray(schema.notifications.id, ids))
        : eq(schema.notifications.userId, userId);
    await db.update(schema.notifications).set({ readAt: new Date() }).where(predicate);
  }

  return {
    getOrCreateCart,
    listCartDetails,
    addOrIncrementCartItem,
    updateCartItemQty,
    removeCartItem,
    mergeGuestCart,
    listAddresses,
    findAddress,
    createAddress,
    deleteAddress,
    createOrderFromCartAtomic,
    confirmOrderPayment,
    recordWebhookEventOnce,
    findOrderDetail,
    listBuyerOrders,
    cancelBuyerOrder,
    listSellerOrders,
    updateSellerOrderStatus,
    createReturnRequest,
    createVerifiedReview,
    listReviews,
    listWishlist,
    addWishlist,
    removeWishlist,
    listNotifications,
    markNotificationsRead
  };
}

export type CommerceRepository = ReturnType<typeof createCommerceRepository>;
