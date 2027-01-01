import { describe, expect, it } from "vitest";
import * as OTPAuth from "otpauth";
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
  verifyCsrfToken,
  verifyPassword,
  verifyTotpCode
} from "./crypto.js";

const KEY_B64 = Buffer.alloc(32, 42).toString("base64");
const JWT_SECRET = "test-jwt-secret-at-least-32-characters-long";

describe("crypto helpers", () => {
  it("hashes and verifies passwords with Argon2id", async () => {
    const hash = await hashPassword("Str0ng!Password");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(hash, "Str0ng!Password")).toBe(true);
    expect(await verifyPassword(hash, "wrong-password")).toBe(false);
  });

  it("generates opaque tokens and deterministic SHA-256 hashes", () => {
    const t1 = generateOpaqueToken();
    const t2 = generateOpaqueToken();
    expect(t1).not.toBe(t2);
    expect(hashToken(t1)).toBe(hashToken(t1));
    expect(hashToken(t1)).not.toBe(hashToken(t2));
  });

  it("encrypts and decrypts secrets with AES-256-GCM and rejects tampering", () => {
    const ciphertext = encryptSecret("123456789012", KEY_B64);
    expect(ciphertext).not.toContain("123456789012");
    expect(decryptSecret(ciphertext, KEY_B64)).toBe("123456789012");
    expect(() => decryptSecret(`${ciphertext}x`, KEY_B64)).toThrow();
    // Flip a real character inside the encrypted data segment
    const flipped = `${ciphertext.slice(0, -1)}${ciphertext.endsWith("A") ? "B" : "A"}`;
    expect(() => decryptSecret(flipped, KEY_B64)).toThrow();
  });

  it("verifies matching CSRF tokens in constant time", () => {
    const tok = createCsrfToken("session-1", "csrf-secret-value-at-least-32-chars");
    expect(verifyCsrfToken(tok, tok)).toBe(true);
    expect(verifyCsrfToken(tok, `${tok}a`)).toBe(false);
    expect(verifyCsrfToken(undefined, tok)).toBe(false);
  });

  it("signs and verifies access JWTs and rejects invalid signatures", async () => {
    const token = await signAccessToken(
      {
        sub: "u-1",
        email: "buyer@example.com",
        role: "buyer",
        sid: "s-1",
        purpose: "access",
        totpVerified: false
      },
      JWT_SECRET,
      60
    );
    const decoded = await verifyAccessToken(token, JWT_SECRET);
    expect(decoded?.sub).toBe("u-1");
    expect(await verifyAccessToken(token, "wrong-secret-must-be-32-chars-long")).toBeNull();
  });

  it("generates and validates RFC 6238 TOTP codes", () => {
    const { base32, otpauthUrl } = generateTotpSecret("admin@genzify.local");
    expect(otpauthUrl).toContain("Genzify");
    const totp = new OTPAuth.TOTP({
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(base32)
    });
    expect(verifyTotpCode(base32, totp.generate())).toBe(true);
    expect(verifyTotpCode(base32, "abc123")).toBe(false);
  });
});
