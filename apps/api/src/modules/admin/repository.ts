import { and, count, desc, eq, isNull, lt, lte, or, sql } from "drizzle-orm";
import { schema } from "@genzify/db";
import type { AppDb } from "../auth/repository.js";

export function createAdminRepository(db: AppDb) {
  async function getOverviewCounts() {
    const [
      [pendingCompanies],
      [pendingProducts],
      [pendingRevisions],
      [liveProducts],
      [totalUsers],
      [openTickets]
    ] = await Promise.all([
      db
        .select({ value: count() })
        .from(schema.companies)
        .where(and(eq(schema.companies.status, "pending"), isNull(schema.companies.deletedAt))),
      db
        .select({ value: count() })
        .from(schema.products)
        .where(and(eq(schema.products.status, "pending_review"), isNull(schema.products.deletedAt))),
      db
        .select({ value: count() })
        .from(schema.productRevisions)
        .where(eq(schema.productRevisions.status, "pending")),
      db
        .select({ value: count() })
        .from(schema.products)
        .where(and(eq(schema.products.status, "live"), isNull(schema.products.deletedAt))),
      db.select({ value: count() }).from(schema.users).where(isNull(schema.users.deletedAt)),
      db
        .select({ value: count() })
        .from(schema.supportTickets)
        .where(eq(schema.supportTickets.status, "open"))
    ]);

    return {
      pendingCompanies: Number(pendingCompanies?.value ?? 0),
      pendingProducts: Number(pendingProducts?.value ?? 0),
      pendingRevisions: Number(pendingRevisions?.value ?? 0),
      liveProducts: Number(liveProducts?.value ?? 0),
      totalUsers: Number(totalUsers?.value ?? 0),
      openTickets: Number(openTickets?.value ?? 0)
    };
  }

  async function listProductsQueue(input: {
    status?: string | undefined;
    limit: number;
    cursor?: { sortValue: string; id: string } | undefined;
  }) {
    const conditions = [isNull(schema.products.deletedAt)];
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
      .select({
        id: schema.products.id,
        title: schema.products.title,
        brand: schema.products.brand,
        status: schema.products.status,
        companyId: schema.products.companyId,
        companyName: schema.companies.brandName,
        minPricePaise: schema.products.minPricePaise,
        createdAt: schema.products.createdAt,
        updatedAt: schema.products.updatedAt
      })
      .from(schema.products)
      .innerJoin(schema.companies, eq(schema.companies.id, schema.products.companyId))
      .where(and(...conditions))
      .orderBy(desc(schema.products.createdAt), desc(schema.products.id))
      .limit(input.limit + 1);
  }

  async function findLatestPendingRevision(productId: string) {
    const [row] = await db
      .select()
      .from(schema.productRevisions)
      .where(
        and(
          eq(schema.productRevisions.productId, productId),
          eq(schema.productRevisions.status, "pending")
        )
      )
      .orderBy(desc(schema.productRevisions.createdAt))
      .limit(1);
    return row ?? null;
  }

  async function applyProductDecision(input: {
    productId: string;
    adminId: string;
    decision: "approve" | "reject";
    nextStatus: string;
    reason?: string | undefined;
    ipAddress?: string | undefined;
    requestId?: string | undefined;
  }) {
    await db.transaction(async (tx) => {
      await tx
        .update(schema.products)
        .set({ status: input.nextStatus, updatedAt: new Date() })
        .where(eq(schema.products.id, input.productId));

      await tx.insert(schema.approvalEvents).values({
        entityType: "product",
        entityId: input.productId,
        actorId: input.adminId,
        action: input.decision,
        reason: input.reason ?? null
      });

      await tx.insert(schema.auditLogs).values({
        actorId: input.adminId,
        actorRole: "admin",
        action: `product.${input.decision}`,
        entityType: "product",
        entityId: input.productId,
        afterJson: { nextStatus: input.nextStatus, reason: input.reason ?? null },
        ipAddress: input.ipAddress ?? null,
        requestId: input.requestId ?? null
      });
    });
  }

  async function applyRevisionDecision(input: {
    productId: string;
    revisionId: string;
    adminId: string;
    decision: "approve" | "reject";
    snapshot: Record<string, unknown>;
    reason?: string | undefined;
    ipAddress?: string | undefined;
    requestId?: string | undefined;
  }) {
    await db.transaction(async (tx) => {
      if (input.decision === "approve") {
        const patch: Partial<typeof schema.products.$inferInsert> = {
          updatedAt: new Date()
        };
        if (typeof input.snapshot.title === "string") patch.title = input.snapshot.title;
        if (typeof input.snapshot.description === "string")
          patch.description = input.snapshot.description;
        if (typeof input.snapshot.brand === "string") patch.brand = input.snapshot.brand;
        if (typeof input.snapshot.categoryId === "string")
          patch.categoryId = input.snapshot.categoryId;
        if (typeof input.snapshot.attributes === "object" && input.snapshot.attributes !== null) {
          patch.attributes = input.snapshot.attributes;
        }
        if (typeof input.snapshot.taxRateBps === "number")
          patch.taxRateBps = input.snapshot.taxRateBps;

        await tx
          .update(schema.products)
          .set({
            ...patch,
            searchTsv: sql`setweight(to_tsvector('english', COALESCE(${patch.title ?? null}, ${schema.products.title})), 'A') || setweight(to_tsvector('english', COALESCE(${patch.brand ?? null}, ${schema.products.brand})), 'B') || setweight(to_tsvector('english', COALESCE(${patch.description ?? null}, ${schema.products.description})), 'C')`
          })
          .where(eq(schema.products.id, input.productId));
      }

      await tx
        .update(schema.productRevisions)
        .set({
          status: input.decision === "approve" ? "approved" : "rejected",
          rejectReason: input.decision === "reject" ? (input.reason ?? null) : null,
          reviewedBy: input.adminId,
          reviewedAt: new Date()
        })
        .where(eq(schema.productRevisions.id, input.revisionId));

      await tx.insert(schema.approvalEvents).values({
        entityType: "revision",
        entityId: input.revisionId,
        actorId: input.adminId,
        action: input.decision,
        reason: input.reason ?? null
      });

      await tx.insert(schema.auditLogs).values({
        actorId: input.adminId,
        actorRole: "admin",
        action: `product_revision.${input.decision}`,
        entityType: "product",
        entityId: input.productId,
        afterJson: { revisionId: input.revisionId, reason: input.reason ?? null },
        ipAddress: input.ipAddress ?? null,
        requestId: input.requestId ?? null
      });
    });
  }

  async function listUsers(input: {
    role?: string | undefined;
    limit: number;
    cursor?: { sortValue: string; id: string } | undefined;
  }) {
    const conditions = [isNull(schema.users.deletedAt)];
    if (input.role) {
      conditions.push(eq(schema.users.role, input.role));
    }
    if (input.cursor) {
      const cursorDate = new Date(input.cursor.sortValue);
      conditions.push(
        or(
          lt(schema.users.createdAt, cursorDate),
          and(eq(schema.users.createdAt, cursorDate), lt(schema.users.id, input.cursor.id))
        )!
      );
    }

    return db
      .select({
        id: schema.users.id,
        email: schema.users.email,
        name: schema.users.name,
        role: schema.users.role,
        emailVerified: schema.users.emailVerified,
        totpEnabled: schema.users.totpEnabled,
        status: schema.users.status,
        createdAt: schema.users.createdAt
      })
      .from(schema.users)
      .where(and(...conditions))
      .orderBy(desc(schema.users.createdAt), desc(schema.users.id))
      .limit(input.limit + 1);
  }

  async function updateUserStatus(input: {
    targetUserId: string;
    status: "active" | "suspended";
    adminId: string;
    ipAddress?: string | undefined;
    requestId?: string | undefined;
  }) {
    const [updated] = await db
      .update(schema.users)
      .set({ status: input.status, updatedAt: new Date() })
      .where(and(eq(schema.users.id, input.targetUserId), isNull(schema.users.deletedAt)))
      .returning({
        id: schema.users.id,
        email: schema.users.email,
        role: schema.users.role,
        status: schema.users.status
      });
    if (!updated) return null;

    if (input.status === "suspended") {
      await db
        .update(schema.sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(schema.sessions.userId, input.targetUserId), isNull(schema.sessions.revokedAt)));
    }

    await db.insert(schema.auditLogs).values({
      actorId: input.adminId,
      actorRole: "admin",
      action: `user.status_${input.status}`,
      entityType: "user",
      entityId: input.targetUserId,
      afterJson: { status: input.status },
      ipAddress: input.ipAddress ?? null,
      requestId: input.requestId ?? null
    });

    return updated;
  }

  async function listAuditLogs(input: {
    entityType?: string | undefined;
    limit: number;
    cursor?: { sortValue: string; id: string } | undefined;
  }) {
    const conditions = [];
    if (input.entityType) {
      conditions.push(eq(schema.auditLogs.entityType, input.entityType));
    }
    if (input.cursor) {
      const cursorDate = new Date(input.cursor.sortValue);
      conditions.push(
        or(
          lt(schema.auditLogs.createdAt, cursorDate),
          and(
            eq(schema.auditLogs.createdAt, cursorDate),
            lt(schema.auditLogs.id, input.cursor.id)
          )
        )!
      );
    }

    return db
      .select()
      .from(schema.auditLogs)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(schema.auditLogs.createdAt), desc(schema.auditLogs.id))
      .limit(input.limit + 1);
  }

  async function getSellerDashboard(companyId: string) {
    const [statusCounts, lowStockRows, [orderStats]] = await Promise.all([
      db
        .select({
          status: schema.products.status,
          count: count()
        })
        .from(schema.products)
        .where(and(eq(schema.products.companyId, companyId), isNull(schema.products.deletedAt)))
        .groupBy(schema.products.status),
      db
        .select({
          variantId: schema.productVariants.id,
          productId: schema.productVariants.productId,
          productTitle: schema.products.title,
          sku: schema.productVariants.sku,
          availableQty: schema.inventory.availableQty,
          lowStockThreshold: schema.inventory.lowStockThreshold
        })
        .from(schema.inventory)
        .innerJoin(
          schema.productVariants,
          eq(schema.productVariants.id, schema.inventory.variantId)
        )
        .innerJoin(schema.products, eq(schema.products.id, schema.productVariants.productId))
        .where(
          and(
            eq(schema.products.companyId, companyId),
            isNull(schema.products.deletedAt),
            lte(schema.inventory.availableQty, schema.inventory.lowStockThreshold)
          )
        )
        .limit(20),
      db
        .select({
          totalOrders: count(),
          revenuePaise: sql<number>`COALESCE(SUM(${schema.sellerOrders.totalPaise}), 0)`
        })
        .from(schema.sellerOrders)
        .where(eq(schema.sellerOrders.companyId, companyId))
    ]);

    const byStatus: Record<string, number> = {};
    let totalProducts = 0;
    for (const row of statusCounts) {
      const n = Number(row.count);
      byStatus[row.status] = n;
      totalProducts += n;
    }

    return {
      totalProducts,
      productsByStatus: byStatus,
      lowStockCount: lowStockRows.length,
      lowStockItems: lowStockRows,
      totalOrders: Number(orderStats?.totalOrders ?? 0),
      revenuePaise: Number(orderStats?.revenuePaise ?? 0)
    };
  }

  return {
    getOverviewCounts,
    listProductsQueue,
    findLatestPendingRevision,
    applyProductDecision,
    applyRevisionDecision,
    listUsers,
    updateUserStatus,
    listAuditLogs,
    getSellerDashboard
  };
}

export type AdminRepository = ReturnType<typeof createAdminRepository>;
