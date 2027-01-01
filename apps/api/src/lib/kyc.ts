export interface KycCheckInput {
  legalName: string;
  regIdType: "gstin" | "cin" | "udyam";
  regIdValue: string;
  pan: string;
}

export interface KycCheckResult {
  provider: string;
  status: "manual_review_required" | "verified" | "failed";
  referenceId: string | null;
  note: string;
}

/**
 * Single boundary for company identity verification.
 * Format checks only prevent typos and duplicates; real-world verification
 * plugs into this function when a licensed KYC provider is connected.
 */
export async function verifyCompanyIdentity(input: KycCheckInput): Promise<KycCheckResult> {
  return {
    provider: "manual_stub",
    status: "manual_review_required",
    referenceId: null,
    note: `Queued ${input.regIdType.toUpperCase()} (${input.regIdValue}) for human admin review`
  };
}
