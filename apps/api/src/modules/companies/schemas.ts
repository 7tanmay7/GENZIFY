import { z } from "zod";
import {
  SELLER_PERMISSIONS,
  isValidIfsc,
  isValidPan,
  isValidPincode,
  isValidRegistrationId,
  normalizeUpper
} from "@genzify/shared";

export const BUSINESS_TYPES = [
  "proprietorship",
  "partnership",
  "llp",
  "private_limited",
  "public_limited"
] as const;

export const DOC_TYPES = ["pan", "gst_cert", "cin_cert", "udyam_cert", "bank_proof"] as const;
export const ALLOWED_DOC_MIMES = ["application/pdf", "image/jpeg", "image/png"] as const;
export const MAX_DOC_BYTES = 10 * 1024 * 1024;

export const companyAddressSchema = z.object({
  line1: z.string().trim().min(4).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  pincode: z.string().trim().refine(isValidPincode, "Enter a valid 6-digit Indian pincode")
});

export const createCompanySchema = z.object({
  legalName: z.string().trim().min(2).max(160),
  brandName: z.string().trim().min(2).max(120),
  businessType: z.enum(BUSINESS_TYPES),
  address: companyAddressSchema
});

export const updateCompanyDetailsSchema = createCompanySchema;

export const updateRegistrationSchema = z
  .object({
    regIdType: z.enum(["gstin", "cin", "udyam"]),
    regIdValue: z.string().trim().transform(normalizeUpper),
    pan: z.string().trim().transform(normalizeUpper).refine(isValidPan, "Invalid PAN format")
  })
  .superRefine((data, ctx) => {
    if (!isValidRegistrationId(data.regIdType, data.regIdValue)) {
      ctx.addIssue({
        code: "custom",
        path: ["regIdValue"],
        message: `Invalid ${data.regIdType.toUpperCase()} format`
      });
    }
  });

export const updateBankSchema = z.object({
  accountNumber: z
    .string()
    .trim()
    .regex(/^[0-9]{9,18}$/, "Bank account number must be 9 to 18 digits"),
  ifsc: z.string().trim().transform(normalizeUpper).refine(isValidIfsc, "Invalid IFSC code"),
  accountHolderName: z.string().trim().min(2).max(120)
});

export const COMPANY_STATUSES = ["draft", "pending", "approved", "rejected", "suspended"] as const;

export const attachDocumentSchema = z.object({
  docType: z.enum(DOC_TYPES),
  storageKey: z
    .string()
    .trim()
    .min(4)
    .max(255)
    .regex(/^[a-zA-Z0-9/_.-]+$/)
    .refine((k) => !k.includes("..") && !k.startsWith("/"), "Invalid storage key path"),
  mimeType: z.enum(ALLOWED_DOC_MIMES),
  sizeBytes: z.number().int().min(1).max(MAX_DOC_BYTES)
});

export const inviteMemberSchema = z.object({
  email: z.email().max(254).transform((v) => v.trim().toLowerCase()),
  permissions: z.array(z.enum(SELLER_PERMISSIONS)).min(1)
});

export const updateMemberSchema = z.object({
  permissions: z.array(z.enum(SELLER_PERMISSIONS)).min(1)
});

export const adminCompanyDecisionSchema = z
  .object({
    decision: z.enum(["approve", "reject", "suspend"]),
    reason: z.string().trim().min(5).max(500).optional()
  })
  .superRefine((data, ctx) => {
    if ((data.decision === "reject" || data.decision === "suspend") && !data.reason) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "A reason is required when rejecting or suspending a company"
      });
    }
  });

export type CreateCompanyInput = z.infer<typeof createCompanySchema>;
export type UpdateRegistrationInput = z.infer<typeof updateRegistrationSchema>;
export type UpdateBankInput = z.infer<typeof updateBankSchema>;
export type AttachDocumentInput = z.infer<typeof attachDocumentSchema>;
export type AdminCompanyDecisionInput = z.infer<typeof adminCompanyDecisionSchema>;
