import {
  buildPageMeta,
  clampPageSize,
  createAppError,
  decodeCursor
} from "@genzify/shared";
import type { ProductRepository } from "../products/repository.js";
import type { AdminRepository } from "./repository.js";
import type { AdminProductDecisionInput } from "./schemas.js";

export interface AdminServiceDeps {
  repo: AdminRepository;
  productRepo: Pick<ProductRepository, "findById">;
}

export function computeDiff(
  live: Record<string, unknown>,
  proposed: Record<string, unknown>
): Array<{ field: string; current: unknown; proposed: unknown }> {
  const fields = ["title", "description", "brand", "categoryId", "attributes", "taxRateBps"];
  const changes: Array<{ field: string; current: unknown; proposed: unknown }> = [];
  for (const field of fields) {
    const cur = live[field];
    const next = proposed[field];
    if (next !== undefined && JSON.stringify(cur) !== JSON.stringify(next)) {
      changes.push({ field, current: cur, proposed: next });
    }
  }
  return changes;
}

export function createAdminService(deps: AdminServiceDeps) {
  const { repo, productRepo } = deps;

  async function getOverview() {
    return repo.getOverviewCounts();
  }

  async function listProductsQueue(query: {
    status?: string | undefined;
    cursor?: string | undefined;
    limit?: number | undefined;
  }) {
    const limit = clampPageSize(query.limit);
    const decoded = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && (!decoded || typeof decoded.sortValue !== "string")) {
      throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: "Invalid cursor" });
    }
    const items = await repo.listProductsQueue({
      status: query.status,
      limit,
      cursor: decoded ? { sortValue: String(decoded.sortValue), id: decoded.id } : undefined
    });
    const page = buildPageMeta(items, limit, (p) => p.createdAt.toISOString());
    return { rows: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } };
  }

  async function getProductDiff(productId: string) {
    const product = await productRepo.findById(productId);
    if (!product) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Product not found" });
    }
    const revision = await repo.findLatestPendingRevision(productId);
    const changes = revision
      ? computeDiff(
          product as unknown as Record<string, unknown>,
          revision.snapshot as Record<string, unknown>
        )
      : [];
    return { product, pendingRevision: revision, changes };
  }

  async function decideProduct(
    adminId: string,
    productId: string,
    input: AdminProductDecisionInput,
    meta: { ipAddress?: string | undefined; requestId?: string | undefined }
  ) {
    const product = await productRepo.findById(productId);
    if (!product) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Product not found" });
    }

    const pendingRevision = await repo.findLatestPendingRevision(productId);
    if (pendingRevision) {
      await repo.applyRevisionDecision({
        productId,
        revisionId: pendingRevision.id,
        adminId,
        decision: input.decision,
        snapshot: pendingRevision.snapshot as Record<string, unknown>,
        reason: input.reason,
        ipAddress: meta.ipAddress,
        requestId: meta.requestId
      });
      return {
        target: "revision" as const,
        product: (await productRepo.findById(productId))!
      };
    }

    if (product.status !== "pending_review") {
      throw createAppError({
        code: "INVALID_STATE_TRANSITION",
        statusCode: 409,
        message: `Product in status '${product.status}' is not awaiting review`
      });
    }

    const nextStatus =
      input.decision === "approve"
        ? input.publishImmediately
          ? "live"
          : "approved"
        : "rejected";

    await repo.applyProductDecision({
      productId,
      adminId,
      decision: input.decision,
      nextStatus,
      reason: input.reason,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId
    });

    return {
      target: "product" as const,
      product: (await productRepo.findById(productId))!
    };
  }

  async function listUsers(query: {
    role?: string | undefined;
    cursor?: string | undefined;
    limit?: number | undefined;
  }) {
    const limit = clampPageSize(query.limit);
    const decoded = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && (!decoded || typeof decoded.sortValue !== "string")) {
      throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: "Invalid cursor" });
    }
    const items = await repo.listUsers({
      role: query.role,
      limit,
      cursor: decoded ? { sortValue: String(decoded.sortValue), id: decoded.id } : undefined
    });
    const page = buildPageMeta(items, limit, (u) => u.createdAt.toISOString());
    return { rows: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } };
  }

  async function setUserStatus(
    adminId: string,
    targetUserId: string,
    status: "active" | "suspended",
    meta: { ipAddress?: string | undefined; requestId?: string | undefined }
  ) {
    if (adminId === targetUserId && status === "suspended") {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Admins cannot suspend their own account"
      });
    }
    const updated = await repo.updateUserStatus({
      targetUserId,
      status,
      adminId,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId
    });
    if (!updated) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "User not found" });
    }
    return updated;
  }

  async function listAuditLogs(query: {
    entityType?: string | undefined;
    cursor?: string | undefined;
    limit?: number | undefined;
  }) {
    const limit = clampPageSize(query.limit);
    const decoded = query.cursor ? decodeCursor(query.cursor) : null;
    if (query.cursor && (!decoded || typeof decoded.sortValue !== "string")) {
      throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: "Invalid cursor" });
    }
    const items = await repo.listAuditLogs({
      entityType: query.entityType,
      limit,
      cursor: decoded ? { sortValue: String(decoded.sortValue), id: decoded.id } : undefined
    });
    const page = buildPageMeta(items, limit, (l) => l.createdAt.toISOString());
    return { rows: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } };
  }

  return {
    getOverview,
    listProductsQueue,
    getProductDiff,
    decideProduct,
    listUsers,
    setUserStatus,
    listAuditLogs
  };
}

export type AdminService = ReturnType<typeof createAdminService>;
