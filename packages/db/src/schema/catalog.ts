import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { companies } from "./companies.js";

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  }
});

export const categories = pgTable(
  "categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    parentId: uuid("parent_id").references((): AnyPgColumn => categories.id, {
      onDelete: "set null"
    }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    attributeSchema: jsonb("attribute_schema")
      .notNull()
      .default(sql`'{}'::jsonb`),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("categories_slug_uidx").on(t.slug),
    index("categories_parent_sort_idx").on(t.parentId, t.sortOrder)
  ]
);

export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull(),
    brand: text("brand").notNull(),
    attributes: jsonb("attributes")
      .notNull()
      .default(sql`'{}'::jsonb`),
    taxRateBps: integer("tax_rate_bps").notNull().default(1800),
    status: text("status").notNull().default("draft"),
    ratingAvg: numeric("rating_avg", { precision: 3, scale: 2 }).notNull().default("0.00"),
    ratingCount: integer("rating_count").notNull().default(0),
    minPricePaise: bigint("min_price_paise", { mode: "number" }).notNull().default(0),
    hasInStock: boolean("has_in_stock").notNull().default(false),
    searchTsv: tsvector("search_tsv"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("products_slug_uidx").on(t.slug),
    index("products_status_cat_created_idx").on(t.status, t.categoryId, t.createdAt, t.id),
    index("products_status_price_idx").on(t.status, t.minPricePaise, t.id),
    index("products_status_rating_idx").on(t.status, t.ratingAvg, t.id),
    index("products_company_status_idx").on(t.companyId, t.status, t.createdAt, t.id),
    index("products_search_tsv_gin").using("gin", t.searchTsv),
    index("products_title_trgm_gin").using("gin", sql`${t.title} gin_trgm_ops`),
    index("products_brand_trgm_gin").using("gin", sql`${t.brand} gin_trgm_ops`),
    check(
      "products_status_chk",
      sql`${t.status} IN ('draft', 'pending_review', 'approved', 'rejected', 'live', 'paused', 'archived')`
    ),
    check("products_tax_bps_chk", sql`${t.taxRateBps} BETWEEN 0 AND 10000`),
    check("products_min_price_chk", sql`${t.minPricePaise} >= 0`),
    check("products_rating_chk", sql`${t.ratingAvg} BETWEEN 0 AND 5`)
  ]
);

export const productVariants = pgTable(
  "product_variants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    size: text("size"),
    color: text("color"),
    options: jsonb("options")
      .notNull()
      .default(sql`'{}'::jsonb`),
    mrpPaise: bigint("mrp_paise", { mode: "number" }).notNull(),
    sellingPricePaise: bigint("selling_price_paise", { mode: "number" }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("product_variants_sku_uidx").on(t.sku),
    index("product_variants_product_idx").on(t.productId),
    check("product_variants_mrp_chk", sql`${t.mrpPaise} >= 0`),
    check("product_variants_price_chk", sql`${t.sellingPricePaise} >= 0`),
    check("product_variants_price_lte_mrp_chk", sql`${t.sellingPricePaise} <= ${t.mrpPaise}`)
  ]
);

export const productImages = pgTable(
  "product_images",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    storageKey: text("storage_key").notNull(),
    thumbKey: text("thumb_key"),
    webpKey: text("webp_key"),
    avifKey: text("avif_key"),
    sortOrder: integer("sort_order").notNull().default(0),
    altText: text("alt_text"),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("product_images_storage_key_uidx").on(t.storageKey),
    index("product_images_product_sort_idx").on(t.productId, t.sortOrder),
    check("product_images_sort_chk", sql`${t.sortOrder} BETWEEN 0 AND 7`),
    check("product_images_status_chk", sql`${t.status} IN ('pending', 'processing', 'ready', 'failed')`)
  ]
);

export const productRevisions = pgTable(
  "product_revisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    submittedBy: uuid("submitted_by").references(() => users.id, { onDelete: "set null" }),
    snapshot: jsonb("snapshot").notNull(),
    status: text("status").notNull().default("pending"),
    rejectReason: text("reject_reason"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index("product_revisions_product_status_idx").on(t.productId, t.status),
    check("product_revisions_status_chk", sql`${t.status} IN ('pending', 'approved', 'rejected')`)
  ]
);

export const approvalEvents = pgTable(
  "approval_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    reason: text("reason"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index("approval_events_entity_idx").on(t.entityType, t.entityId, t.createdAt),
    check("approval_events_type_chk", sql`${t.entityType} IN ('company', 'product', 'revision')`),
    check(
      "approval_events_action_chk",
      sql`${t.action} IN ('submit', 'approve', 'reject', 'suspend', 'flag')`
    )
  ]
);

export const productPriceStockLogs = pgTable(
  "product_price_stock_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    oldPricePaise: bigint("old_price_paise", { mode: "number" }).notNull(),
    newPricePaise: bigint("new_price_paise", { mode: "number" }).notNull(),
    oldStock: integer("old_stock").notNull(),
    newStock: integer("new_stock").notNull(),
    source: text("source").notNull().default("api"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index("price_stock_logs_variant_idx").on(t.variantId, t.createdAt)]
);

export const productBulkImports = pgTable(
  "product_bulk_imports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    fileKey: text("file_key").notNull(),
    status: text("status").notNull().default("preview"),
    totalRows: integer("total_rows").notNull().default(0),
    successRows: integer("success_rows").notNull().default(0),
    errorRows: integer("error_rows").notNull().default(0),
    rowErrors: jsonb("row_errors")
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index("bulk_imports_company_idx").on(t.companyId, t.createdAt),
    check(
      "bulk_imports_status_chk",
      sql`${t.status} IN ('preview', 'processing', 'completed', 'failed')`
    )
  ]
);

export const searchSynonyms = pgTable(
  "search_synonyms",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    term: text("term").notNull(),
    canonicalTerms: text("canonical_terms").array().notNull(),
    lang: text("lang").notNull().default("hinglish"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("search_synonyms_term_uidx").on(t.term),
    check("search_synonyms_lang_chk", sql`${t.lang} IN ('en', 'hi', 'hinglish')`)
  ]
);
