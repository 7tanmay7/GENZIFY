import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createAppError } from "@genzify/shared";
import type { z } from "zod";
import type { AppEnv } from "../../config/env.js";
import {
  ACCESS_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  createAuthHooks
} from "../../plugins/auth-guard.js";
import type { AuthService, SessionBundle } from "./service.js";
import {
  forgotPasswordSchema,
  googleCallbackSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  totpVerifySchema,
  verifyEmailSchema
} from "./schemas.js";

function parseBody<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw createAppError({
      code: "VALIDATION_ERROR",
      statusCode: 400,
      message: "Request validation failed",
      details: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }))
    });
  }
  return parsed.data;
}

function requestMeta(req: FastifyRequest) {
  return {
    userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined,
    ipAddress: req.ip || undefined,
    requestId: String(req.id)
  };
}

function setSessionCookies(
  reply: FastifyReply,
  session: SessionBundle,
  env: Pick<AppEnv, "COOKIE_SECURE" | "ACCESS_TOKEN_TTL_SECONDS" | "REFRESH_TOKEN_TTL_DAYS">
): void {
  const base = {
    path: "/",
    sameSite: "lax" as const,
    secure: env.COOKIE_SECURE
  };

  reply.setCookie(ACCESS_COOKIE_NAME, session.accessToken, {
    ...base,
    httpOnly: true,
    maxAge: env.ACCESS_TOKEN_TTL_SECONDS
  });

  reply.setCookie(REFRESH_COOKIE_NAME, session.refreshToken, {
    ...base,
    httpOnly: true,
    path: "/api/v1/auth",
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60
  });

  // Readable by frontend JS strictly for double-submit X-CSRF-Token header.
  reply.setCookie(CSRF_COOKIE_NAME, session.csrfToken, {
    ...base,
    httpOnly: false,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60
  });
}

