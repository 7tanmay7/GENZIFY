import type { FastifyInstance } from "fastify";
import type { AppEnv } from "../../config/env.js";
import { parseInput } from "../../lib/http.js";
import { createAppError } from "@genzify/shared";
import { createAuthHooks } from "../../plugins/auth-guard.js";
import type { CompanyService } from "./service.js";
import {
  COMPANY_STATUSES,
  adminCompanyDecisionSchema,
  attachDocumentSchema,
  createCompanySchema,
  inviteMemberSchema,
  updateBankSchema,
  updateCompanyDetailsSchema,
  updateMemberSchema,
  updateRegistrationSchema
} from "./schemas.js";

export async function registerCompanyRoutes(
  app: FastifyInstance,
  companyService: CompanyService,
  env: Pick<AppEnv, "JWT_ACCESS_SECRET">
): Promise<void> {
  const { requireAuth, requireRole } = createAuthHooks(env.JWT_ACCESS_SECRET);

  // Seller onboarding & company management
  app.post("/api/v1/companies", { preHandler: [requireAuth] }, async (req, reply) => {
    const input = parseInput(createCompanySchema, req.body);
    const company = await companyService.createCompany(req.auth!.userId, input);
    reply.status(201).send({ data: { company }, requestId: String(req.id) });
  });

  app.get("/api/v1/companies/me", { preHandler: [requireAuth] }, async (req) => {
    const result = await companyService.getMyCompany(req.auth!.userId);
    return { data: result, requestId: String(req.id) };
  });

  app.patch("/api/v1/companies/me/details", { preHandler: [requireAuth] }, async (req) => {
    const input = parseInput(updateCompanyDetailsSchema, req.body);
    const company = await companyService.updateDetails(req.auth!.userId, input);
    return { data: { company }, requestId: String(req.id) };
  });

  app.patch("/api/v1/companies/me/registration", { preHandler: [requireAuth] }, async (req) => {
    const input = parseInput(updateRegistrationSchema, req.body);
    const company = await companyService.updateRegistration(req.auth!.userId, input);
    return { data: { company }, requestId: String(req.id) };
  });

  app.patch("/api/v1/companies/me/bank", { preHandler: [requireAuth] }, async (req) => {
    const input = parseInput(updateBankSchema, req.body);
    const company = await companyService.updateBank(req.auth!.userId, input);
    return { data: { company }, requestId: String(req.id) };
  });

  app.post("/api/v1/companies/me/documents", { preHandler: [requireAuth] }, async (req, reply) => {
    const input = parseInput(attachDocumentSchema, req.body);
    const document = await companyService.attachDocument(req.auth!.userId, input);
    reply.status(201).send({ data: { document }, requestId: String(req.id) });
  });

  app.get<{ Params: { docId: string } }>(
    "/api/v1/companies/me/documents/:docId/url",
    { preHandler: [requireAuth] },
    async (req) => {
      const signed = await companyService.getDocumentSignedUrl(
        { userId: req.auth!.userId, role: req.auth!.role },
        req.params.docId
      );
      return { data: signed, requestId: String(req.id) };
    }
  );

  app.post("/api/v1/companies/me/submit", { preHandler: [requireAuth] }, async (req) => {
    const company = await companyService.submitForReview(req.auth!.userId, {
      ipAddress: req.ip || undefined,
      requestId: String(req.id)
    });
    return { data: { company }, requestId: String(req.id) };
  });

  // Team management
  app.get("/api/v1/companies/me/team", { preHandler: [requireAuth] }, async (req) => {
    const members = await companyService.listTeam(req.auth!.userId);
    return { data: { members }, requestId: String(req.id) };
  });

  app.post("/api/v1/companies/me/team/invite", { preHandler: [requireAuth] }, async (req, reply) => {
    const input = parseInput(inviteMemberSchema, req.body);
    const member = await companyService.inviteMember(req.auth!.userId, input);
    reply.status(201).send({ data: { member }, requestId: String(req.id) });
  });

  app.patch<{ Params: { memberId: string } }>(
    "/api/v1/companies/me/team/:memberId",
    { preHandler: [requireAuth] },
    async (req) => {
      const input = parseInput(updateMemberSchema, req.body);
      const member = await companyService.updateMember(
        req.auth!.userId,
        req.params.memberId,
        input.permissions
      );
      return { data: { member }, requestId: String(req.id) };
    }
  );

  app.delete<{ Params: { memberId: string } }>(
    "/api/v1/companies/me/team/:memberId",
    { preHandler: [requireAuth] },
    async (req) => {
      const result = await companyService.removeMember(req.auth!.userId, req.params.memberId);
      return { data: result, requestId: String(req.id) };
    }
  );

  // Public storefront profile
  app.get<{ Params: { slug: string } }>("/api/v1/companies/:slug", async (req) => {
    const company = await companyService.getPublicProfile(req.params.slug);
    return { data: { company }, requestId: String(req.id) };
  });

  // Admin verification queue (requires 2FA-verified admin role)
  app.get<{ Querystring: { status?: string; cursor?: string; limit?: string } }>(
    "/api/v1/admin/companies",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      if (
        req.query.status !== undefined &&
        !(COMPANY_STATUSES as readonly string[]).includes(req.query.status)
      ) {
        throw createAppError({
          code: "VALIDATION_ERROR",
          statusCode: 400,
          message: `Invalid company status filter: ${req.query.status}`
        });
      }
      const limitNum = req.query.limit ? Number(req.query.limit) : undefined;
      const result = await companyService.listForAdmin({
        status: req.query.status,
        cursor: req.query.cursor,
        limit: Number.isFinite(limitNum) ? limitNum : undefined
      });
      return { data: result.rows, meta: result.meta, requestId: String(req.id) };
    }
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/admin/companies/:id",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      const result = await companyService.getForAdmin(req.params.id);
      return { data: result, requestId: String(req.id) };
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/admin/companies/:id/decision",
    { preHandler: [requireRole("admin")] },
    async (req) => {
      const input = parseInput(adminCompanyDecisionSchema, req.body);
      const company = await companyService.decideForAdmin(req.auth!.userId, req.params.id, input, {
        ipAddress: req.ip || undefined,
        requestId: String(req.id)
      });
      return { data: { company }, requestId: String(req.id) };
    }
  );
}
