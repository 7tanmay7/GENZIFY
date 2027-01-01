import { createHash } from "node:crypto";

export function buildProductEmbeddingText(product: {
  title: string;
  brand: string;
  description: string;
  categoryName?: string;
}): string {
  return [
    `Title: ${product.title}`,
    `Brand: ${product.brand}`,
    product.categoryName ? `Category: ${product.categoryName}` : "",
    `Description: ${product.description}`
  ]
    .filter(Boolean)
    .join("\n");
}

export function computeContentHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function chunkFaqText(body: string, maxChars = 600): string[] {
  const clean = body.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = "";

  for (const para of paragraphs) {
    if (!current) {
      current = para;
    } else if (current.length + 2 + para.length <= maxChars) {
      current = `${current}\n\n${para}`;
    } else {
      chunks.push(current);
      current = para;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export interface SimilarCandidate {
  id: string;
  slug: string;
  title: string;
  brand: string;
  categoryId: string;
  minPricePaise: number;
  hasInStock: boolean;
  ratingAvg: string;
  vectorScore?: number;
}

/**
 * Re-ranks live, in-stock similar candidates by category match, price proximity,
 * and rating so buyers see genuinely relevant alternatives.
 */
export function reRankSimilarProducts(
  target: { id: string; categoryId: string; minPricePaise: number },
  candidates: SimilarCandidate[],
  limit = 10
): SimilarCandidate[] {
  return candidates
    .filter((c) => c.id !== target.id && c.hasInStock)
    .map((c) => {
      const base = c.vectorScore ?? 0.5;
      const categoryBoost = c.categoryId === target.categoryId ? 0.3 : 0;
      const priceDiffRatio =
        target.minPricePaise > 0
          ? Math.abs(c.minPricePaise - target.minPricePaise) / target.minPricePaise
          : 1;
      const priceBoost = priceDiffRatio <= 0.35 ? 0.2 : priceDiffRatio <= 0.6 ? 0.1 : 0;
      const ratingBoost = (Number(c.ratingAvg) / 5) * 0.1;
      return { candidate: c, score: base + categoryBoost + priceBoost + ratingBoost };
    })
    .sort((a, b) => b.score - a.score || (a.candidate.id < b.candidate.id ? -1 : 1))
    .slice(0, limit)
    .map((x) => x.candidate);
}