function clearSessionCookies(
  reply: FastifyReply,
  env: Pick<AppEnv, "COOKIE_SECURE">
): void {
  reply.clearCookie(ACCESS_COOKIE_NAME, { path: "/", secure: env.COOKIE_SECURE, sameSite: "lax" });
  reply.clearCookie(REFRESH_COOKIE_NAME, {
    path: "/api/v1/auth",
    secure: env.COOKIE_SECURE,
    sameSite: "lax"
  });
  reply.clearCookie(CSRF_COOKIE_NAME, { path: "/", secure: env.COOKIE_SECURE, sameSite: "lax" });
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  authService: AuthService,
  env: Pick<
    AppEnv,
    "JWT_ACCESS_SECRET" | "COOKIE_SECURE" | "ACCESS_TOKEN_TTL_SECONDS" | "REFRESH_TOKEN_TTL_DAYS" | "NODE_ENV" | "WEB_URL"
  >
): Promise<void> {
  const { requireAuth } = createAuthHooks(env.JWT_ACCESS_SECRET);
  const authRateLimit =
    env.NODE_ENV === "test"
      ? undefined
      : { max: 10, timeWindow: "1 minute" };

  app.post(
    "/api/v1/auth/register",
    { ...(authRateLimit ? { config: { rateLimit: authRateLimit } } : {}) },
    async (req, reply) => {
      const input = parseBody(registerSchema, req.body);
      const result = await authService.registerUser(input);
      reply.status(201).send({ data: result, requestId: String(req.id) });
    }
  );

  app.post(
    "/api/v1/auth/verify-email",
    { ...(authRateLimit ? { config: { rateLimit: authRateLimit } } : {}) },
    async (req) => {
      const input = parseBody(verifyEmailSchema, req.body);
      const result = await authService.verifyEmail(input.token);
      return { data: result, requestId: String(req.id) };
    }
  );

  app.post(
    "/api/v1/auth/login",
    { ...(authRateLimit ? { config: { rateLimit: authRateLimit } } : {}) },
    async (req, reply) => {
      const input = parseBody(loginSchema, req.body);
      const result = await authService.loginUser(input, requestMeta(req));
      if (result.requires2fa) {
        reply.status(200).send({
          data: {
            requires2fa: true,
            totpSetupRequired: result.totpSetupRequired,
            pendingToken: result.pendingToken
          },
          requestId: String(req.id)
        });
        return;
      }
      setSessionCookies(reply, result.session, env);
      return {
        data: {
          requires2fa: false,
          user: result.session.user,
          accessToken: result.session.accessToken,
          expiresIn: result.session.expiresIn
        },
        requestId: String(req.id)
      };
    }
  );

  app.post(
    "/api/v1/auth/admin/totp/setup",
    { ...(authRateLimit ? { config: { rateLimit: authRateLimit } } : {}) },
    async (req) => {
      const raw = req.body as { pendingToken?: unknown } | undefined;
      if (typeof raw?.pendingToken === "string" && raw.pendingToken.length >= 16) {
        const result = await authService.setupAdminTotp({ pendingToken: raw.pendingToken });
        return { data: result, requestId: String(req.id) };
      }
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Valid pendingToken is required to set up admin TOTP"
      });
    }
  );

  app.post(
    "/api/v1/auth/admin/totp/verify",
    { ...(authRateLimit ? { config: { rateLimit: authRateLimit } } : {}) },
    async (req, reply) => {
      const input = parseBody(totpVerifySchema, req.body);
      if (!input.pendingToken) {
        throw createAppError({
          code: "VALIDATION_ERROR",
          statusCode: 400,
          message: "pendingToken is required"
        });
      }
      const session = await authService.verifyAdminTotp(
        { code: input.code, pendingToken: input.pendingToken },
        requestMeta(req)
      );
      setSessionCookies(reply, session, env);
      return {
        data: {
          user: session.user,
          accessToken: session.accessToken,
          expiresIn: session.expiresIn
        },
        requestId: String(req.id)
      };
    }
  );

  app.post(
    "/api/v1/auth/google/callback",
    { ...(authRateLimit ? { config: { rateLimit: authRateLimit } } : {}) },
    async (req, reply) => {
      const input = parseBody(googleCallbackSchema, req.body);
      const result = await authService.loginWithGoogle(input.idToken, requestMeta(req));
      if (result.requires2fa) {
        return {
          data: {
            requires2fa: true,
            totpSetupRequired: result.totpSetupRequired,
            pendingToken: result.pendingToken
          },
          requestId: String(req.id)
        };
      }
      setSessionCookies(reply, result.session, env);
      return {
        data: {
          requires2fa: false,
          user: result.session.user,
          accessToken: result.session.accessToken,
          expiresIn: result.session.expiresIn
        },
        requestId: String(req.id)
      };
    }
  );

  app.post("/api/v1/auth/refresh", async (req, reply) => {
    const origin = req.headers.origin;
    if (origin && origin !== env.WEB_URL) {
      throw createAppError({
        code: "FORBIDDEN",
        statusCode: 403,
        message: "Cross-origin refresh request blocked"
      });
    }
    const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    if (!refreshToken) {
      throw createAppError({
        code: "UNAUTHORIZED",
        statusCode: 401,
        message: "Refresh token cookie missing"
      });
    }
    const session = await authService.refreshSession(refreshToken, requestMeta(req));
    setSessionCookies(reply, session, env);
    return {
      data: {
        user: session.user,
        accessToken: session.accessToken,
        expiresIn: session.expiresIn
      },
      requestId: String(req.id)
    };
  });

  app.post("/api/v1/auth/logout", { preHandler: [requireAuth] }, async (req, reply) => {
    await authService.logoutSession(req.auth!.sessionId, req.auth!.userId);
    clearSessionCookies(reply, env);
    return { data: { loggedOut: true }, requestId: String(req.id) };
  });

  app.post("/api/v1/auth/logout-all", { preHandler: [requireAuth] }, async (req, reply) => {
    await authService.logoutAllSessions(req.auth!.userId);
    clearSessionCookies(reply, env);
    return { data: { loggedOutAll: true }, requestId: String(req.id) };
  });

  app.post(
    "/api/v1/auth/password/forgot",
    { ...(authRateLimit ? { config: { rateLimit: authRateLimit } } : {}) },
    async (req) => {
      const input = parseBody(forgotPasswordSchema, req.body);
      const result = await authService.requestPasswordReset(input.email);
      return { data: result, requestId: String(req.id) };
    }
  );

  app.post(
    "/api/v1/auth/password/reset",
    { ...(authRateLimit ? { config: { rateLimit: authRateLimit } } : {}) },
    async (req) => {
      const input = parseBody(resetPasswordSchema, req.body);
      const result = await authService.resetPassword(input.token, input.newPassword);
      return { data: result, requestId: String(req.id) };
    }
  );

  app.get("/api/v1/auth/me", { preHandler: [requireAuth] }, async (req) => {
    const user = await authService.getCurrentUser(req.auth!.userId);
    return { data: { user }, requestId: String(req.id) };
  });

  app.delete("/api/v1/auth/me", { preHandler: [requireAuth] }, async (req, reply) => {
    const result = await authService.deleteOwnAccount(req.auth!.userId, requestMeta(req));
    clearSessionCookies(reply, env);
    return { data: result, requestId: String(req.id) };
  });
}
