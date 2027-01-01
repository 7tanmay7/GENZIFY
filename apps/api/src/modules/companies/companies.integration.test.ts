import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as OTPAuth from "otpauth";
import { schema } from "@genzify/db";
import { loadEnv } from "../../config/env.js";
import type { EmailMessage } from "../../lib/email.js";
import { createLocalPrivateStorageSigner } from "../../lib/storage.js";
import { buildApp } from "../../app.js";
import { createAuthRepository } from "../auth/repository.js";
import { createAuthService } from "../auth/service.js";
import { createCompanyRepository } from "./repository.js";
import { createCompanyService } from "./service.js";
import { createTestDb, type TestDbHandle } from "../../test/test-db.js";

function extractTokenFromEmail(text: string): string {
  const match = text.match(/token=([A-Za-z0-9_-]+)/);
  if (!match || !match[1]) {
    throw new Error(`Token not found in email body: ${text}`);
  }
  return match[1];
}

describe("companies & admin verification endpoints (integration)", () => {
  let testDb: TestDbHandle;
  const sentEmails: EmailMessage[] = [];
  const env = loadEnv({
    NODE_ENV: "test",
    PORT: "4000",
    LOG_LEVEL: "silent",
    WEB_URL: "http://localhost:3000",
    API_URL: "http://localhost:4000"
  });

  async function buildTestApp() {
    const authRepo = createAuthRepository(testDb.db);
    const authService = createAuthService({
      repo: authRepo,
      env,
      emailSender: {
        send: async (msg) => {
          sentEmails.push(msg);
        }
      }
    });
    const companyRepo = createCompanyRepository(testDb.db);
    const storage = createLocalPrivateStorageSigner(env.API_URL, env.CSRF_SECRET);
    const companyService = createCompanyService({
      repo: companyRepo,
      authRepo,
      storage,
      env
    });

    const app = await buildApp({
      env,
      authService,
      companyService,
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });

    return { app, authRepo, companyRepo };
  }

  async function registerAndLogin(
    app: Awaited<ReturnType<typeof buildTestApp>>["app"],
    email: string,
    name: string,
    verify = true
  ): Promise<string> {
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email, password: "Str0ng!Password", name, role: "seller" }
    });

    if (verify) {
      const msg = [...sentEmails].reverse().find((m) => m.to === email.toLowerCase());
      if (msg) {
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/verify-email",
          payload: { token: extractTokenFromEmail(msg.text) }
        });
      }
    }

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "Str0ng!Password" }
    });
    return login.json().data.accessToken as string;
  }

  async function createVerifiedAdminToken(
    app: Awaited<ReturnType<typeof buildTestApp>>["app"],
    email: string
  ): Promise<string> {
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email, password: "Admin!Password1", name: "Ops Admin" }
    });
    await testDb.db
      .update(schema.users)
      .set({ role: "admin" })
      .where(eq(schema.users.email, email));

    const ch = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "Admin!Password1" }
    });
    const pendingToken = ch.json().data.pendingToken as string;
    const setup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/admin/totp/setup",
      payload: { pendingToken }
    });
    const secret = setup.json().data.secret as string;
    const code = new OTPAuth.TOTP({
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secret)
    }).generate();

    const verified = await app.inject({
      method: "POST",
      url: "/api/v1/auth/admin/totp/verify",
      payload: { pendingToken, code }
    });
    return verified.json().data.accessToken as string;
  }

  beforeAll(async () => {
    testDb = await createTestDb();
  }, 30_000);

  afterAll(async () => {
    await testDb?.close();
  });

  it("blocks unauthenticated and unverified users from creating companies", async () => {
    const { app } = await buildTestApp();

    const unauth = await app.inject({
      method: "POST",
      url: "/api/v1/companies",
      payload: {}
    });
    expect(unauth.statusCode).toBe(401);

    const unverifiedToken = await registerAndLogin(app, "unverified@seller.in", "Unverified", false);
    const blocked = await app.inject({
      method: "POST",
      url: "/api/v1/companies",
      headers: { authorization: `Bearer ${unverifiedToken}` },
      payload: {
        legalName: "Unverified Traders",
        brandName: "Unverified",
        businessType: "proprietorship",
        address: { line1: "12 MG Road", city: "Pune", state: "MH", pincode: "411001" }
      }
    });
    expect(blocked.statusCode).toBe(403);

    await app.close();
  });

  it("completes resumable onboarding, encrypts bank details, rejects duplicates, and isolates cross-seller docs", async () => {
    const { app } = await buildTestApp();
    const sellerAToken = await registerAndLogin(app, "owner-a@seller.in", "Owner A");
    const sellerBToken = await registerAndLogin(app, "owner-b@seller.in", "Owner B");

    // Step 2: create company
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/companies",
      headers: { authorization: `Bearer ${sellerAToken}` },
      payload: {
        legalName: "Alpha Retail Pvt Ltd",
        brandName: "Alpha Fresh",
        businessType: "private_limited",
        address: { line1: "14 Linking Road", city: "Mumbai", state: "Maharashtra", pincode: "400050" }
      }
    });
    expect(created.statusCode).toBe(201);
    const companyAId = created.json().data.company.id as string;
    const companyASlug = created.json().data.company.slug as string;
    expect(created.json().data.company.status).toBe("draft");

    // Public profile hidden until approved
    const hiddenPub = await app.inject({
      method: "GET",
      url: `/api/v1/companies/${companyASlug}`
    });
    expect(hiddenPub.statusCode).toBe(404);

    // Step 3: bad GSTIN rejected, valid accepted
    const badReg = await app.inject({
      method: "PATCH",
      url: "/api/v1/companies/me/registration",
      headers: { authorization: `Bearer ${sellerAToken}` },
      payload: { regIdType: "gstin", regIdValue: "BAD", pan: "AAPFU0939F" }
    });
    expect(badReg.statusCode).toBe(400);

    const goodReg = await app.inject({
      method: "PATCH",
      url: "/api/v1/companies/me/registration",
      headers: { authorization: `Bearer ${sellerAToken}` },
      payload: { regIdType: "gstin", regIdValue: "27aapfu0939f1zv", pan: "aapfu0939f" }
    });
    expect(goodReg.statusCode).toBe(200);
    expect(goodReg.json().data.company.regIdValue).toBe("27AAPFU0939F1ZV");
    expect(goodReg.json().data.company.onboardingStep).toBe(3);

    // Duplicate GSTIN/PAN by Seller B must return 409
    await app.inject({
      method: "POST",
      url: "/api/v1/companies",
      headers: { authorization: `Bearer ${sellerBToken}` },
      payload: {
        legalName: "Beta Retail LLP",
        brandName: "Beta Mart",
        businessType: "llp",
        address: { line1: "22 Indiranagar", city: "Bengaluru", state: "KA", pincode: "560038" }
      }
    });
    const dupReg = await app.inject({
      method: "PATCH",
      url: "/api/v1/companies/me/registration",
      headers: { authorization: `Bearer ${sellerBToken}` },
      payload: { regIdType: "gstin", regIdValue: "27AAPFU0939F1ZV", pan: "AAPFU0939F" }
    });
    expect(dupReg.statusCode).toBe(409);

    // Step 4: Bank details encrypted at rest & masked in response
    const bankRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/companies/me/bank",
      headers: { authorization: `Bearer ${sellerAToken}` },
      payload: {
        accountNumber: "123456789012",
        ifsc: "hdfc0001234",
        accountHolderName: "Alpha Retail Pvt Ltd"
      }
    });
    expect(bankRes.statusCode).toBe(200);
    expect(bankRes.json().data.company.bankAccountMasked).toBe("********9012");
    expect(bankRes.json().data.company.bankIfsc).toBe("HDFC0001234");
    expect(bankRes.json().data.company.bankAccountEnc).toBeUndefined();

    const [rawRow] = await testDb.db
      .select({ bankAccountEnc: schema.companies.bankAccountEnc })
      .from(schema.companies)
      .where(eq(schema.companies.id, companyAId));
    expect(rawRow?.bankAccountEnc).toBeTruthy();
    expect(rawRow?.bankAccountEnc).not.toContain("123456789012");

    // Submit before PAN doc must fail
    const noDocSubmit = await app.inject({
      method: "POST",
      url: "/api/v1/companies/me/submit",
      headers: { authorization: `Bearer ${sellerAToken}` }
    });
    expect(noDocSubmit.statusCode).toBe(400);

    // Attach PAN doc and verify short-lived signed URL
    const docRes = await app.inject({
      method: "POST",
      url: "/api/v1/companies/me/documents",
      headers: { authorization: `Bearer ${sellerAToken}` },
      payload: {
        docType: "pan",
        storageKey: `kyc/${companyAId}/pan.pdf`,
        mimeType: "application/pdf",
        sizeBytes: 24576
      }
    });
    expect(docRes.statusCode).toBe(201);
    const docId = docRes.json().data.document.id as string;

    const ownerUrl = await app.inject({
      method: "GET",
      url: `/api/v1/companies/me/documents/${docId}/url`,
      headers: { authorization: `Bearer ${sellerAToken}` }
    });
    expect(ownerUrl.statusCode).toBe(200);
    expect(ownerUrl.json().data.url).toContain("sig=");

    // Cross-seller isolation: Seller B MUST be denied Seller A's document URL
    const crossSellerUrl = await app.inject({
      method: "GET",
      url: `/api/v1/companies/me/documents/${docId}/url`,
      headers: { authorization: `Bearer ${sellerBToken}` }
    });
    expect(crossSellerUrl.statusCode).toBe(403);

    // Submit succeeds and moves status to pending
    const submitted = await app.inject({
      method: "POST",
      url: "/api/v1/companies/me/submit",
      headers: { authorization: `Bearer ${sellerAToken}` }
    });
    expect(submitted.statusCode).toBe(200);
    expect(submitted.json().data.company.status).toBe("pending");

    // Cannot edit while pending
    const lockedEdit = await app.inject({
      method: "PATCH",
      url: "/api/v1/companies/me/bank",
      headers: { authorization: `Bearer ${sellerAToken}` },
      payload: {
        accountNumber: "999988887777",
        ifsc: "ICIC0000123",
        accountHolderName: "Changed Name"
      }
    });
    expect(lockedEdit.statusCode).toBe(409);

    await app.close();
  });

  it("enforces scoped staff permissions and admin 2FA verification queue with audit logs", async () => {
    const { app } = await buildTestApp();
    const ownerToken = await registerAndLogin(app, "team-owner@seller.in", "Team Owner");
    const staffToken = await registerAndLogin(app, "staff-one@seller.in", "Staff One");
    const buyerToken = await registerAndLogin(app, "plain-buyer@buyer.in", "Plain Buyer");
    const adminToken = await createVerifiedAdminToken(app, "kyc-admin@genzify.local");

    const co = await app.inject({
      method: "POST",
      url: "/api/v1/companies",
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        legalName: "Gamma Foods Pvt Ltd",
        brandName: "Gamma Foods",
        businessType: "private_limited",
        address: { line1: "8 Park Street", city: "Kolkata", state: "WB", pincode: "700016" }
      }
    });
    const companyId = co.json().data.company.id as string;
    const slug = co.json().data.company.slug as string;

    // Invite staff with read-only company permission
    const invited = await app.inject({
      method: "POST",
      url: "/api/v1/companies/me/team/invite",
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { email: "staff-one@seller.in", permissions: ["company:read", "products:read"] }
    });
    expect(invited.statusCode).toBe(201);
    const staffMemberId = invited.json().data.member.id as string;

    // Staff can read company but cannot modify bank or manage team
    const staffRead = await app.inject({
      method: "GET",
      url: "/api/v1/companies/me",
      headers: { authorization: `Bearer ${staffToken}` }
    });
    expect(staffRead.statusCode).toBe(200);

    const staffBankDeny = await app.inject({
      method: "PATCH",
      url: "/api/v1/companies/me/bank",
      headers: { authorization: `Bearer ${staffToken}` },
      payload: { accountNumber: "112233445566", ifsc: "SBIN0001234", accountHolderName: "Nope" }
    });
    expect(staffBankDeny.statusCode).toBe(403);

    // Owner updates and removes staff
    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/companies/me/team/${staffMemberId}`,
      headers: { authorization: `Bearer ${ownerToken}` }
    });
    expect(removed.statusCode).toBe(200);

    // Non-admin blocked from admin queue
    const buyerQueue = await app.inject({
      method: "GET",
      url: "/api/v1/admin/companies",
      headers: { authorization: `Bearer ${buyerToken}` }
    });
    expect(buyerQueue.statusCode).toBe(403);

    // Reject without reason fails validation
    const badReject = await app.inject({
      method: "POST",
      url: `/api/v1/admin/companies/${companyId}/decision`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { decision: "reject" }
    });
    expect(badReject.statusCode).toBe(400);

    // Approve publishes public profile without exposing sensitive fields
    const approved = await app.inject({
      method: "POST",
      url: `/api/v1/admin/companies/${companyId}/decision`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { decision: "approve" }
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().data.company.status).toBe("approved");

    const pubProfile = await app.inject({
      method: "GET",
      url: `/api/v1/companies/${slug}`
    });
    expect(pubProfile.statusCode).toBe(200);
    expect(pubProfile.json().data.company.brandName).toBe("Gamma Foods");
    expect(pubProfile.json().data.company.pan).toBeUndefined();
    expect(pubProfile.json().data.company.bankAccountMasked).toBeUndefined();

    // Suspend hides public profile again
    const suspended = await app.inject({
      method: "POST",
      url: `/api/v1/admin/companies/${companyId}/decision`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { decision: "suspend", reason: "Compliance audit requested" }
    });
    expect(suspended.statusCode).toBe(200);

    const hiddenAfterSuspend = await app.inject({
      method: "GET",
      url: `/api/v1/companies/${slug}`
    });
    expect(hiddenAfterSuspend.statusCode).toBe(404);

    // Verify audit logs persisted
    const audits = await testDb.db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.entityId, companyId));
    expect(audits.length).toBeGreaterThanOrEqual(2);

    await app.close();
  });
});
