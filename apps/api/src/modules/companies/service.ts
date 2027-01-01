import { randomBytes } from "node:crypto";
import {
  buildPageMeta,
  clampPageSize,
  createAppError,
  decodeCursor,
  hasSellerPermission,
  slugify,
  type SellerPermission
} from "@genzify/shared";
import type { AppEnv } from "../../config/env.js";
import { decryptSecret, encryptSecret } from "../../lib/crypto.js";
import { isPgUniqueViolation } from "../../lib/http.js";
import { verifyCompanyIdentity } from "../../lib/kyc.js";
import type { PrivateStorageSigner } from "../../lib/storage.js";
import type { AuthRepository } from "../auth/repository.js";
import type { CompanyDocumentRow, CompanyRepository, CompanyRow } from "./repository.js";
import type {
  AdminCompanyDecisionInput,
  AttachDocumentInput,
  CreateCompanyInput,
  UpdateBankInput,
  UpdateRegistrationInput
} from "./schemas.js";

export interface CompanyView {
  id: string;
  legalName: string;
  brandName: string;
  slug: string;
  businessType: string;
  address: unknown;
  regIdType: string | null;
  regIdValue: string | null;
  pan: string | null;
  bankAccountMasked: string | null;
  bankIfsc: string | null;
  hasBankDetails: boolean;
  status: string;
  rejectReason: string | null;
  onboardingStep: number;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyDocumentView {
  id: string;
  docType: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface CompanyServiceDeps {
  repo: CompanyRepository;
  authRepo: Pick<AuthRepository, "findUserById">;
  storage: PrivateStorageSigner;
  env: Pick<AppEnv, "BANK_ENCRYPTION_KEY_BASE64" | "BANK_ENCRYPTION_KEY_VERSION">;
}

function maskBankAccount(encrypted: string | null, keyBase64: string): string | null {
  if (!encrypted) return null;
  const plain = decryptSecret(encrypted, keyBase64);
  const last4 = plain.slice(-4);
  return `${"*".repeat(Math.max(4, plain.length - 4))}${last4}`;
}

function toCompanyView(row: CompanyRow, keyBase64: string): CompanyView {
  return {
    id: row.id,
    legalName: row.legalName,
    brandName: row.brandName,
    slug: row.slug,
    businessType: row.businessType,
    address: row.addressJson,
    regIdType: row.regIdType,
    regIdValue: row.regIdValue,
    pan: row.pan,
    bankAccountMasked: maskBankAccount(row.bankAccountEnc, keyBase64),
    bankIfsc: row.bankIfsc,
    hasBankDetails: Boolean(row.bankAccountEnc && row.bankIfsc),
    status: row.status,
    rejectReason: row.rejectReason,
    onboardingStep: row.onboardingStep,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function toDocumentView(doc: CompanyDocumentRow): CompanyDocumentView {
  return {
    id: doc.id,
    docType: doc.docType,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    createdAt: doc.createdAt.toISOString()
  };
}

function assertEditableStatus(status: string): void {
  if (status === "pending" || status === "suspended") {
    throw createAppError({
      code: "INVALID_STATE_TRANSITION",
      statusCode: 409,
      message: `Company details cannot be modified while status is ${status}`
    });
  }
}

export function createCompanyService(deps: CompanyServiceDeps) {
  const { repo, authRepo, storage, env } = deps;

  async function requireMemberCompany(
    userId: string,
    requiredPermission?: SellerPermission
  ): Promise<{ company: CompanyRow; memberRole: "owner" | "staff" }> {
    const member = await repo.findMembershipByUserId(userId);
    if (!member) {
      throw createAppError({
        code: "NOT_FOUND",
        statusCode: 404,
        message: "You do not belong to any company yet"
      });
    }
    const memberRole = member.role as "owner" | "staff";
    if (requiredPermission && !hasSellerPermission(memberRole, member.permissions, requiredPermission)) {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: `Missing required permission: ${requiredPermission}`
      });
    }
    const company = await repo.findCompanyById(member.companyId);
    if (!company) {
      throw createAppError({
        code: "NOT_FOUND",
        statusCode: 404,
        message: "Company not found"
      });
    }
    return { company, memberRole };
  }

  async function createCompany(userId: string, input: CreateCompanyInput): Promise<CompanyView> {
    const user = await authRepo.findUserById(userId);
    if (!user) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "User not found" });
    }
    if (!user.emailVerified) {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: "Verify your email before registering a company"
      });
    }
    const existing = await repo.findMembershipByUserId(userId);
    if (existing) {
      throw createAppError({
        code: "CONFLICT",
        statusCode: 409,
        message: "User already belongs to a company"
      });
    }

    const baseSlug = slugify(input.brandName) || "seller";
    const uniqueSlug = `${baseSlug}-${randomBytes(3).toString("hex")}`;
    const company = await repo.createCompanyWithOwner({
      legalName: input.legalName,
      brandName: input.brandName,
      slug: uniqueSlug,
      businessType: input.businessType,
      addressJson: input.address,
      ownerUserId: userId
    });
    return toCompanyView(company, env.BANK_ENCRYPTION_KEY_BASE64);
  }

  async function getMyCompany(userId: string): Promise<{
    company: CompanyView;
    documents: CompanyDocumentView[];
    memberRole: "owner" | "staff";
  }> {
    const { company, memberRole } = await requireMemberCompany(userId, "company:read");
    const docs = await repo.listDocuments(company.id);
    return {
      company: toCompanyView(company, env.BANK_ENCRYPTION_KEY_BASE64),
      documents: docs.map(toDocumentView),
      memberRole
    };
  }

  async function updateDetails(userId: string, input: CreateCompanyInput): Promise<CompanyView> {
    const { company } = await requireMemberCompany(userId, "company:write");
    assertEditableStatus(company.status);
    const updated = await repo.updateDetails(company.id, {
      legalName: input.legalName,
      brandName: input.brandName,
      businessType: input.businessType,
      addressJson: input.address
    });
    return toCompanyView(updated!, env.BANK_ENCRYPTION_KEY_BASE64);
  }

  async function updateRegistration(
    userId: string,
    input: UpdateRegistrationInput
  ): Promise<CompanyView> {
    const { company } = await requireMemberCompany(userId, "company:write");
    assertEditableStatus(company.status);
    try {
      const updated = await repo.updateRegistration(company.id, {
        regIdType: input.regIdType,
        regIdValue: input.regIdValue,
        pan: input.pan,
        onboardingStep: Math.max(company.onboardingStep, 3)
      });
      return toCompanyView(updated!, env.BANK_ENCRYPTION_KEY_BASE64);
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw createAppError({
          code: "CONFLICT",
          statusCode: 409,
          message: "A company with this registration ID or PAN is already registered"
        });
      }
      throw err;
    }
  }

  async function updateBank(userId: string, input: UpdateBankInput): Promise<CompanyView> {
    const { company } = await requireMemberCompany(userId, "company:write");
    assertEditableStatus(company.status);
    const bankAccountEnc = encryptSecret(input.accountNumber, env.BANK_ENCRYPTION_KEY_BASE64);
    const bankHolderEnc = encryptSecret(input.accountHolderName, env.BANK_ENCRYPTION_KEY_BASE64);
    const updated = await repo.updateBank(company.id, {
      bankAccountEnc,
      bankIfsc: input.ifsc,
      bankHolderEnc,
      encKeyVersion: env.BANK_ENCRYPTION_KEY_VERSION,
      onboardingStep: Math.max(company.onboardingStep, 4)
    });
    return toCompanyView(updated!, env.BANK_ENCRYPTION_KEY_BASE64);
  }

  async function attachDocument(
    userId: string,
    input: AttachDocumentInput
  ): Promise<CompanyDocumentView> {
    const { company } = await requireMemberCompany(userId, "company:write");
    const expectedPrefix = `kyc/${company.id}/`;
    if (!input.storageKey.startsWith(expectedPrefix)) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Document storage key must belong to your company folder"
      });
    }
    try {
      const doc = await repo.insertDocument({
        companyId: company.id,
        docType: input.docType,
        storageKey: input.storageKey,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        uploadedBy: userId
      });
      return toDocumentView(doc);
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw createAppError({
          code: "CONFLICT",
          statusCode: 409,
          message: "Document key already exists"
        });
      }
      throw err;
    }
  }

  async function getDocumentSignedUrl(
    actor: { userId: string; role: string },
    docId: string
  ): Promise<{ url: string; expiresAt: string }> {
    const doc = await repo.findDocumentById(docId);
    if (!doc) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Document not found" });
    }

    if (actor.role !== "admin") {
      const { company } = await requireMemberCompany(actor.userId, "company:read");
      if (company.id !== doc.companyId) {
        throw createAppError({
          code: "FORBIDDEN",
          statusCode: 403,
          message: "You cannot access another company's documents"
        });
      }
    }

    return storage.createSignedReadUrl(doc.storageKey, 300);
  }

  async function submitForReview(
    userId: string,
    meta: { ipAddress?: string | undefined; requestId?: string | undefined }
  ): Promise<CompanyView> {
    const { company } = await requireMemberCompany(userId, "company:write");
    if (company.status !== "draft" && company.status !== "rejected") {
      throw createAppError({
        code: "INVALID_STATE_TRANSITION",
        statusCode: 409,
        message: `Company in status '${company.status}' cannot be submitted for review`
      });
    }
    if (!company.regIdType || !company.regIdValue || !company.pan) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Complete registration ID and PAN before submitting"
      });
    }
    if (!company.bankAccountEnc || !company.bankIfsc) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Complete bank details before submitting"
      });
    }
    const docs = await repo.listDocuments(company.id);
    if (!docs.some((d) => d.docType === "pan")) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Upload your PAN document before submitting"
      });
    }

    const kycResult = await verifyCompanyIdentity({
      legalName: company.legalName,
      regIdType: company.regIdType as "gstin" | "cin" | "udyam",
      regIdValue: company.regIdValue,
      pan: company.pan
    });

    const updated = await repo.setCompanyStatus({
      companyId: company.id,
      status: "pending",
      rejectReason: null,
      onboardingStep: 5
    });

    await repo.recordApprovalAndAudit({
      entityId: company.id,
      actorId: userId,
      actorRole: "seller",
      action: "submit",
      metadata: { kycProvider: kycResult.provider, kycStatus: kycResult.status },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId
    });

    return toCompanyView(updated!, env.BANK_ENCRYPTION_KEY_BASE64);
  }

  async function listTeam(userId: string) {
    const { company } = await requireMemberCompany(userId, "company:read");
    return repo.listTeamMembers(company.id);
  }

  async function inviteMember(userId: string, input: { email: string; permissions: string[] }) {
    const { company } = await requireMemberCompany(userId, "team:manage");
    const target = await repo.findUserByEmail(input.email);
    if (!target) {
      throw createAppError({
        code: "NOT_FOUND",
        statusCode: 404,
        message: "Invited user must create a Genzify account first"
      });
    }
    try {
      return await repo.addTeamMember({
        companyId: company.id,
        userId: target.id,
        permissions: input.permissions
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw createAppError({
          code: "CONFLICT",
          statusCode: 409,
          message: "User is already a member of this company"
        });
      }
      throw err;
    }
  }

  async function updateMember(userId: string, memberId: string, permissions: string[]) {
    const { company } = await requireMemberCompany(userId, "team:manage");
    const member = await repo.findMemberById(company.id, memberId);
    if (!member) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Team member not found" });
    }
    if (member.role === "owner") {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: "Owner permissions cannot be modified"
      });
    }
    return repo.updateMemberPermissions(company.id, memberId, permissions);
  }

  async function removeMember(userId: string, memberId: string) {
    const { company } = await requireMemberCompany(userId, "team:manage");
    const member = await repo.findMemberById(company.id, memberId);
    if (!member) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Team member not found" });
    }
    if (member.role === "owner") {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: "Cannot remove the company owner"
      });
    }
    await repo.removeMember(company.id, memberId);
    return { removed: true };
  }

  async function getPublicProfile(slug: string) {
    const company = await repo.findPublicCompanyBySlug(slug);
    if (!company) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Seller not found" });
    }
    return {
      id: company.id,
      brandName: company.brandName,
      slug: company.slug,
      businessType: company.businessType,
      status: company.status
    };
  }

  async function listForAdmin(input: { status?: string | undefined; cursor?: string | undefined; limit?: number | undefined }) {
    const limit = clampPageSize(input.limit);
    const decoded = input.cursor ? decodeCursor(input.cursor) : null;
    if (input.cursor && (!decoded || typeof decoded.sortValue !== "string")) {
      throw createAppError({ code: "BAD_REQUEST", statusCode: 400, message: "Invalid cursor" });
    }
    const items = await repo.listCompaniesForAdmin({
      status: input.status,
      limit,
      cursor: decoded ? { sortValue: String(decoded.sortValue), id: decoded.id } : undefined
    });
    const page = buildPageMeta(items, limit, (c) => c.createdAt.toISOString());
    return {
      rows: page.rows.map((c) => toCompanyView(c, env.BANK_ENCRYPTION_KEY_BASE64)),
      meta: { nextCursor: page.nextCursor, hasMore: page.hasMore }
    };
  }

  async function getForAdmin(companyId: string) {
    const company = await repo.findCompanyById(companyId);
    if (!company) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Company not found" });
    }
    const docs = await repo.listDocuments(company.id);
    const signedDocs = await Promise.all(
      docs.map(async (d) => ({
        ...toDocumentView(d),
        ...(await storage.createSignedReadUrl(d.storageKey, 300))
      }))
    );
    return {
      company: toCompanyView(company, env.BANK_ENCRYPTION_KEY_BASE64),
      documents: signedDocs
    };
  }

  async function decideForAdmin(
    adminId: string,
    companyId: string,
    input: AdminCompanyDecisionInput,
    meta: { ipAddress?: string | undefined; requestId?: string | undefined }
  ): Promise<CompanyView> {
    const company = await repo.findCompanyById(companyId);
    if (!company) {
      throw createAppError({ code: "NOT_FOUND", statusCode: 404, message: "Company not found" });
    }

    const nextStatus =
      input.decision === "approve"
        ? "approved"
        : input.decision === "reject"
          ? "rejected"
          : "suspended";

    const updated = await repo.setCompanyStatus({
      companyId,
      status: nextStatus,
      rejectReason: input.decision === "approve" ? null : (input.reason ?? null)
    });

    await repo.recordApprovalAndAudit({
      entityId: companyId,
      actorId: adminId,
      actorRole: "admin",
      action: input.decision,
      reason: input.reason,
      metadata: { previousStatus: company.status, nextStatus },
      ipAddress: meta.ipAddress,
      requestId: meta.requestId
    });

    return toCompanyView(updated!, env.BANK_ENCRYPTION_KEY_BASE64);
  }

  return {
    createCompany,
    getMyCompany,
    updateDetails,
    updateRegistration,
    updateBank,
    attachDocument,
    getDocumentSignedUrl,
    submitForReview,
    listTeam,
    inviteMember,
    updateMember,
    removeMember,
    getPublicProfile,
    listForAdmin,
    getForAdmin,
    decideForAdmin
  };
}

export type CompanyService = ReturnType<typeof createCompanyService>;
