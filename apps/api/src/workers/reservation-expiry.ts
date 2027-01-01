import { and, eq, lt, sql } from "drizzle-orm";
import { schema } from "@genzify/db";
import type { AppDb } from "../modules/auth/repository.js";

/**
 * Releases stock held by expired unpaid reservations and cancels their orders.
 * Safe to run concurrently because each reservation flips from active -> expired once.
 */
export async function expireStaleReservations(db: AppDb, now = new Date()): Promise<number> {
  return db.transaction(async (tx) => {
    const expired = await tx
      .update(schema.stockReservations)
      .set({ status: "expired" })
      .where(
        and(
          eq(schema.stockReservations.status, "active"),
          lt(schema.stockReservations.expiresAt, now)
        )
      )
      .returning();

    const affectedOrderIds = new Set<string>();
    for (const res of expired) {
      affectedOrderIds.add(res.orderId);
      await tx
        .update(schema.inventory)
        .set({
          availableQty: sql`${schema.inventory.availableQty} + ${res.qty}`,
          reservedQty: sql`GREATEST(0, ${schema.inventory.reservedQty} - ${res.qty})`,
          updatedAt: now
        })
        .where(eq(schema.inventory.variantId, res.variantId));
    }

    for (const orderId of affectedOrderIds) {
      await tx
        .update(schema.orders)
        .set({ status: "cancelled", updatedAt: now })
        .where(and(eq(schema.orders.id, orderId), eq(schema.orders.status, "awaiting_payment")));
      await tx
        .update(schema.sellerOrders)
        .set({ status: "cancelled", updatedAt: now })
        .where(and(eq(schema.sellerOrders.orderId, orderId), eq(schema.sellerOrders.status, "pending")));
    }

    return expired.length;
  });
}
