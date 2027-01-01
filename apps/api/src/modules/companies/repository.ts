import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { schema } from "@genzify/db";
import type { AppDb } from "../auth/repository.js";

export type CompanyRow = typeof schema.companies.$inferSelect;
export type CompanyMemberRow = typeof schema.companyMembers.$inferSelect;
export type CompanyDocumentRow = typeof schema.companyDocuments.$inferSelect;

export interface MemberWithUser {
  id: string;
  companyId: string;
  userId: string;
  role: "owner" | "staff";
  permissions: string[];
  status: string;
  email: string;
  name: string;
}

export function createCompanyRepository(db: AppDb) {
  async function findMembershipByUserId(userId: string): Promise<CompanyMemberRow | null> {
    const [row] = await db
      .select()
      .from(schema.companyMembers)
      .where(
        and(eq(schema.companyMembers.userId, userId), eq(schema.companyMembers.status, "active"))
      )
      .limit(1);
    return row ?? null;
  }

  async function findCompanyById(id: string): Promise<CompanyRow | null> {
    const [row] = await db
      .select()
      .from(schema.companies)
      .where(and(eq(schema.companies.id, id), isNull(schema.companies.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async function findPublicCompanyBySlug(slug: string): Promise<CompanyRow | null> {
    const [row] = await db
      .select()
      .from(schema.companies)
      .where(
        and(
          eq(schema.companies.slug, slug),
          eq(schema.companies.status, "approved"),
          isNull(schema.companies.deletedAt)
        )
      )
      .limit(1);
    return row ?? null;
  }

  async function createCompanyWithOwner(input: {
    legalName: string;
    brandName: string;
    slug: string;
    businessType: string;
    addressJson: Record<string, unknown>;
    ownerUserId: string;
  }): Promise<CompanyRow> {
    return db.transaction(async (tx) => {
      const [company] = await tx
        .insert(schema.companies)
        .values({
          legalName: input.legalName,
          brandName: input.brandName,
          slug: input.slug,
          businessType: input.businessType,
          addressJson: input.addressJson,
          status: "draft",
          onboardingStep: 2
        })
        .returning();
      if (!company) {
        throw new Error("Failed to create company");
      }

      await tx.insert(schema.companyMembers).values({
        companyId: company.id,
        userId: input.ownerUserId,
        role: "owner",
        permissions: [],
        status: "active"
      });

      await tx
        .update(schema.users)
        .set({ role: "seller", updatedAt: new Date() })
        .where(and(eq(schema.users.id, input.ownerUserId), eq(schema.users.role, "buyer")));

      return company;
    });
  }

  async function updateDetails(
    companyId: string,
    input: {
      legalName: string;
      brandName: string;
      businessType: string;
      addressJson: Record<string, unknown>;
    }
  ): Promise<CompanyRow | null> {
    const [row] = await db
      .update(schema.companies)
      .set({
        legalName: input.legalName,
        brandName: input.brandName,
        businessType: input.businessType,
        addressJson: input.addressJson,
        updatedAt: new Date()
      })
      .where(eq(schema.companies.id, companyId))
      .returning();
    return row ?? null;
  }

  async function updateRegistration(
    companyId: string,
    input: { regIdType: string; regIdValue: string; pan: string; onboardingStep: number }
  ): Promise<CompanyRow | null> {
    const [row] = await db
      .update(schema.companies)
      .set({
        regIdType: input.regIdType,
        regIdValue: input.regIdValue,
        pan: input.pan,
        onboardingStep: input.onboardingStep,
        updatedAt: new Date()
      })
      .where(eq(schema.companies.id, companyId))
      .returning();
    return row ?? null;
  }

  async function updateBank(
    companyId: string,
    input: {
      bankAccountEnc: string;
      bankIfsc: string;
      bankHolderEnc: string;
      encKeyVersion: string;
      onboardingStep: number;
    }
  ): Promise<CompanyRow | null> {
    const [row] = await db
      .update(schema.companies)
      .set({
        bankAccountEnc: input.bankAccountEnc,
        bankIfsc: input.bankIfsc,
        bankHolderEnc: input.bankHolderEnc,
        encKeyVersion: input.encKeyVersion,
        onboardingStep: input.onboardingStep,
        updatedAt: new Date()
      })
      .where(eq(schema.companies.id, companyId))
      .returning();
    return row ?? null;
  }

  async function listDocuments(companyId: string): Promise<CompanyDocumentRow[]> {
    return db
      .select()
      .from(schema.companyDocuments)
      .where(eq(schema.companyDocuments.companyId, companyId));
  }

  async function findDocumentById(docId: string): Promise<CompanyDocumentRow | null> {
    const [row] = await db
      .select()
      .from(schema.companyDocuments)
      .where(eq(schema.companyDocuments.id, docId))
      .limit(1);
    return row ?? null;
  }

  async function insertDocument(input: {
    companyId: string;
    docType: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    uploadedBy: string;
  }): Promise<CompanyDocumentRow> {
    const [row] = await db
      .insert(schema.companyDocuments)
      .values({
        companyId: input.companyId,
        docType: input.docType,
        storageKey: input.storageKey,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        uploadedBy: input.uploadedBy
      })
      .returning();
    if (!row) {
      throw new Error("Failed to save document metadata");
    }
    return row;
  }

  async function setCompanyStatus(input: {
    companyId: string;
    status: string;
    rejectReason: string | null;
    onboardingStep?: number;
  }): Promise<CompanyRow | null> {
    const [row] = await db
      .update(schema.companies)
      .set({
        status: input.status,
        rejectReason: input.rejectReason,
        ...(input.onboardingStep !== undefined ? { onboardingStep: input.onboardingStep } : {}),
        updatedAt: new Date()
      })
      .where(eq(schema.companies.id, input.companyId))
      .returning();
    return row ?? null;
  }

  async function listTeamMembers(companyId: string): Promise<MemberWithUser[]> {
    const rows = await db
      .select({
        id: schema.companyMembers.id,
        companyId: schema.companyMembers.companyId,
        userId: schema.companyMembers.userId,
        role: schema.companyMembers.role,
        permissions: schema.companyMembers.permissions,
        status: schema.companyMembers.status,
        email: schema.users.email,
        name: schema.users.name
      })
      .from(schema.companyMembers)
      .innerJoin(schema.users, eq(schema.users.id, schema.companyMembers.userId))
      .where(
        and(
          eq(schema.companyMembers.companyId, companyId),
          eq(schema.companyMembers.status, "active")
        )
      );
    return rows.map((r) => ({ ...r, role: r.role as "owner" | "staff" }));
  }

  async function findMemberById(companyId: string, memberId: string): Promise<CompanyMemberRow | null> {
    const [row] = await db
      .select()
      .from(schema.companyMembers)
      .where(
        and(
          eq(schema.companyMembers.id, memberId),
          eq(schema.companyMembers.companyId, companyId),
          eq(schema.companyMembers.status, "active")
        )
      )
      .limit(1);
    return row ?? null;
  }

  async function findUserByEmail(email: string): Promise<{ id: string; role: string } | null> {
    const [row] = await db
      .select({ id: schema.users.id, role: schema.users.role })
      .from(schema.users)
      .where(and(eq(schema.users.email, email), isNull(schema.users.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async function addTeamMember(input: {
    companyId: string;
    userId: string;
    permissions: string[];
  }): Promise<CompanyMemberRow> {
    const [row] = await db
      .insert(schema.companyMembers)
      .values({
        companyId: input.companyId,
        userId: input.userId,
        role: "staff",
        permissions: input.permissions,
        status: "active"
      })
      .returning();
    if (!row) {
      throw new Error("Failed to add team member");
    }
    await db
      .update(schema.users)
      .set({ role: "seller", updatedAt: new Date() })
      .where(and(eq(schema.users.id, input.userId), eq(schema.users.role, "buyer")));
    return row;
  }

  async function updateMemberPermissions(
    companyId: string,
    memberId: string,
    permissions: string[]
  ): Promise<CompanyMemberRow | null> {
    const [row] = await db
      .update(schema.companyMembers)
      .set({ permissions })
      .where(
        and(
          eq(schema.companyMembers.id, memberId),
          eq(schema.companyMembers.companyId, companyId)
        )
      )
      .returning();
    return row ?? null;
  }

  async function removeMember(companyId: string, memberId: string): Promise<void> {
    await db
      .update(schema.companyMembers)
      .set({ status: "removed" })
      .where(
        and(
          eq(schema.companyMembers.id, memberId),
          eq(schema.companyMembers.companyId, companyId)
        )
      );
  }

  async function listCompaniesForAdmin(input: {
    status?: string | undefined;
    limit: number;
    cursor?: { sortValue: string; id: string } | undefined;
  }): Promise<CompanyRow[]> {
    const conditions = [isNull(schema.companies.deletedAt)];
    if (input.status) {
      conditions.push(eq(schema.companies.status, input.status));
    }
    if (input.cursor) {
      const cursorDate = new Date(input.cursor.sortValue);
      conditions.push(
        or(
          lt(schema.companies.createdAt, cursorDate),
          and(
            eq(schema.companies.createdAt, cursorDate),
            lt(schema.companies.id, input.cursor.id)
          )
        )!
      );
    }

    return db
      .select()
      .from(schema.companies)
      .where(and(...conditions))
      .orderBy(desc(schema.companies.createdAt), desc(schema.companies.id))
      .limit(input.limit + 1);
  }

  async function recordApprovalAndAudit(input: {
    entityId: string;
    actorId: string;
    actorRole: string;
    action: "submit" | "approve" | "reject" | "suspend";
    reason?: string | undefined;
    metadata?: Record<string, unknown> | undefined;
    ipAddress?: string | undefined;
    requestId?: string | undefined;
  }): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.insert(schema.approvalEvents).values({
        entityType: "company",
        entityId: input.entityId,
        actorId: input.actorId,
        action: input.action,
        reason: input.reason ?? null,
        metadata: input.metadata ?? null
      });
      await tx.insert(schema.auditLogs).values({
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: `company.${input.action}`,
        entityType: "company",
        entityId: input.entityId,
        afterJson: {
          action: input.action,
          reason: input.reason ?? null,
          ...(input.metadata ?? {})
        },
        ipAddress: input.ipAddress ?? null,
        requestId: input.requestId ?? null
      });
    });
  }

  return {
    findMembershipByUserId,
    findCompanyById,
    findPublicCompanyBySlug,
    createCompanyWithOwner,
    updateDetails,
    updateRegistration,
    updateBank,
    listDocuments,
    findDocumentById,
    insertDocument,
    setCompanyStatus,
    listTeamMembers,
    findMemberById,
    findUserByEmail,
    addTeamMember,
    updateMemberPermissions,
    removeMember,
    listCompaniesForAdmin,
    recordApprovalAndAudit
  };
}

export type CompanyRepository = ReturnType<typeof createCompanyRepository>;
