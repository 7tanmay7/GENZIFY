import { z } from "zod";

const DEV_JWT_ACCESS_SECRET = "dev-only-access-secret-change-in-production-32b";
const DEV_JWT_REFRESH_SECRET = "dev-only-refresh-secret-change-in-production-32b";
const DEV_CSRF_SECRET = "dev-only-csrf-secret-change-in-production-32bytes";
// 32 zero bytes in base64 strictly for non-production local/test runs
const DEV_ENC_KEY_BASE64 = Buffer.alloc(32, 7).toString("base64");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    WEB_URL: z.string().min(1).default("http://localhost:3000"),
    API_URL: z.string().min(1).default("http://localhost:4000"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DATABASE_URL: z
      .string()
      .min(1)
      .default("postgres://genzify:genzify_dev_password@localhost:5432/genzify"),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
    REDIS_URL: z.string().min(1).default("redis://localhost:6379"),

    JWT_ACCESS_SECRET: z.string().min(32).default(DEV_JWT_ACCESS_SECRET),
    JWT_REFRESH_SECRET: z.string().min(32).default(DEV_JWT_REFRESH_SECRET),
    CSRF_SECRET: z.string().min(32).default(DEV_CSRF_SECRET),
    BANK_ENCRYPTION_KEY_BASE64: z.string().min(40).default(DEV_ENC_KEY_BASE64),
    BANK_ENCRYPTION_KEY_VERSION: z.string().min(1).default("v1"),
    COOKIE_SECURE: z
      .enum(["true", "false"])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === "true")),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    GOOGLE_CALLBACK_URL: z
      .string()
      .default("http://localhost:4000/api/v1/auth/google/callback"),

    SMTP_HOST: z.string().default("localhost"),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    SMTP_FROM: z.string().default("no-reply@genzify.local"),

    GEMINI_API_KEY: z.string().optional(),
    GEMINI_CHAT_MODEL: z.string().optional(),
    GEMINI_EMBEDDING_MODEL: z.string().default("gemini-embedding-2"),
    GEMINI_EMBEDDING_DIM: z.coerce.number().int().min(128).max(3072).default(768),
    CHAT_DAILY_COST_CAP_USD: z.coerce.number().positive().default(5),
    CHAT_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(120).default(20),
    CHAT_RATE_LIMIT_PER_DAY: z.coerce.number().int().min(1).max(1000).default(100)
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "production") {
      if (data.JWT_ACCESS_SECRET === DEV_JWT_ACCESS_SECRET) {
        ctx.addIssue({
          code: "custom",
          path: ["JWT_ACCESS_SECRET"],
          message: "Must be set to a unique secret in production"
        });
      }
      if (data.JWT_REFRESH_SECRET === DEV_JWT_REFRESH_SECRET) {
        ctx.addIssue({
          code: "custom",
          path: ["JWT_REFRESH_SECRET"],
          message: "Must be set to a unique secret in production"
        });
      }
      if (data.CSRF_SECRET === DEV_CSRF_SECRET) {
        ctx.addIssue({
          code: "custom",
          path: ["CSRF_SECRET"],
          message: "Must be set to a unique secret in production"
        });
      }
      if (data.BANK_ENCRYPTION_KEY_BASE64 === DEV_ENC_KEY_BASE64) {
        ctx.addIssue({
          code: "custom",
          path: ["BANK_ENCRYPTION_KEY_BASE64"],
          message: "Must be set to a unique 32-byte base64 key in production"
        });
      }
      if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
        ctx.addIssue({
          code: "custom",
          path: ["JWT_REFRESH_SECRET"],
          message: "Must differ from JWT_ACCESS_SECRET in production"
        });
      }
    }
    const keyBuf = Buffer.from(data.BANK_ENCRYPTION_KEY_BASE64, "base64");
    if (keyBuf.length !== 32) {
      ctx.addIssue({
        code: "custom",
        path: ["BANK_ENCRYPTION_KEY_BASE64"],
        message: "Must decode to exactly 32 bytes"
      });
    }
  });

export type AppEnv = Omit<z.infer<typeof envSchema>, "COOKIE_SECURE"> & {
  COOKIE_SECURE: boolean;
};

export function loadEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${summary}`);
  }
  return {
    ...parsed.data,
    COOKIE_SECURE: parsed.data.COOKIE_SECURE ?? parsed.data.NODE_ENV === "production"
  };
}
