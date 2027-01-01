export interface SynonymEntry {
  term: string;
  canonicalTerms: string[];
  lang: "en" | "hi" | "hinglish";
}

export const DEFAULT_HINGLISH_SYNONYMS: SynonymEntry[] = [
  { term: "doodh", canonicalTerms: ["milk", "dairy"], lang: "hinglish" },
  { term: "dudh", canonicalTerms: ["milk", "dairy"], lang: "hinglish" },
  { term: "atta", canonicalTerms: ["wheat flour", "flour"], lang: "hinglish" },
  { term: "aata", canonicalTerms: ["wheat flour", "flour"], lang: "hinglish" },
  { term: "chawal", canonicalTerms: ["rice", "basmati"], lang: "hinglish" },
  { term: "dal", canonicalTerms: ["lentils", "pulses"], lang: "hinglish" },
  { term: "daal", canonicalTerms: ["lentils", "pulses"], lang: "hinglish" },
  { term: "tel", canonicalTerms: ["oil", "cooking oil"], lang: "hinglish" },
  { term: "chini", canonicalTerms: ["sugar"], lang: "hinglish" },
  { term: "namak", canonicalTerms: ["salt"], lang: "hinglish" },
  { term: "dahi", canonicalTerms: ["curd", "yogurt"], lang: "hinglish" },
  { term: "paneer", canonicalTerms: ["cottage cheese", "paneer"], lang: "hinglish" },
  { term: "sabzi", canonicalTerms: ["vegetables", "fresh produce"], lang: "hinglish" },
  { term: "chai", canonicalTerms: ["tea", "chai"], lang: "hinglish" },
  { term: "kapde", canonicalTerms: ["clothes", "apparel"], lang: "hinglish" },
  { term: "joota", canonicalTerms: ["shoes", "footwear"], lang: "hinglish" }
];

export function expandQueryWithSynonyms(
  rawQuery: string,
  synonyms: readonly SynonymEntry[]
): { normalized: string; expandedTerms: string[] } {
  const normalized = rawQuery.trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalized) {
    return { normalized: "", expandedTerms: [] };
  }

  const synonymMap = new Map<string, string[]>();
  for (const s of synonyms) {
    synonymMap.set(s.term.toLowerCase(), s.canonicalTerms);
  }

  const tokens = normalized.split(" ");
  const expanded = new Set<string>([normalized]);
  for (const token of tokens) {
    const mapped = synonymMap.get(token);
    if (mapped) {
      for (const term of mapped) {
        expanded.add(term.toLowerCase());
      }
    }
  }

  return { normalized, expandedTerms: [...expanded] };
}
