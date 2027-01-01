import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual
} from "node:crypto";
import argon2 from "argon2";
import { SignJWT, jwtVerify } from "jose";
import * as OTPAuth from "otpauth";
import type { UserRole } from "@genzify/shared";

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1
} as const;

export async function hashPassword(plaintext: string): Promise<string> {
  return argon2.hash(plaintext, ARGON2_OPTIONS);
}

export async function verifyPassword(hash: string, plaintext: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plaintext);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(byteLength = 32): string {
  return randomBytes(byteLength).toString("base64url");
}

export function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function createCsrfToken(sessionId: string, secret: string): string {
  const nonce = randomBytes(16).toString("base64url");
  const mac = createHmac("sha256", secret).update(`${sessionId}.${nonce}`).digest("base64url");
  return `${nonce}.${mac}`;
}

export function verifyCsrfToken(cookieToken: string | undefined, headerToken: string | undefined): boolean {
  if (!cookieToken || !headerToken) {
    return false;
  }
  return safeEqualStrings(cookieToken, headerToken);
}

function decodeEncryptionKey(keyBase64: string): Buffer {
  const key = Buffer.from(keyBase64, "base64");
  if (key.length !== 32) {
    throw new Error("Encryption key must decode to 32 bytes");
  }
  return key;
}

export function encryptSecret(plaintext: string, keyBase64: string): string {
  const key = decodeEncryptionKey(keyBase64);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${authTag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

function decodeCanonicalBase64Url(value: string): Buffer {
  const buf = Buffer.from(value, "base64url");
  if (buf.toString("base64url") !== value) {
    throw new Error("Invalid base64url encoding in encrypted payload");
  }
  return buf;
}

export function decryptSecret(payload: string, keyBase64: string): string {
  const parts = payload.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted payload format");
  }
  const [ivB64, tagB64, dataB64] = parts as [string, string, string];
  const iv = decodeCanonicalBase64Url(ivB64);
  const tag = decodeCanonicalBase64Url(tagB64);
  const data = decodeCanonicalBase64Url(dataB64);
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error("Invalid encrypted payload segment length");
  }
  const key = decodeEncryptionKey(keyBase64);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString("utf8");
}

export interface AccessTokenClaims {
  sub: string;
  email: string;
  role: UserRole;
  sid: string;
  purpose: "access" | "admin_2fa_pending";
  totpVerified: boolean;
}

export async function signAccessToken(
  claims: AccessTokenClaims,
  secret: string,
  ttlSeconds: number
): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({
    email: claims.email,
    role: claims.role,
    sid: claims.sid,
    purpose: claims.purpose,
    totpVerified: claims.totpVerified
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .setIssuer("genzify-api")
    .sign(key);
}

export async function verifyAccessToken(
  token: string,
  secret: string
): Promise<AccessTokenClaims | null> {
  try {
    const key = new TextEncoder().encode(secret);
    const { payload } = await jwtVerify(token, key, { issuer: "genzify-api" });
    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      typeof payload.role !== "string" ||
      typeof payload.sid !== "string" ||
      (payload.purpose !== "access" && payload.purpose !== "admin_2fa_pending") ||
      typeof payload.totpVerified !== "boolean"
    ) {
      return null;
    }
    return {
      sub: payload.sub,
      email: payload.email,
      role: payload.role as UserRole,
      sid: payload.sid,
      purpose: payload.purpose,
      totpVerified: payload.totpVerified
    };
  } catch {
    return null;
  }
}

export function generateTotpSecret(email: string): { base32: string; otpauthUrl: string } {
  const totp = new OTPAuth.TOTP({
    issuer: "Genzify Admin",
    label: email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: new OTPAuth.Secret({ size: 20 })
  });
  return {
    base32: totp.secret.base32,
    otpauthUrl: totp.toString()
  };
}

export function verifyTotpCode(secretBase32: string, code: string): boolean {
  if (!/^[0-9]{6}$/.test(code)) {
    return false;
  }
  const totp = new OTPAuth.TOTP({
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32)
  });
  const delta = totp.validate({ token: code, window: 1 });
  return delta !== null;
}
