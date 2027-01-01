import { z } from "zod";
import { isValidPincode } from "@genzify/shared";

export const addCartItemSchema = z.object({
  variantId: z.uuid(),
  qty: z.number().int().min(1).max(50).default(1)
});

export const updateCartItemSchema = z.object({
  qty: z.number().int().min(1).max(50)
});

export const addressSchema = z.object({
  label: z.string().trim().min(1).max(40),
  recipientName: z.string().trim().min(2).max(120),
  phone: z.string().trim().regex(/^[6-9][0-9]{9}$/, "Enter a valid 10-digit Indian mobile number"),
  line1: z.string().trim().min(4).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  pincode: z.string().trim().refine(isValidPincode, "Invalid pincode"),
  isDefault: z.boolean().default(false)
});

export const createOrderSchema = z.object({
  addressId: z.uuid()
});

export const verifyPaymentSchema = z.object({
  orderId: z.uuid(),
  providerOrderId: z.string().min(4).max(120),
  providerPaymentId: z.string().min(4).max(120),
  signature: z.string().min(16).max(256)
});

export const returnRequestSchema = z.object({
  reason: z.string().trim().min(5).max(500)
});

export const sellerOrderStatusSchema = z.object({
  status: z.enum(["confirmed", "packed", "shipped", "delivered", "cancelled"]),
  trackingRef: z.string().trim().max(120).optional()
});

export const createReviewSchema = z.object({
  orderItemId: z.uuid(),
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(120).optional(),
  body: z.string().trim().max(2000).optional()
});

export const markNotificationsReadSchema = z.object({
  ids: z.array(z.uuid()).max(100).optional()
});
