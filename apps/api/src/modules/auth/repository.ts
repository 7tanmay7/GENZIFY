import { and, eq, gt, isNull } from "drizzle-orm";
import type { DbHandle } from "@genzify/db";
import { schema } from "@genzify/db";
import type { UserRole } from "@genzify/shared";

export type AppDb = DbHandle["db"];

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string | null;
  name: string;
  phone: string | null;
  role: UserRole;
  emailVerified: boolean;
  totpSecretEnc: string | null;
  totpEnabled: boolean;
  status: string;
  deletedAt: Date | null;
  createdAt: Date;
}

export interface SessionRecord {
  id: string;
  userId: string;
  refreshTokenHash: string;
  tokenFamilyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

function mapUser(row: typeof schema.users.$inferSelect): UserRecord {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
    name: row.name,
    phone: row.phone,
    role: row.role as UserRole,
    emailVerified: row.emailVerified,
    totpSecretEnc: row.totpSecretEnc,
    totpEnabled: row.totpEnabled,
    status: row.status,
    deletedAt: row.deletedAt,
    createdAt: row.createdAt
  };
}

export function createAuthRepository(db: AppDb) {
  async function findUserByEmail(email: string): Promise<UserRecord | null> {
    const [row] = await db
      .select()
      .from(schema.users)
      .where(and(eq(schema.users.email, email), isNull(schema.users.deletedAt)))
      .limit(1);
    return row ? mapUser(row) : null;
  }

  async function findUserById(id: string): Promise<UserRecord | null> {
    const [row] = await db
      .select()
      .from(schema.users)
      .where(and(eq(schema.users.id, id), isNull(schema.users.deletedAt)))
      .limit(1);
    return row ? mapUser(row) : null;
  }

  async function createUser(input: {
    email: string;
    passwordHash: string | null;
    name: string;
    phone?: string | undefined;
    role: UserRole;
    emailVerified?: boolean | undefined;
  }): Promise<UserRecord> {
    const [row] = await db
      .insert(schema.users)
      .values({
        email: input.email,
        passwordHash: input.passwordHash,
        name: input.name,
        phone: input.phone ?? null,
        role: input.role,
        emailVerified: input.emailVerified ?? false
      })
      .returning();
    if (!row) {
      throw new Error("Failed to insert user");
    }
    return mapUser(row);
  }

  async function markEmailVerified(userId: string): Promise<void> {
    await db
      .update(schema.users)
      .set({ emailVerified: true, updatedAt: new Date() })
      .where(eq(schema.users.id, userId));
  }

  async function updatePassword(userId: string, passwordHash: string): Promise<void> {
    await db
      .update(schema.users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(schema.users.id, userId));
  }

  async function setTotpSecret(userId: string, totpSecretEnc: string): Promise<void> {
    await db
      .update(schema.users)
      .set({ totpSecretEnc, updatedAt: new Date() })
      .where(eq(schema.users.id, userId));
  }

  async function enableTotp(userId: string): Promise<void> {
    await db
      .update(schema.users)
      .set({ totpEnabled: true, updatedAt: new Date() })
      .where(eq(schema.users.id, userId));
  }

  async function createSession(input: {
    userId: string;
    refreshTokenHash: string;
    tokenFamilyId: string;
    expiresAt: Date;
    userAgent?: string | undefined;
    ipAddress?: string | undefined;
  }): Promise<SessionRecord> {
    const [row] = await db
      .insert(schema.sessions)
      .values({
        userId: input.userId,
        refreshTokenHash: input.refreshTokenHash,
        tokenFamilyId: input.tokenFamilyId,
        expiresAt: input.expiresAt,
        userAgent: input.userAgent ?? null,
        ipAddress: input.ipAddress ?? null
      })
      .returning();
    if (!row) {
      throw new Error("Failed to create session");
    }
    return {
      id: row.id,
      userId: row.userId,
      refreshTokenHash: row.refreshTokenHash,
      tokenFamilyId: row.tokenFamilyId,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt
    };
  }

  async function findSessionByRefreshHash(hash: string): Promise<SessionRecord | null> {
    const [row] = await db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.refreshTokenHash, hash))
      .limit(1);
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      userId: row.userId,
      refreshTokenHash: row.refreshTokenHash,
      tokenFamilyId: row.tokenFamilyId,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt
    };
  }

  async function revokeSessionById(sessionId: string, userId?: string): Promise<boolean> {
    const predicate = userId
      ? and(
          eq(schema.sessions.id, sessionId),
          eq(schema.sessions.userId, userId),
          isNull(schema.sessions.revokedAt)
        )
      : and(eq(schema.sessions.id, sessionId), isNull(schema.sessions.revokedAt));
    const updated = await db
      .update(schema.sessions)
      .set({ revokedAt: new Date() })
      .where(predicate)
      .returning({ id: schema.sessions.id });
    return updated.length > 0;
  }

  async function revokeTokenFamily(tokenFamilyId: string): Promise<void> {
    await db
      .update(schema.sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(schema.sessions.tokenFamilyId, tokenFamilyId), isNull(schema.sessions.revokedAt)));
  }

  async function revokeAllUserSessions(userId: string): Promise<void> {
    await db
      .update(schema.sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(schema.sessions.userId, userId), isNull(schema.sessions.revokedAt)));
  }

  async function createAuthToken(input: {
    userId: string;
    purpose: "email_verify" | "pw_reset" | "otp";
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    await db.insert(schema.authTokens).values({
      userId: input.userId,
      purpose: input.purpose,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt
    });
  }

  async function consumeAuthToken(
    purpose: "email_verify" | "pw_reset" | "otp",
    tokenHash: string
  ): Promise<{ userId: string } | null> {
    const now = new Date();
    const [row] = await db
      .update(schema.authTokens)
      .set({ usedAt: now })
      .where(
        and(
          eq(schema.authTokens.purpose, purpose),
          eq(schema.authTokens.tokenHash, tokenHash),
          isNull(schema.authTokens.usedAt),
          gt(schema.authTokens.expiresAt, now)
        )
      )
      .returning({ userId: schema.authTokens.userId });
    return row ?? null;
  }

  async function findOAuthAccount(
    provider: string,
    providerUserId: string
  ): Promise<{ userId: string } | null> {
    const [row] = await db
      .select({ userId: schema.oauthAccounts.userId })
      .from(schema.oauthAccounts)
      .where(
        and(
          eq(schema.oauthAccounts.provider, provider),
          eq(schema.oauthAccounts.providerUserId, providerUserId)
        )
      )
      .limit(1);
    return row ?? null;
  }

  async function linkOAuthAccount(
    userId: string,
    provider: string,
    providerUserId: string
  ): Promise<void> {
    await db
      .insert(schema.oauthAccounts)
      .values({ userId, provider, providerUserId })
      .onConflictDoNothing();
  }

  async function anonymizeAndDeleteUser(userId: string): Promise<void> {
    const now = new Date();
    await db
      .update(schema.users)
      .set({
        email: `deleted-${userId}@deleted.genzify.invalid`,
        passwordHash: null,
        name: "Deleted User",
        phone: null,
        totpSecretEnc: null,
        totpEnabled: false,
        status: "deleted",
        deletedAt: now,
        updatedAt: now
      })
      .where(eq(schema.users.id, userId));
    await db.delete(schema.oauthAccounts).where(eq(schema.oauthAccounts.userId, userId));
    await db.delete(schema.authTokens).where(eq(schema.authTokens.userId, userId));
    await revokeAllUserSessions(userId);
  }

  async function clearUnverifiedPasswordAndVerify(userId: string): Promise<void> {
    await db
      .update(schema.users)
      .set({ passwordHash: null, emailVerified: true, updatedAt: new Date() })
      .where(eq(schema.users.id, userId));
    await revokeAllUserSessions(userId);
  }

  async function writeAuditLog(entry: {
    actorId: string | null;
    actorRole: string;
    action: string;
    entityType: string;
    entityId?: string | undefined;
    ipAddress?: string | undefined;
    requestId?: string | undefined;
  }): Promise<void> {
    await db.insert(schema.auditLogs).values({
      actorId: entry.actorId,
      actorRole: entry.actorRole,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      ipAddress: entry.ipAddress ?? null,
      requestId: entry.requestId ?? null
    });
  }

  return {
    findUserByEmail,
    findUserById,
    createUser,
    markEmailVerified,
    updatePassword,
    setTotpSecret,
    enableTotp,
    createSession,
    findSessionByRefreshHash,
    revokeSessionById,
    revokeTokenFamily,
    revokeAllUserSessions,
    createAuthToken,
    consumeAuthToken,
    findOAuthAccount,
    linkOAuthAccount,
    anonymizeAndDeleteUser,
    clearUnverifiedPasswordAndVerify,
    writeAuditLog
  };
}

export type AuthRepository = ReturnType<typeof createAuthRepository>;
