import { randomUUID } from "node:crypto";
import { createAppError, type UserRole } from "@genzify/shared";
import type { AppEnv } from "../../config/env.js";
import {
  createCsrfToken,
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  generateTotpSecret,
  hashPassword,
  hashToken,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
  verifyTotpCode
} from "../../lib/crypto.js";
import type { EmailSender } from "../../lib/email.js";
import type { AuthRepository, UserRecord } from "./repository.js";
import type { LoginInput, RegisterInput } from "./schemas.js";

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: UserRole;
  emailVerified: boolean;
  totpEnabled: boolean;
  createdAt: string;
}

export interface SessionBundle {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  expiresIn: number;
}

export interface RequestMeta {
  userAgent?: string | undefined;
  ipAddress?: string | undefined;
  requestId?: string | undefined;
}

export interface GoogleIdentity {
  providerUserId: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

export interface AuthServiceDeps {
  repo: AuthRepository;
  emailSender: EmailSender;
  env: Pick<
    AppEnv,
    | "JWT_ACCESS_SECRET"
    | "CSRF_SECRET"
    | "BANK_ENCRYPTION_KEY_BASE64"
    | "ACCESS_TOKEN_TTL_SECONDS"
    | "REFRESH_TOKEN_TTL_DAYS"
    | "WEB_URL"
  >;
  verifyGoogleIdToken?: (idToken: string) => Promise<GoogleIdentity | null>;
}

const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
const ADMIN_2FA_PENDING_TTL_SECONDS = 300;
// Cache the promise so concurrent unknown-email logins do not trigger duplicate Argon2 hashes.
let dummyHashPromise: Promise<string> | null = null;

function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword("dummy-timing-guard-password-never-matches");
  }
  return dummyHashPromise;
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const direct = (err as { code?: unknown }).code;
  const causeCode = (err as { cause?: { code?: unknown } }).cause?.code;
  return direct === "23505" || causeCode === "23505";
}

function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone,
    role: user.role,
    emailVerified: user.emailVerified,
    totpEnabled: user.totpEnabled,
    createdAt: user.createdAt.toISOString()
  };
}

