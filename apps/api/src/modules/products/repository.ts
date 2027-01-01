import { and, asc, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { schema } from "@genzify/db";
import type { AppDb } from "../auth/repository.js";

export type ProductRow = typeof schema.products.$inferSelect;
export type VariantRow = typeof schema.productVariants.$inferSelect;
export type ProductImageRow = typeof schema.productImages.$inferSelect;

export interface ProductDetail {
  product: ProductRow;
  variants: Array<VariantRow & { availableQty: number; reservedQty: number }>;
  images: ProductImageRow[];
  pendingRevision: typeof schema.productRevisions.$inferSelect | null;
}

export function createProductRepository(db: AppDb) {
  async function createProductWithVariants(input: {
    companyId: string;
    categoryId: string;
    title: string;
    slug: string;
    description: string;
    brand: string;
    attributes: Record<string, unknown>;
    taxRateBps: number;
    variants: Array<{
      sku: string;
      size?: string | undefined;
      color?: string | undefined;
      options: Record<string, unknown>;
      mrpPaise: number;
      sellingPricePaise: number;
      stock: number;
    }>;
  }): Promise<ProductDetail> {
    return db.transaction(async (tx) => {
      const minPricePaise = Math.min(...input.variants.map((v) => v.sellingPricePaise));
      const hasInStock = input.variants.some((v) => v.stock > 0);

      const [product] = await tx
        .insert(schema.products)
        .values({
          companyId: input.companyId,
          categoryId: input.categoryId,
          title: input.title,
          slug: input.slug,
          description: input.description,
          brand: input.brand,
          attributes: input.attributes,
          taxRateBps: input.taxRateBps,
          status: "draft",
          minPricePaise,
          hasInStock,
          searchTsv: sql`setweight(to_tsvector('english', ${input.title}), 'A') || setweight(to_tsvector('english', ${input.brand}), 'B') || setweight(to_tsvector('english', ${input.description}), 'C')`
        })
        .returning();
      if (!product) {
        throw new Error("Failed to insert product");
      }

      // Single batch insert for variants and inventory (no N+1 loop under bulk creates).
      const insertedVariants = await tx
        .insert(schema.productVariants)
        .values(
          input.variants.map((v) => ({
            productId: product.id,
            sku: v.sku,
            size: v.size ?? null,
            color: v.color ?? null,
            options: v.options,
            mrpPaise: v.mrpPaise,
            sellingPricePaise: v.sellingPricePaise
          }))
        )
        .returning();

      const stockBySku = new Map(input.variants.map((v) => [v.sku, v.stock]));
      const inventoryValues = insertedVariants.map((variant) => ({
        variantId: variant.id,
        availableQty: stockBySku.get(variant.sku) ?? 0,
        reservedQty: 0
      }));
      await tx.insert(schema.inventory).values(inventoryValues);

      const variantDetails: Array<VariantRow & { availableQty: number; reservedQty: number }> =
        insertedVariants.map((variant) => ({
          ...variant,
          availableQty: stockBySku.get(variant.sku) ?? 0,
          reservedQty: 0
        }));

      return { product, variants: variantDetails, images: [], pendingRevision: null };
    });
  }

  async function findById(id: string): Promise<ProductRow | null> {
    const [row] = await db
      .select()
      .from(schema.products)
      .where(and(eq(schema.products.id, id), isNull(schema.products.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async function findDetailById(id: string): Promise<ProductDetail | null> {
    const product = await findById(id);
    if (!product) return null;

    const variantRows = await db
      .select({
        variant: schema.productVariants,
        availableQty: schema.inventory.availableQty,
        reservedQty: schema.inventory.reservedQty
      })
      .from(schema.productVariants)
      .leftJoin(schema.inventory, eq(schema.inventory.variantId, schema.productVariants.id))
      .where(eq(schema.productVariants.productId, product.id));

    const images = await db
      .select()
      .from(schema.productImages)
      .where(eq(schema.productImages.productId, product.id))
      .orderBy(asc(schema.productImages.sortOrder));

    const [pendingRevision] = await db
      .select()
      .from(schema.productRevisions)
      .where(
        and(
          eq(schema.productRevisions.productId, product.id),
          eq(schema.productRevisions.status, "pending")
        )
      )
      .orderBy(desc(schema.productRevisions.createdAt))
      .limit(1);

    return {
      product,
      variants: variantRows.map((r) => ({
        ...r.variant,
        availableQty: r.availableQty ?? 0,
        reservedQty: r.reservedQty ?? 0
      })),
      images,
      pendingRevision: pendingRevision ?? null
    };
  }

  async function findLiveDetailBySlug(slug: string): Promise<ProductDetail | null> {
    const [product] = await db
      .select()
      .from(schema.products)
      .where(
        and(
          eq(schema.products.slug, slug),
          eq(schema.products.status, "live"),
          isNull(schema.products.deletedAt)
        )
      )
      .limit(1);
    if (!product) return null;
    return findDetailById(product.id);
  }

  async function listForSeller(input: {
    companyId: string;
    status?: string | undefined;
    limit: number;
    cursor?: { sortValue: string; id: string } | undefined;
  }): Promise<ProductRow[]> {
    const conditions = [
      eq(schema.products.companyId, input.companyId),
      isNull(schema.products.deletedAt)
    ];
    if (input.status) {
      conditions.push(eq(schema.products.status, input.status));
    }
    if (input.cursor) {
      const cursorDate = new Date(input.cursor.sortValue);
      conditions.push(
        or(
          lt(schema.products.createdAt, cursorDate),
          and(
            eq(schema.products.createdAt, cursorDate),
            lt(schema.products.id, input.cursor.id)
          )
        )!
      );
    }

    return db
      .select()
      .from(schema.products)
      .where(and(...conditions))
      .orderBy(desc(schema.products.createdAt), desc(schema.products.id))
      .limit(input.limit + 1);
  }

  async function listLive(input: {
    categoryId?: string | undefined;
    limit: number;
    cursor?: { sortValue: string; id: string } | undefined;
  }): Promise<ProductRow[]> {
    const conditions = [
      eq(schema.products.status, "live"),
      isNull(schema.products.deletedAt)
    ];
    if (input.categoryId) {
      conditions.push(eq(schema.products.categoryId, input.categoryId));
    }
    if (input.cursor) {
      const cursorDate = new Date(input.cursor.sortValue);
      conditions.push(
        or(
          lt(schema.products.createdAt, cursorDate),
          and(
            eq(schema.products.createdAt, cursorDate),
            lt(schema.products.id, input.cursor.id)
          )
        )!
      );
    }

    return db
      .select()
      .from(schema.products)
      .where(and(...conditions))
      .orderBy(desc(schema.products.createdAt), desc(schema.products.id))
      .limit(input.limit + 1);
  }

  async function updateProductFields(
    productId: string,
    patch: Partial<{
      title: string;
      description: string;
      brand: string;
      categoryId: string;
      attributes: Record<string, unknown>;
      taxRateBps: number;
    }>
  ): Promise<ProductRow | null> {
    const [row] = await db
      .update(schema.products)
      .set({
        ...patch,
        searchTsv: sql`setweight(to_tsvector('english', COALESCE(${patch.title ?? null}, ${schema.products.title})), 'A') || setweight(to_tsvector('english', COALESCE(${patch.brand ?? null}, ${schema.products.brand})), 'B') || setweight(to_tsvector('english', COALESCE(${patch.description ?? null}, ${schema.products.description})), 'C')`,
        updatedAt: new Date()
      })
      .where(eq(schema.products.id, productId))
      .returning();
    return row ?? null;
  }

  async function createPendingRevision(input: {
    productId: string;
    submittedBy: string;
    snapshot: Record<string, unknown>;
  }) {
    const [row] = await db
      .insert(schema.productRevisions)
      .values({
        productId: input.productId,
        submittedBy: input.submittedBy,
        snapshot: input.snapshot,
        status: "pending"
      })
      .returning();
    return row!;
  }

  async function updateVariantPriceAndStock(input: {
    productId: string;
    variantId: string;
    actorId: string;
    mrpPaise: number;
    sellingPricePaise: number;
    oldPricePaise: number;
    oldStock: number;
    newStock: number;
    source?: string;
  }): Promise<void> {
    await db.transaction(async (tx) => {
      await tx
        .update(schema.productVariants)
        .set({
          mrpPaise: input.mrpPaise,
          sellingPricePaise: input.sellingPricePaise,
          updatedAt: new Date()
        })
        .where(eq(schema.productVariants.id, input.variantId));

      await tx
        .update(schema.inventory)
        .set({ availableQty: input.newStock, updatedAt: new Date() })
        .where(eq(schema.inventory.variantId, input.variantId));

      await tx.insert(schema.productPriceStockLogs).values({
        variantId: input.variantId,
        actorId: input.actorId,
        oldPricePaise: input.oldPricePaise,
        newPricePaise: input.sellingPricePaise,
        oldStock: input.oldStock,
        newStock: input.newStock,
        source: input.source ?? "api"
      });

      const [agg] = await tx
        .select({
          minPrice: sql<number>`COALESCE(MIN(${schema.productVariants.sellingPricePaise}), 0)`,
          totalStock: sql<number>`COALESCE(SUM(${schema.inventory.availableQty}), 0)`
        })
        .from(schema.productVariants)
        .leftJoin(schema.inventory, eq(schema.inventory.variantId, schema.productVariants.id))
        .where(eq(schema.productVariants.productId, input.productId));

      await tx
        .update(schema.products)
        .set({
          minPricePaise: Number(agg?.minPrice ?? 0),
          hasInStock: Number(agg?.totalStock ?? 0) > 0,
          updatedAt: new Date()
        })
        .where(eq(schema.products.id, input.productId));
    });
  }

  async function softDeleteProduct(productId: string): Promise<void> {
    await db
      .update(schema.products)
      .set({ deletedAt: new Date(), status: "archived", updatedAt: new Date() })
      .where(eq(schema.products.id, productId));
  }

  async function listImages(productId: string): Promise<ProductImageRow[]> {
    return db
      .select()
      .from(schema.productImages)
      .where(eq(schema.productImages.productId, productId))
      .orderBy(asc(schema.productImages.sortOrder));
  }

  async function insertImage(input: {
    productId: string;
    storageKey: string;
    sortOrder: number;
    altText?: string | undefined;
  }): Promise<ProductImageRow> {
    const [row] = await db
      .insert(schema.productImages)
      .values({
        productId: input.productId,
        storageKey: input.storageKey,
        sortOrder: input.sortOrder,
        altText: input.altText ?? null,
        status: "pending"
      })
      .returning();
    return row!;
  }

  async function reorderImages(productId: string, orderedIds: string[]): Promise<ProductImageRow[]> {
    const cases = orderedIds.map((id, idx) => sql`WHEN ${schema.productImages.id} = ${id} THEN ${idx}`);
    return db.transaction(async (tx) => {
      await tx
        .update(schema.productImages)
        .set({ sortOrder: sql`CASE ${sql.join(cases, sql` `)} ELSE ${schema.productImages.sortOrder} END` })
        .where(eq(schema.productImages.productId, productId));

      return tx
        .select()
        .from(schema.productImages)
        .where(eq(schema.productImages.productId, productId))
        .orderBy(asc(schema.productImages.sortOrder));
    });
  }

  async function createBulkImport(input: {
    companyId: string;
    uploadedBy: string;
    fileKey: string;
    totalRows: number;
    errorRows: number;
    rowErrors: unknown;
  }) {
    const [row] = await db
      .insert(schema.productBulkImports)
      .values({
        companyId: input.companyId,
        uploadedBy: input.uploadedBy,
        fileKey: input.fileKey,
        status: "preview",
        totalRows: input.totalRows,
        errorRows: input.errorRows,
        rowErrors: input.rowErrors
      })
      .returning();
    return row!;
  }

  async function findBulkImportById(jobId: string) {
    const [row] = await db
      .select()
      .from(schema.productBulkImports)
      .where(eq(schema.productBulkImports.id, jobId))
      .limit(1);
    return row ?? null;
  }

  async function updateBulkImportStatus(
    jobId: string,
    patch: { status: string; successRows?: number; errorRows?: number; rowErrors?: unknown }
  ) {
    const [row] = await db
      .update(schema.productBulkImports)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(schema.productBulkImports.id, jobId))
      .returning();
    return row!;
  }

  async function setProductStatus(input: {
    productId: string;
    status: string;
    actorId: string;
    action: "submit" | "flag";
    metadata?: Record<string, unknown> | undefined;
  }): Promise<ProductRow | null> {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .update(schema.products)
        .set({ status: input.status, updatedAt: new Date() })
        .where(eq(schema.products.id, input.productId))
        .returning();
      await tx.insert(schema.approvalEvents).values({
        entityType: "product",
        entityId: input.productId,
        actorId: input.actorId,
        action: input.action,
        metadata: input.metadata ?? null
      });
      return row ?? null;
    });
  }

  return {
    createProductWithVariants,
    findById,
    findDetailById,
    findLiveDetailBySlug,
    listForSeller,
    listLive,
    updateProductFields,
    createPendingRevision,
    updateVariantPriceAndStock,
    softDeleteProduct,
    setProductStatus,
    listImages,
    insertImage,
    reorderImages,
    createBulkImport,
    findBulkImportById,
    updateBulkImportStatus
  };
}

export type ProductRepository = ReturnType<typeof createProductRepository>;
