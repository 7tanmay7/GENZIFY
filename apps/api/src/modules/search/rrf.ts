/**
 * Reciprocal Rank Fusion merges ranked ID lists from multiple retrievers
 * (full-text search, trigram fuzzy match, and pgvector embeddings).
 */
export function mergeWithRrf(rankedLists: string[][], k = 60): Array<{ id: string; score: number }> {
  const scores = new Map<string, number>();

  for (const list of rankedLists) {
    for (let rank = 0; rank < list.length; rank++) {
      const id = list[rank];
      if (!id) continue;
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1));
    }
  }

  return [...scores.entries()]
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
