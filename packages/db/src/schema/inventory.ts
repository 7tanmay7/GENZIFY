import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { productVariants } from "./catalog.js";

export const inventory = pgTable(
  "inventory",
  {
    variantId: uuid("variant_id")
      .primaryKey()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    availableQty: integer("available_qty").notNull().default(0),
    reservedQty: integer("reserved_qty").notNull().default(0),
    lowStockThreshold: integer("low_stock_threshold").notNull().default(5),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    check("inventory_available_chk", sql`${t.availableQty} >= 0`),
    check("inventory_reserved_chk", sql`${t.reservedQty} >= 0`),
    check("inventory_threshold_chk", sql`${t.lowStockThreshold} >= 0`)
  ]
);

export const stockReservations = pgTable(
  "stock_reservations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    orderId: uuid("order_id").notNull(),
    qty: integer("qty").notNull(),
    status: text("status").notNull().default("active"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index("stock_res_active_expiry_idx")
      .on(t.expiresAt)
      .where(sql`${t.status} = 'active'`),
    index("stock_res_order_idx").on(t.orderId),
    check("stock_res_qty_chk", sql`${t.qty} > 0`),
    check(
      "stock_res_status_chk",
      sql`${t.status} IN ('active', 'consumed', 'expired', 'released')`
    )
  ]
);
