import { createHmac, randomBytes } from "node:crypto";
import { safeEqualStrings } from "./crypto.js";

export interface RazorpayOrderResult {
  providerOrderId: string;
  amountPaise: number;
  currency: "INR";
}

export interface RazorpayAdapter {
  createOrder: (input: {
    amountPaise: number;
    receipt: string;
  }) => Promise<RazorpayOrderResult>;
}

export function createTestRazorpayAdapter(): RazorpayAdapter {
  return {
    createOrder: async (input) => ({
      providerOrderId: `order_test_${randomBytes(8).toString("hex")}`,
      amountPaise: input.amountPaise,
      currency: "INR"
    })
  };
}

export function verifyRazorpayPaymentSignature(input: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  const expected = createHmac("sha256", input.keySecret)
    .update(`${input.orderId}|${input.paymentId}`, "utf8")
    .digest("hex");
  return safeEqualStrings(expected, input.signature);
}

export function verifyRazorpayWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  webhookSecret: string
): boolean {
  if (!signatureHeader) return false;
  const expected = createHmac("sha256", webhookSecret).update(rawBody, "utf8").digest("hex");
  return safeEqualStrings(expected, signatureHeader);
}
