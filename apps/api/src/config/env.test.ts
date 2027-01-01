import { describe, expect, it } from "vitest";
import { loadEnv } from "./env.js";

describe("env configuration guards", () => {
  it("rejects default dev secrets in production", () => {
    expect(() =>
      loadEnv({
        NODE_ENV: "production"
      })
    ).toThrow(/Invalid environment configuration/);
  });

  it("rejects identical access and refresh secrets in production", () => {
    const same = "a-real-production-secret-string-at-least-32-chars";
    expect(() =>
      loadEnv({
        NODE_ENV: "production",
        JWT_ACCESS_SECRET: same,
        JWT_REFRESH_SECRET: same,
        CSRF_SECRET: "another-unique-csrf-secret-string-at-least-32",
        BANK_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 99).toString("base64")
      })
    ).toThrow(/JWT_REFRESH_SECRET/);
  });

  it("accepts distinct strong secrets in production and defaults COOKIE_SECURE to true", () => {
    const env = loadEnv({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "access-secret-string-that-is-over-32-characters",
      JWT_REFRESH_SECRET: "refresh-secret-string-that-is-over-32-characters",
      CSRF_SECRET: "csrf-secret-string-that-is-over-32-characters-ok",
      BANK_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 99).toString("base64")
    });
    expect(env.COOKIE_SECURE).toBe(true);
  });
});
