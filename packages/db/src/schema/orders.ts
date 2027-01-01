import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { companies } from "./companies.js";
import { products, productVariants } from "./catalog.js";

export const carts = pgTable(
  "carts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    guestTokenHash: text("guest_token_hash"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("carts_user_uidx").on(t.userId).where(sql`${t.userId} IS NOT NULL`),
    uniqueIndex("carts_guest_uidx")
      .on(t.guestTokenHash)
      .where(sql`${t.guestTokenHash} IS NOT NULL`)
  ]
);

export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    qty: integer("qty").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("cart_items_cart_variant_uidx").on(t.cartId, t.variantId),
    check("cart_items_qty_chk", sql`${t.qty} > 0`)
  ]
);

export const addresses = pgTable(
  "addresses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    recipientName: text("recipient_name").notNull(),
    phone: text("phone").notNull(),
    line1: text("line1").notNull(),
    line2: text("line2"),
    city: text("city").notNull(),
    state: text("state").notNull(),
    pincode: text("pincode").notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index("addresses_user_idx").on(t.userId)]
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderNumber: text("order_number").notNull(),
    buyerId: uuid("buyer_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    shippingAddressSnapshot: jsonb("shipping_address_snapshot").notNull(),
    subtotalPaise: bigint("subtotal_paise", { mode: "number" }).notNull(),
    taxPaise: bigint("tax_paise", { mode: "number" }).notNull(),
    shippingPaise: bigint("shipping_paise", { mode: "number" }).notNull().default(0),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    status: text("status").notNull().default("awaiting_payment"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("orders_number_uidx").on(t.orderNumber),
    index("orders_buyer_created_idx").on(t.buyerId, t.createdAt, t.id),
    check("orders_totals_chk", sql`${t.subtotalPaise} >= 0 AND ${t.taxPaise} >= 0 AND ${t.shippingPaise} >= 0 AND ${t.totalPaise} >= 0`),
    check(
      "orders_status_chk",
      sql`${t.status} IN ('awaiting_payment', 'confirmed', 'partially_shipped', 'completed', 'cancelled')`
    )
  ]
);

export const sellerOrders = pgTable(
  "seller_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
    subtotalPaise: bigint("subtotal_paise", { mode: "number" }).notNull(),
    taxPaise: bigint("tax_paise", { mode: "number" }).notNull(),
    totalPaise: bigint("total_paise", { mode: "number" }).notNull(),
    status: text("status").notNull().default("pending"),
    trackingRef: text("tracking_ref"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index("seller_orders_order_idx").on(t.orderId),
    index("seller_orders_company_status_idx").on(t.companyId, t.status, t.createdAt, t.id),
    check(
      "seller_orders_status_chk",
      sql`${t.status} IN ('pending', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned')`
    )
  ]
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sellerOrderId: uuid("seller_order_id")
      .notNull()
      .references(() => sellerOrders.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    titleSnapshot: text("title_snapshot").notNull(),
    variantSnapshot: text("variant_snapshot"),
    skuSnapshot: text("sku_snapshot").notNull(),
    unitPricePaise: bigint("unit_price_paise", { mode: "number" }).notNull(),
    taxRateBps: integer("tax_rate_bps").notNull(),
    taxPaise: bigint("tax_paise", { mode: "number" }).notNull(),
    qty: integer("qty").notNull(),
    lineTotalPaise: bigint("line_total_paise", { mode: "number" }).notNull()
  },
  (t) => [
    index("order_items_seller_order_idx").on(t.sellerOrderId),
    index("order_items_product_idx").on(t.productId),
    check("order_items_qty_chk", sql`${t.qty} > 0`),
    check("order_items_price_chk", sql`${t.unitPricePaise} >= 0 AND ${t.lineTotalPaise} >= 0`)
  ]
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    provider: text("provider").notNull().default("razorpay"),
    providerOrderId: text("provider_order_id"),
    providerPaymentId: text("provider_payment_id"),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("INR"),
    status: text("status").notNull().default("created"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("payments_idempotency_uidx").on(t.idempotencyKey),
    uniqueIndex("payments_provider_order_uidx")
      .on(t.providerOrderId)
      .where(sql`${t.providerOrderId} IS NOT NULL`),
    uniqueIndex("payments_provider_payment_uidx")
      .on(t.providerPaymentId)
      .where(sql`${t.providerPaymentId} IS NOT NULL`),
    index("payments_order_idx").on(t.orderId),
    check(
      "payments_status_chk",
      sql`${t.status} IN ('created', 'authorized', 'captured', 'failed', 'refunded')`
    )
  ]
);

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").notNull(),
    status: text("status").notNull().default("received"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("webhook_events_provider_event_uidx").on(t.provider, t.eventId),
    check("webhook_events_status_chk", sql`${t.status} IN ('received', 'processed', 'failed')`)
  ]
);

export const returnRequests = pgTable(
  "return_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sellerOrderId: uuid("seller_order_id")
      .notNull()
      .references(() => sellerOrders.id, { onDelete: "restrict" }),
    buyerId: uuid("buyer_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("requested"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index("return_requests_seller_order_idx").on(t.sellerOrderId),
    check(
      "return_requests_status_chk",
      sql`${t.status} IN ('requested', 'approved', 'rejected', 'refunded')`
    )
  ]
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    key: text("key").primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    route: text("route").notNull(),
    statusCode: integer("status_code").notNull(),
    responseBody: jsonb("response_body").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index("idempotency_keys_expires_idx").on(t.expiresAt)]
);
