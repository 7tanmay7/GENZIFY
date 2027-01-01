import { createAppError } from "@genzify/shared";
import type { z } from "zod";

export function parseInput<T>(schema: z.ZodType<T>, raw: unknown): T {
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

export function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const direct = (err as { code?: unknown }).code;
  const causeCode = (err as { cause?: { code?: unknown } }).cause?.code;
  return direct === "23505" || causeCode === "23505";
}
