import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as OTPAuth from "otpauth";
import { eq } from "drizzle-orm";
import { schema } from "@genzify/db";
import { loadEnv } from "../../config/env.js";
import type { EmailMessage } from "../../lib/email.js";
import { buildApp } from "../../app.js";
import { createAuthRepository } from "./repository.js";
import { createAuthService } from "./service.js";
import { createTestDb, type TestDbHandle } from "../../test/test-db.js";
import { createAuthHooks } from "../../plugins/auth-guard.js";

function extractCookieValue(setCookies: string[] | string | undefined, name: string): string | null {
  if (!setCookies) return null;
  const list = Array.isArray(setCookies) ? setCookies : [setCookies];
  for (const raw of list) {
    const first = raw.split(";")[0];
    if (!first) continue;
    const eqIdx = first.indexOf("=");
    if (eqIdx === -1) continue;
    if (first.slice(0, eqIdx).trim() === name) {
      return first.slice(eqIdx + 1);
    }
  }
  return null;
}

function extractRawCookieLine(setCookies: string[] | string | undefined, name: string): string | null {
  if (!setCookies) return null;
  const list = Array.isArray(setCookies) ? setCookies : [setCookies];
  return list.find((raw) => raw.startsWith(`${name}=`)) ?? null;
}

function extractTokenFromEmail(text: string): string {
  const match = text.match(/token=([A-Za-z0-9_-]+)/);
  if (!match || !match[1]) {
    throw new Error(`Token not found in email body: ${text}`);
  }
  return match[1];
}

