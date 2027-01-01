import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";

export const companies = pgTable(
  "companies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    legalName: text("legal_name").notNull(),
    brandName: text("brand_name").notNull(),
    slug: text("slug").notNull(),
    businessType: text("business_type").notNull(),
    addressJson: jsonb("address_json").notNull(),
    regIdType: text("reg_id_type"),
    regIdValue: text("reg_id_value"),
    pan: text("pan"),
    bankAccountEnc: text("bank_account_enc"),
    bankIfsc: text("bank_ifsc"),
    bankHolderEnc: text("bank_holder_enc"),
    encKeyVersion: text("enc_key_version"),
    status: text("status").notNull().default("draft"),
    rejectReason: text("reject_reason"),
    onboardingStep: integer("onboarding_step").notNull().default(2),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("companies_slug_uidx").on(t.slug),
    uniqueIndex("companies_reg_id_uidx")
      .on(t.regIdType, t.regIdValue)
      .where(sql`${t.regIdValue} IS NOT NULL`),
    uniqueIndex("companies_pan_uidx")
      .on(t.pan)
      .where(sql`${t.pan} IS NOT NULL`),
    index("companies_status_created_idx").on(t.status, t.createdAt, t.id),
    check(
      "companies_status_chk",
      sql`${t.status} IN ('draft', 'pending', 'approved', 'rejected', 'suspended')`
    ),
    check(
      "companies_reg_id_type_chk",
      sql`${t.regIdType} IS NULL OR ${t.regIdType} IN ('gstin', 'cin', 'udyam')`
    ),
    check("companies_step_chk", sql`${t.onboardingStep} BETWEEN 1 AND 5`)
  ]
);

export const companyMembers = pgTable(
  "company_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("staff"),
    permissions: text("permissions")
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("company_members_company_user_uidx").on(t.companyId, t.userId),
    index("company_members_user_idx").on(t.userId),
    check("company_members_role_chk", sql`${t.role} IN ('owner', 'staff')`),
    check("company_members_status_chk", sql`${t.status} IN ('invited', 'active', 'removed')`)
  ]
);

export const companyDocuments = pgTable(
  "company_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    docType: text("doc_type").notNull(),
    storageKey: text("storage_key").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex("company_documents_key_uidx").on(t.storageKey),
    index("company_documents_company_idx").on(t.companyId),
    check(
      "company_documents_type_chk",
      sql`${t.docType} IN ('pan', 'gst_cert', 'cin_cert', 'udyam_cert', 'bank_proof')`
    ),
    check("company_documents_size_chk", sql`${t.sizeBytes} > 0`)
  ]
);
