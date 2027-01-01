import type { FastifyReply, FastifyRequest } from "fastify";
import { createAppError, type UserRole } from "@genzify/shared";
import { verifyAccessToken, verifyCsrfToken } from "../lib/crypto.js";

export const ACCESS_COOKIE_NAME = "gz_access";
export const REFRESH_COOKIE_NAME = "gz_refresh";
export const CSRF_COOKIE_NAME = "gz_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

export interface AuthContext {
  userId: string;
  email: string;
  role: UserRole;
  sessionId: string;
  totpVerified: boolean;
  authSource: "bearer" | "cookie";
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function createAuthHooks(jwtAccessSecret: string) {
  async function requireAuth(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
    const bearer = extractBearerToken(req.headers.authorization);
    const cookieToken = req.cookies?.[ACCESS_COOKIE_NAME];
    const token = bearer ?? cookieToken;
    const authSource: "bearer" | "cookie" = bearer ? "bearer" : "cookie";

    if (!token) {
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Authentication required"
      });
    }

    const claims = await verifyAccessToken(token, jwtAccessSecret);
    if (!claims || claims.purpose !== "access") {
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Invalid or expired access token"
      });
    }

    if (authSource === "cookie" && MUTATION_METHODS.has(req.method)) {
      const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME];
      const csrfHeaderRaw = req.headers[CSRF_HEADER_NAME];
      const csrfHeader = typeof csrfHeaderRaw === "string" ? csrfHeaderRaw : undefined;
      if (!verifyCsrfToken(csrfCookie, csrfHeader)) {
        throw createAppError({
          code: "FORBIDDEN",
          statusCode: 403,
          message: "CSRF token missing or invalid"
        });
      }
    }

    req.auth = {
      userId: claims.sub,
      email: claims.email,
      role: claims.role,
      sessionId: claims.sid,
      totpVerified: claims.totpVerified,
      authSource
    };
  }

  function requireRole(...allowedRoles: UserRole[]) {
    return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
      await requireAuth(req, reply);
      if (!req.auth || !allowedRoles.includes(req.auth.role)) {
        throw createAppError({
          code: "FORBIDDEN",
          statusCode: 403,
          message: "You do not have permission to perform this action"
        });
      }
      if (req.auth.role === "admin" && !req.auth.totpVerified) {
        throw createAppError({
          code: "FORBIDDEN",
          statusCode: 403,
          message: "Admin 2FA verification is required"
        });
      }
    };
  }

  return { requireAuth, requireRole };
}
