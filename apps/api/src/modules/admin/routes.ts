import type { FastifyInstance } from "fastify";
import { createAppError } from "@genzify/shared";
import type { AppEnv } from "../../config/env.js";
import { parseInput } from "../../lib/http.js";
import { createAuthHooks } from "../../plugins/auth-guard.js";
import type { CompanyRepository } from "../companies/repository.js";
import type { AdminRepository } from "./repository.js";
import type { AdminService } from "./service.js";
import { adminProductDecisionSchema, adminUserStatusSchema } from "./schemas.js";

export async function registerAdminRoutes(
  app: FastifyInstance,
  adminService: AdminService,
  adminRepo: Pick<AdminRepository, "getSellerDashboard">,
  companyRepo: Pick<CompanyRepository, "findMembershipByUserId">,
  env: Pick<AppEnv, "JWT_ACCESS_SECRET">
): Promise<void> {
  const { requireAuth, requireRole } = createAuthHooks(env.JWT_ACCESS_SECRET);

  // Seller dashboard overview
  app.get(
    "/api/v1/companies/me/dashboard",
    { preHandler: [requireAuth] },
    async (req) => {
      const membership = await companyRepo.findMembershipByUserId(req.auth!.userId);
      if (!membership) {
        throw createAppError({
          code: "NOT_FOUND",
          statusCode: 404,
          message: "You do not belong to any company yet"
        });
      }
      const dashboard = await adminRepo.getSellerDashboard(membership.companyId);
      return { data: dashboard, requestId: String(req.id) };
    }
  );

  // Admin overview & queues (all require 2FA-verified admin role)
  app.get("/api/v1/admin/overview", { preHandler: [requireRole("admin")] }, async (req) => {
    const overview = await adminService.getOverview();
    return { data: overview, requestId: String(req.id) };
  });

  app.get<{ Querystring: { status?: string; cursor?: string; limit?: string } }>(
    "/api/v1/admin/products",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      const limitNum = req.query.limit ? Number(req.query.limit) : undefined;
      const result = await adminService.listProductsQueue({
        status: req.query.status,
        cursor: req.query.cursor,
        limit: Number.isFinite(limitNum) ? limitNum : undefined
      });
      return { data: result.rows, meta: result.meta, requestId: String(req.id) };
    }
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/admin/products/:id/diff",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      const result = await adminService.getProductDiff(req.params.id);
      return { data: result, requestId: String(req.id) };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/admin/products/:id/decision",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      const input = parseInput(adminProductDecisionSchema, req.body);
      const result = await adminService.decideProduct(req.auth!.userId, req.params.id, input, {
        ipAddress: req.ip || undefined,
        requestId: String(req.id)
      });
      return { data: result, requestId: String(req.id) };
    }
  );

  app.get<{ Querystring: { role?: string; cursor?: string; limit?: string } }>(
    "/api/v1/admin/users",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      const limitNum = req.query.limit ? Number(req.query.limit) : undefined;
      const result = await adminService.listUsers({
        role: req.query.role,
        cursor: req.query.cursor,
        limit: Number.isFinite(limitNum) ? limitNum : undefined
      });
      return { data: result.rows, meta: result.meta, requestId: String(req.id) };
    }
  );

  app.patch<{ Params: { id: string } }>(
    "/api/v1/admin/users/:id/status",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      const input = parseInput(adminUserStatusSchema, req.body);
      const user = await adminService.setUserStatus(req.auth!.userId, req.params.id, input.status, {
        ipAddress: req.ip || undefined,
        requestId: String(req.id)
      });
      return { data: { user }, requestId: String(req.id) };
    }
  );

  app.get<{ Querystring: { entityType?: string; cursor?: string; limit?: string } }>(
    "/api/v1/admin/audit-logs",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      const limitNum = req.query.limit ? Number(req.query.limit) : undefined;
      const result = await adminService.listAuditLogs({
        entityType: req.query.entityType,
        cursor: req.query.cursor,
        limit: Number.isFinite(limitNum) ? limitNum : undefined
      });
      return { data: result.rows, meta: result.meta, requestId: String(req.id) };
    }
  );
}
