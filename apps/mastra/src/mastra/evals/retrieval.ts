/** One covered golden question and the URLs retrieval returned, in rank order. */
export interface RetrievalCase {
  id: string;
  expectedUrl: string;
  retrievedUrls: string[];
}

export interface RetrievalScores {
  cases: number;
  /** Share of questions whose expected page is in the top k. */
  hitRate: number;
  /** Mean reciprocal rank of the expected page (0 when missing). */
  mrr: number;
  /** Ids of the questions that missed, for the report. */
  misses: string[];
}

/** Minimum hit rate @ RESULT_TOP_K for the reranked search to pass the eval. */
export const RETRIEVAL_HIT_RATE_THRESHOLD = 0.8;

/** Rank (1-based) of the expected URL among the first k results, or null. */
export function rankOf(
  expectedUrl: string,
  retrievedUrls: string[],
  k: number,
): number | null {
  const index = retrievedUrls.slice(0, k).indexOf(expectedUrl);
  return index === -1 ? null : index + 1;
}

/** Hit rate and MRR @ k over the cases (an empty set scores 0). */
export function scoreRetrieval(
  cases: RetrievalCase[],
  k: number,
): RetrievalScores {
  let hits = 0;
  let reciprocalRanks = 0;
  const misses: string[] = [];
  for (const item of cases) {
    const rank = rankOf(item.expectedUrl, item.retrievedUrls, k);
    if (rank === null) {
      misses.push(item.id);
    } else {
      hits += 1;
      reciprocalRanks += 1 / rank;
    }
  }
  const total = cases.length;
  return {
    cases: total,
    hitRate: total === 0 ? 0 : hits / total,
    mrr: total === 0 ? 0 : reciprocalRanks / total,
    misses,
  };
}
