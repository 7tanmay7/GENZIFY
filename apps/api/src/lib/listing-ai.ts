export interface AiListingSuggestion {
  suggestedDescription: string;
  riskFlags: string[];
  provider: string;
  humanApprovalRequired: true;
}

const RISKY_TERMS = ["guaranteed cure", "100% miracle", "counterfeit", "replica", "fake brand"];

/**
 * Single seam for AI listing assistance (description polish & risk pre-check).
 * Plugs into Gemini API when GEMINI_API_KEY is configured; never approves a listing.
 */
export async function analyzeListingDraft(input: {
  title: string;
  description: string;
  brand: string;
}): Promise<AiListingSuggestion> {
  const haystack = `${input.title} ${input.description}`.toLowerCase();
  const riskFlags = RISKY_TERMS.filter((term) => haystack.includes(term)).map(
    (term) => `Contains flagged claim: "${term}"`
  );

  return {
    suggestedDescription: `${input.brand} ${input.title}. ${input.description.trim()}`,
    riskFlags,
    provider: "rule_stub",
    humanApprovalRequired: true
  };
}
