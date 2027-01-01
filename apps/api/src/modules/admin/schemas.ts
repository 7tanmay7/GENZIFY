import { z } from "zod";

export const adminProductDecisionSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    publishImmediately: z.boolean().default(true),
    reason: z.string().trim().min(5).max(500).optional()
  })
  .superRefine((data, ctx) => {
    if (data.decision === "reject" && !data.reason) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "A reason is required when rejecting a product or revision"
      });
    }
  });

export const adminUserStatusSchema = z.object({
  status: z.enum(["active", "suspended"])
});

export type AdminProductDecisionInput = z.infer<typeof adminProductDecisionSchema>;