describe("auth endpoints (integration)", () => {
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
    const repo = createAuthRepository(testDb.db);
    const service = createAuthService({
      repo,
      env,
      emailSender: {
        send: async (msg) => {
          sentEmails.push(msg);
        }
      },
      verifyGoogleIdToken: async (idToken) => {
        if (idToken === "valid-google-buyer-token") {
          return {
            providerUserId: "google-sub-123",
            email: "guser@example.com",
            name: "Google Buyer",
            emailVerified: true
          };
        }
        return null;
      }
    });

    const app = await buildApp({
      env,
      authService: service,
      healthDeps: { checkDb: async () => true, checkRedis: async () => true }
    });

    const { requireRole } = createAuthHooks(env.JWT_ACCESS_SECRET);
    app.get("/api/v1/test-admin-only", { preHandler: [requireRole("admin")] }, async () => ({
      data: { ok: true }
    }));
    app.get("/api/v1/test-seller-only", { preHandler: [requireRole("seller")] }, async () => ({
      data: { ok: true }
    }));

    return { app, repo, service };
  }

  beforeAll(async () => {
    testDb = await createTestDb();
  }, 30_000);

  afterAll(async () => {
    await testDb?.close();
  });

  it("registers, rejects bad input & duplicates, and verifies email once", async () => {
    const { app } = await buildTestApp();

    const bad = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email: "not-an-email", password: "short", name: "A" }
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe("VALIDATION_ERROR");

    const ok = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: {
        email: "Buyer1@Example.com",
        password: "Str0ng!Password",
        name: "Buyer One",
        phone: "9876543210",
        role: "buyer"
      }
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data.user.email).toBe("buyer1@example.com");
    expect(ok.json().data.user.emailVerified).toBe(false);
    expect(ok.json().data.user.passwordHash).toBeUndefined();

    const dup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: {
        email: "buyer1@example.com",
        password: "Str0ng!Password",
        name: "Buyer Dup"
      }
    });
    expect(dup.statusCode).toBe(409);

    const verifyEmailMsg = sentEmails.find((m) => m.to === "buyer1@example.com");
    expect(verifyEmailMsg).toBeDefined();
    const token = extractTokenFromEmail(verifyEmailMsg!.text);

    const verified = await app.inject({
      method: "POST",
      url: "/api/v1/auth/verify-email",
      payload: { token }
    });
    expect(verified.statusCode).toBe(200);
    expect(verified.json().data.verified).toBe(true);

    // Reusing the same verification token must fail
    const reused = await app.inject({
      method: "POST",
      url: "/api/v1/auth/verify-email",
      payload: { token }
    });
    expect(reused.statusCode).toBe(400);

    await app.close();
  });

  it("logs in with HttpOnly cookies, enforces CSRF on cookie mutations, and blocks wrong roles", async () => {
    const { app } = await buildTestApp();

    const unauth = await app.inject({ method: "GET", url: "/api/v1/auth/me" });
    expect(unauth.statusCode).toBe(401);

    const badPass = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "buyer1@example.com", password: "wrong-password" }
    });
    expect(badPass.statusCode).toBe(401);

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "buyer1@example.com", password: "Str0ng!Password" }
    });
    expect(login.statusCode).toBe(200);

    const accessLine = extractRawCookieLine(login.headers["set-cookie"], "gz_access");
    const refreshLine = extractRawCookieLine(login.headers["set-cookie"], "gz_refresh");
    expect(accessLine).toContain("HttpOnly");
    expect(accessLine).toContain("SameSite=Lax");
    expect(refreshLine).toContain("HttpOnly");

    const access = extractCookieValue(login.headers["set-cookie"], "gz_access")!;
    const csrf = extractCookieValue(login.headers["set-cookie"], "gz_csrf")!;

    // Cookie GET works without CSRF header
    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { cookie: `gz_access=${access}` }
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.user.email).toBe("buyer1@example.com");

    // Wrong role rejected (buyer calling seller & admin routes)
    const sellerRoute = await app.inject({
      method: "GET",
      url: "/api/v1/test-seller-only",
      headers: { authorization: `Bearer ${access}` }
    });
    expect(sellerRoute.statusCode).toBe(403);

    const adminRoute = await app.inject({
      method: "GET",
      url: "/api/v1/test-admin-only",
      headers: { authorization: `Bearer ${access}` }
    });
    expect(adminRoute.statusCode).toBe(403);

    // Cookie mutation without X-CSRF-Token must fail with 403
    const noCsrf = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie: `gz_access=${access}; gz_csrf=${csrf}` }
    });
    expect(noCsrf.statusCode).toBe(403);

    // Matching X-CSRF-Token succeeds
    const withCsrf = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: {
        cookie: `gz_access=${access}; gz_csrf=${csrf}`,
        "x-csrf-token": csrf
      }
    });
    expect(withCsrf.statusCode).toBe(200);

    await app.close();
  });

  it("rotates refresh tokens and revokes entire family on reuse", async () => {
    const { app } = await buildTestApp();

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "buyer1@example.com", password: "Str0ng!Password" }
    });
    const refresh1 = extractCookieValue(login.headers["set-cookie"], "gz_refresh")!;

    // Cross-origin refresh request blocked
    const crossOrigin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      headers: {
        cookie: `gz_refresh=${refresh1}`,
        origin: "https://evil.example"
      }
    });
    expect(crossOrigin.statusCode).toBe(403);

    // First rotation succeeds
    const rot1 = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      headers: { cookie: `gz_refresh=${refresh1}` }
    });
    expect(rot1.statusCode).toBe(200);
    const refresh2 = extractCookieValue(rot1.headers["set-cookie"], "gz_refresh")!;
    expect(refresh2).not.toBe(refresh1);

    // Reusing old refresh1 triggers reuse detection and revokes refresh2's family too
    const reused = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      headers: { cookie: `gz_refresh=${refresh1}` }
    });
    expect(reused.statusCode).toBe(401);

    const afterCompromise = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      headers: { cookie: `gz_refresh=${refresh2}` }
    });
    expect(afterCompromise.statusCode).toBe(401);

    await app.close();
  });

  it("handles forgot/reset password without leaking account existence and revokes sessions", async () => {
    const { app } = await buildTestApp();

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "buyer1@example.com", password: "Str0ng!Password" }
    });
    const oldRefresh = extractCookieValue(login.headers["set-cookie"], "gz_refresh")!;

    const unknownForgot = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password/forgot",
      payload: { email: "nobody@example.com" }
    });
    expect(unknownForgot.statusCode).toBe(200);

    const sentBefore = sentEmails.length;
    const realForgot = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password/forgot",
      payload: { email: "buyer1@example.com" }
    });
    expect(realForgot.statusCode).toBe(200);
    expect(sentEmails.length).toBe(sentBefore + 1);

    const resetToken = extractTokenFromEmail(sentEmails[sentEmails.length - 1]!.text);
    const resetRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/password/reset",
      payload: { token: resetToken, newPassword: "New!Str0ngPassword" }
    });
    expect(resetRes.statusCode).toBe(200);

    // Old session revoked
    const staleRefresh = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      headers: { cookie: `gz_refresh=${oldRefresh}` }
    });
    expect(staleRefresh.statusCode).toBe(401);

    // Old password rejected, new password accepted
    const oldPass = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "buyer1@example.com", password: "Str0ng!Password" }
    });
    expect(oldPass.statusCode).toBe(401);

    const newPass = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "buyer1@example.com", password: "New!Str0ngPassword" }
    });
    expect(newPass.statusCode).toBe(200);

    await app.close();
  });

  it("enforces mandatory TOTP 2FA for admins", async () => {
    const { app, repo } = await buildTestApp();

    await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email: "admin1@genzify.local", password: "Admin!Password1", name: "Admin One" }
    });
    await testDb.db
      .update(schema.users)
      .set({ role: "admin" })
      .where(eq(schema.users.email, "admin1@genzify.local"));

    const challenge = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "admin1@genzify.local", password: "Admin!Password1" }
    });
    expect(challenge.statusCode).toBe(200);
    expect(challenge.json().data.requires2fa).toBe(true);
    expect(challenge.json().data.totpSetupRequired).toBe(true);
    const pendingToken = challenge.json().data.pendingToken as string;

    // Pending token cannot access normal routes or admin routes
    const blocked = await app.inject({
      method: "GET",
      url: "/api/v1/test-admin-only",
      headers: { authorization: `Bearer ${pendingToken}` }
    });
    expect(blocked.statusCode).toBe(401);

    const setup = await app.inject({
      method: "POST",
      url: "/api/v1/auth/admin/totp/setup",
      payload: { pendingToken }
    });
    expect(setup.statusCode).toBe(200);
    const secret = setup.json().data.secret as string;

    const wrongCode = await app.inject({
      method: "POST",
      url: "/api/v1/auth/admin/totp/verify",
      payload: { pendingToken, code: "000000" }
    });
    expect(wrongCode.statusCode).toBe(401);

    const totp = new OTPAuth.TOTP({
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secret)
    });
    const verified = await app.inject({
      method: "POST",
      url: "/api/v1/auth/admin/totp/verify",
      payload: { pendingToken, code: totp.generate() }
    });
    expect(verified.statusCode).toBe(200);
    const adminToken = verified.json().data.accessToken as string;

    const adminOk = await app.inject({
      method: "GET",
      url: "/api/v1/test-admin-only",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(adminOk.statusCode).toBe(200);

    // Ensure an already 2FA-enabled admin CANNOT have TOTP overwritten via password-only pendingToken
    const challenge2 = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "admin1@genzify.local", password: "Admin!Password1" }
    });
    const pending2 = challenge2.json().data.pendingToken as string;
    const overwriteAttempt = await app.inject({
      method: "POST",
      url: "/api/v1/auth/admin/totp/setup",
      payload: { pendingToken: pending2 }
    });
    expect(overwriteAttempt.statusCode).toBe(403);

    // Ensure repo still finds admin with totpEnabled=true
    const adminRow = await repo.findUserByEmail("admin1@genzify.local");
    expect(adminRow?.totpEnabled).toBe(true);

    await app.close();
  });

  it("supports Google OAuth sign-in and rejects invalid tokens", async () => {
    const { app } = await buildTestApp();

    const bad = await app.inject({
      method: "POST",
      url: "/api/v1/auth/google/callback",
      payload: { idToken: "invalid-google-token-value" }
    });
    expect(bad.statusCode).toBe(401);

    const ok = await app.inject({
      method: "POST",
      url: "/api/v1/auth/google/callback",
      payload: { idToken: "valid-google-buyer-token" }
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.user.email).toBe("guser@example.com");
    expect(ok.json().data.user.emailVerified).toBe(true);

    // Pre-account takeover defense: unverified password account gets cleared when Google verifies
    await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { email: "takeover@example.com", password: "Attacker!Password1", name: "Fake" }
    });
    const repo2 = createAuthRepository(testDb.db);
    const svc2 = createAuthService({
      repo: repo2,
      env,
      emailSender: { send: async () => {} },
      verifyGoogleIdToken: async () => ({
        providerUserId: "google-sub-victim",
        email: "takeover@example.com",
        name: "Real Victim",
        emailVerified: true
      })
    });
    await svc2.loginWithGoogle("victim-token", {});
    const victimRow = await repo2.findUserByEmail("takeover@example.com");
    expect(victimRow?.emailVerified).toBe(true);
    expect(victimRow?.passwordHash).toBeNull();

    await app.close();
  });

  it("supports logout-all and DPDP account anonymization/deletion", async () => {
    const { app } = await buildTestApp();

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "buyer1@example.com", password: "New!Str0ngPassword" }
    });
    const token = login.json().data.accessToken as string;
    const refresh = extractCookieValue(login.headers["set-cookie"], "gz_refresh")!;

    const logoutAll = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout-all",
      headers: { authorization: `Bearer ${token}` }
    });
    expect(logoutAll.statusCode).toBe(200);

    const stale = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      headers: { cookie: `gz_refresh=${refresh}` }
    });
    expect(stale.statusCode).toBe(401);

    const loginAgain = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "buyer1@example.com", password: "New!Str0ngPassword" }
    });
    const token2 = loginAgain.json().data.accessToken as string;

    const del = await app.inject({
      method: "DELETE",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${token2}` }
    });
    expect(del.statusCode).toBe(200);

    const cannotLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "buyer1@example.com", password: "New!Str0ngPassword" }
    });
    expect(cannotLogin.statusCode).toBe(401);

    await app.close();
  });
});