export function createAuthService(deps: AuthServiceDeps) {
  const { repo, emailSender, env } = deps;

  async function issueSession(
    user: UserRecord,
    totpVerified: boolean,
    meta: RequestMeta,
    existingFamilyId?: string
  ): Promise<SessionBundle> {
    const refreshToken = generateOpaqueToken(32);
    const tokenFamilyId = existingFamilyId ?? randomUUID();
    const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

    const session = await repo.createSession({
      userId: user.id,
      refreshTokenHash: hashToken(refreshToken),
      tokenFamilyId,
      expiresAt,
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress
    });

    const accessToken = await signAccessToken(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        sid: session.id,
        purpose: "access",
        totpVerified
      },
      env.JWT_ACCESS_SECRET,
      env.ACCESS_TOKEN_TTL_SECONDS
    );

    const csrfToken = createCsrfToken(session.id, env.CSRF_SECRET);

    return {
      user: toPublicUser(user),
      accessToken,
      refreshToken,
      csrfToken,
      expiresIn: env.ACCESS_TOKEN_TTL_SECONDS
    };
  }

  async function registerUser(input: RegisterInput): Promise<{ user: PublicUser }> {
    const existing = await repo.findUserByEmail(input.email);
    if (existing) {
      throw createAppError({
        code: "CONFLICT",
        statusCode: 409,
        message: "An account with this email already exists"
      });
    }

    const passwordHash = await hashPassword(input.password);
    let user: UserRecord;
    try {
      user = await repo.createUser({
        email: input.email,
        passwordHash,
        name: input.name,
        phone: input.phone,
        role: input.role
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw createAppError({
          code: "CONFLICT",
          statusCode: 409,
          message: "An account with this email already exists"
        });
      }
      throw err;
    }

    const rawToken = generateOpaqueToken(32);
    await repo.createAuthToken({
      userId: user.id,
      purpose: "email_verify",
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + VERIFY_TOKEN_TTL_MS)
    });

    await emailSender.send({
      to: user.email,
      subject: "Verify your Genzify email",
      text: `Confirm your email address by visiting: ${env.WEB_URL}/verify-email?token=${rawToken}`
    });

    return { user: toPublicUser(user) };
  }

  async function verifyEmail(rawToken: string): Promise<{ verified: true }> {
    const consumed = await repo.consumeAuthToken("email_verify", hashToken(rawToken));
    if (!consumed) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Verification link is invalid or expired"
      });
    }
    await repo.markEmailVerified(consumed.userId);
    return { verified: true };
  }

  async function loginUser(
    input: LoginInput,
    meta: RequestMeta
  ): Promise<
    | { requires2fa: false; session: SessionBundle }
    | { requires2fa: true; totpSetupRequired: boolean; pendingToken: string }
  > {
    const user = await repo.findUserByEmail(input.email);
    if (!user || !user.passwordHash || user.status !== "active") {
      await verifyPassword(await getDummyHash(), input.password);
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Invalid email or password"
      });
    }

    const ok = await verifyPassword(user.passwordHash, input.password);
    if (!ok) {
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Invalid email or password"
      });
    }

    if (user.role === "admin") {
      const pendingToken = await signAccessToken(
        {
          sub: user.id,
          email: user.email,
          role: user.role,
          sid: randomUUID(),
          purpose: "admin_2fa_pending",
          totpVerified: false
        },
        env.JWT_ACCESS_SECRET,
        ADMIN_2FA_PENDING_TTL_SECONDS
      );
      return {
        requires2fa: true,
        totpSetupRequired: !user.totpEnabled,
        pendingToken
      };
    }

    const session = await issueSession(user, false, meta);
    return { requires2fa: false, session };
  }

  async function resolveAdminPending(pendingToken: string): Promise<UserRecord> {
    const claims = await verifyAccessToken(pendingToken, env.JWT_ACCESS_SECRET);
    if (!claims || claims.purpose !== "admin_2fa_pending" || claims.role !== "admin") {
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Invalid or expired 2FA challenge token"
      });
    }
    const user = await repo.findUserById(claims.sub);
    if (!user || user.role !== "admin" || user.status !== "active") {
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Admin account not found or inactive"
      });
    }
    return user;
  }

  async function setupAdminTotp(
    pendingOrUserId: { userId: string } | { pendingToken: string }
  ): Promise<{ secret: string; otpauthUrl: string }> {
    const user =
      "pendingToken" in pendingOrUserId
        ? await resolveAdminPending(pendingOrUserId.pendingToken)
        : await repo.findUserById(pendingOrUserId.userId);

    if (!user || user.role !== "admin") {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: "Admin role required"
      });
    }

    // Never allow a password-only challenge token to overwrite an already active 2FA secret.
    if ("pendingToken" in pendingOrUserId && user.totpEnabled) {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: "2FA is already enabled for this admin account"
      });
    }

    const { base32, otpauthUrl } = generateTotpSecret(user.email);
    const enc = encryptSecret(base32, env.BANK_ENCRYPTION_KEY_BASE64);
    await repo.setTotpSecret(user.id, enc);
    return { secret: base32, otpauthUrl };
  }

  async function verifyAdminTotp(
    input: { code: string; pendingToken: string },
    meta: RequestMeta
  ): Promise<SessionBundle> {
    const user = await resolveAdminPending(input.pendingToken);
    if (!user.totpSecretEnc) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "TOTP has not been set up for this admin account"
      });
    }

    const secretBase32 = decryptSecret(user.totpSecretEnc, env.BANK_ENCRYPTION_KEY_BASE64);
    if (!verifyTotpCode(secretBase32, input.code)) {
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Invalid authenticator code"
      });
    }

    if (!user.totpEnabled) {
      await repo.enableTotp(user.id);
    }
    const updatedUser: UserRecord = { ...user, totpEnabled: true };
    const session = await issueSession(updatedUser, true, meta);
    await repo.writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "admin.login_2fa",
      entityType: "user",
      entityId: user.id,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId
    });
    return session;
  }

  async function refreshSession(rawRefreshToken: string, meta: RequestMeta): Promise<SessionBundle> {
    const hash = hashToken(rawRefreshToken);
    const existing = await repo.findSessionByRefreshHash(hash);

    if (!existing) {
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Invalid refresh token"
      });
    }

    // Reuse detection: presenting a revoked refresh token compromises the entire family.
    if (existing.revokedAt !== null) {
      await repo.revokeTokenFamily(existing.tokenFamilyId);
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Refresh token reuse detected. Please log in again."
      });
    }

    if (existing.expiresAt.getTime() <= Date.now()) {
      await repo.revokeSessionById(existing.id);
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Refresh token expired"
      });
    }

    const user = await repo.findUserById(existing.userId);
    if (!user || user.status !== "active") {
      await repo.revokeTokenFamily(existing.tokenFamilyId);
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Account is no longer active"
      });
    }

    // Atomic revocation prevents concurrent refresh requests from minting two token pairs.
    const revoked = await repo.revokeSessionById(existing.id);
    if (!revoked) {
      await repo.revokeTokenFamily(existing.tokenFamilyId);
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Refresh token reuse detected. Please log in again."
      });
    }
    return issueSession(user, user.role === "admin" && user.totpEnabled, meta, existing.tokenFamilyId);
  }

  async function logoutSession(sessionId: string, userId: string): Promise<void> {
    await repo.revokeSessionById(sessionId, userId);
  }

  async function logoutAllSessions(userId: string): Promise<void> {
    await repo.revokeAllUserSessions(userId);
  }

  async function requestPasswordReset(email: string): Promise<{ sent: true }> {
    const user = await repo.findUserByEmail(email);
    if (user && user.status === "active") {
      const rawToken = generateOpaqueToken(32);
      await repo.createAuthToken({
        userId: user.id,
        purpose: "pw_reset",
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS)
      });
      await emailSender.send({
        to: user.email,
        subject: "Reset your Genzify password",
        text: `Reset your password by visiting: ${env.WEB_URL}/reset-password?token=${rawToken}`
      });
    }
    // Always return the same response so account existence cannot be enumerated.
    return { sent: true };
  }

  async function resetPassword(rawToken: string, newPassword: string): Promise<{ reset: true }> {
    const consumed = await repo.consumeAuthToken("pw_reset", hashToken(rawToken));
    if (!consumed) {
      throw createAppError({
        code: "BAD_REQUEST",
        statusCode: 400,
        message: "Reset link is invalid or expired"
      });
    }
    const passwordHash = await hashPassword(newPassword);
    await repo.updatePassword(consumed.userId, passwordHash);
    await repo.revokeAllUserSessions(consumed.userId);
    return { reset: true };
  }

  async function loginWithGoogle(
    idToken: string,
    meta: RequestMeta
  ): Promise<
    | { requires2fa: false; session: SessionBundle }
    | { requires2fa: true; totpSetupRequired: boolean; pendingToken: string }
  > {
    if (!deps.verifyGoogleIdToken) {
      throw createAppError({
        code: "SERVICE_UNAVAILABLE",
        statusCode: 503,
        message: "Google sign-in is not configured"
      });
    }

    const identity = await deps.verifyGoogleIdToken(idToken);
    if (!identity || !identity.emailVerified) {
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Google identity could not be verified"
      });
    }

    const normalizedEmail = identity.email.trim().toLowerCase();
    const linked = await repo.findOAuthAccount("google", identity.providerUserId);
    let user = linked ? await repo.findUserById(linked.userId) : null;

    if (!user) {
      user = await repo.findUserByEmail(normalizedEmail);
      if (!user) {
        user = await repo.createUser({
          email: normalizedEmail,
          passwordHash: null,
          name: identity.name,
          role: "buyer",
          emailVerified: true
        });
      } else if (!user.emailVerified) {
        // Prevent pre-account takeover if someone registered an unverified password account first.
        await repo.clearUnverifiedPasswordAndVerify(user.id);
        user = { ...user, passwordHash: null, emailVerified: true };
      }
      await repo.linkOAuthAccount(user.id, "google", identity.providerUserId);
    }

    if (user.status !== "active") {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: "Account is not active"
      });
    }

    if (user.role === "admin") {
      const pendingToken = await signAccessToken(
        {
          sub: user.id,
          email: user.email,
          role: user.role,
          sid: randomUUID(),
          purpose: "admin_2fa_pending",
          totpVerified: false
        },
        env.JWT_ACCESS_SECRET,
        ADMIN_2FA_PENDING_TTL_SECONDS
      );
      return {
        requires2fa: true,
        totpSetupRequired: !user.totpEnabled,
        pendingToken
      };
    }

    const session = await issueSession(user, false, meta);
    return { requires2fa: false, session };
  }

  async function getCurrentUser(userId: string): Promise<PublicUser> {
    const user = await repo.findUserById(userId);
    if (!user) {
      throw createAppError({
        code: "NOT_FOUND",
        statusCode: 404,
        message: "User not found"
      });
    }
    return toPublicUser(user);
  }

  async function deleteOwnAccount(userId: string, meta: RequestMeta): Promise<{ deleted: true }> {
    const user = await repo.findUserById(userId);
    if (!user) {
      throw createAppError({
        code: "NOT_FOUND",
        statusCode: 404,
        message: "User not found"
      });
    }
    await repo.anonymizeAndDeleteUser(userId);
    await repo.writeAuditLog({
      actorId: userId,
      actorRole: user.role,
      action: "user.dpdp_delete",
      entityType: "user",
      entityId: userId,
      ipAddress: meta.ipAddress,
      requestId: meta.requestId
    });
    return { deleted: true };
  }

  return {
    registerUser,
    verifyEmail,
    loginUser,
    setupAdminTotp,
    verifyAdminTotp,
    refreshSession,
    logoutSession,
    logoutAllSessions,
    requestPasswordReset,
    resetPassword,
    loginWithGoogle,
    getCurrentUser,
    deleteOwnAccount
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
