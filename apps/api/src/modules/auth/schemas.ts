import { z } from "zod";

export const registerSchema = z.object({
  email: z.email().max(254).transform((v) => v.trim().toLowerCase()),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
  name: z.string().trim().min(2).max(120),
  phone: z
    .string()
    .trim()
    .regex(/^[6-9][0-9]{9}$/, "Enter a valid 10-digit Indian mobile number")
    .optional(),
  role: z.enum(["buyer", "seller"]).default("buyer")
});

export const verifyEmailSchema = z.object({
  token: z.string().min(16).max(256)
});

export const loginSchema = z.object({
  email: z.email().max(254).transform((v) => v.trim().toLowerCase()),
  password: z.string().min(1).max(128)
});

export const totpVerifySchema = z.object({
  code: z.string().regex(/^[0-9]{6}$/, "Code must be 6 digits"),
  pendingToken: z.string().min(16).max(2048).optional()
});

export const forgotPasswordSchema = z.object({
  email: z.email().max(254).transform((v) => v.trim().toLowerCase())
});

export const resetPasswordSchema = z.object({
  token: z.string().min(16).max(256),
  newPassword: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters")
});

export const googleCallbackSchema = z.object({
  idToken: z.string().min(16).max(4096)
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
