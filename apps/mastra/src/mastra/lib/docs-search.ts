import type { TracingContext } from '@mastra/core/observability';
import type { RelevanceScoreProvider } from '@mastra/core/relevance';
import type { QueryResult } from '@mastra/core/vector';
import type { PgVector } from '@mastra/pg';
import { rerankWithScorer } from '@mastra/rag';
import {
  CANDIDATE_TOP_K,
  DOCS_INDEX,
  embedTexts,
  MIN_SIMILARITY,
  RERANK,
  RESULT_TOP_K,
} from './rag';
import { createRelevanceScorer } from './relevance-scorer';
import { chooseModel } from './load-test-model';

/** What the model may narrow a search by (all optional). */
export interface DocsSearchInput {
  queryText: string;
  /** Topic from the URL path, e.g. "workflows". */
  topic?: string;
  section?: 'docs' | 'reference';
}

/** A pgvector metadata filter (MongoDB-style operators). */
export type DocsFilter = NonNullable<
  Parameters<PgVector['query']>[0]['filter']
>;

export interface Passage {
  text: string;
  url: string;
  title: string | null;
  topic: string | null;
  section: string | null;
  /**
   * The page's classification, as stored on the chunk. Returned so memory
   * can tell, later, which role may see what this search found.
   */
  classification: string | null;
  /** Vector similarity, or the blended rerank score when reranked. */
  score: number;
}

export interface DocsSearchDeps {
  vectorStore: Pick<PgVector, 'query'>;
  embed: (text: string) => Promise<number[]>;
  /** Re-scores the candidates; null searches by vector similarity only. */
  scorer: RelevanceScoreProvider | null;
}

/**
 * The metadata filter for a search: the model's optional topic/section,
 * AND-ed with an access filter the caller enforces (feature: governance).
 * The access filter is always kept, whatever the model asks for.
 */
export function buildDocsFilter(
  input: Pick<DocsSearchInput, 'topic' | 'section'>,
  accessFilter?: DocsFilter,
): DocsFilter | undefined {
  const clauses: DocsFilter[] = [];
  if (input.topic) {
    clauses.push({ topic: input.topic.trim().toLowerCase() });
  }
  if (input.section) {
    clauses.push({ section: input.section });
  }
  if (accessFilter) {
    clauses.push(accessFilter);
  }
  if (clauses.length === 0) {
    return undefined;
  }
  return clauses.length === 1 ? clauses[0] : ({ $and: clauses } as DocsFilter);
}

function toPassage(result: QueryResult, score: number): Passage | null {
  const metadata = result.metadata ?? {};
  const text = metadata.text;
  const url = metadata.url;
  if (typeof text !== 'string' || typeof url !== 'string') {
    return null;
  }
  const str = (value: unknown) => (typeof value === 'string' ? value : null);
  return {
    text,
    url,
    title: str(metadata.title),
    topic: str(metadata.topic),
    section: str(metadata.section),
    classification: str(metadata.classification),
    score,
  };
}

/**
 * Hybrid search over the docs index: vector similarity within the metadata
 * filter, then (optionally) a rerank of those candidates only. Errors are
 * thrown, not swallowed, so a failing search shows up as a tool error.
 */
export async function searchDocs(
  input: DocsSearchInput,
  deps: DocsSearchDeps,
  options: { accessFilter?: DocsFilter; topK?: number } = {},
): Promise<{ relevantContext: Passage[] }> {
  const topK = options.topK ?? RESULT_TOP_K;
  const candidates = await deps.vectorStore.query({
    indexName: DOCS_INDEX,
    queryVector: await deps.embed(input.queryText),
    topK: deps.scorer ? Math.max(CANDIDATE_TOP_K, topK) : topK,
    filter: buildDocsFilter(input, options.accessFilter),
    minScore: MIN_SIMILARITY,
  });

  if (!deps.scorer || candidates.length === 0) {
    return {
      relevantContext: candidates
        .slice(0, topK)
        .map((result) => toPassage(result, result.score))
        .filter((passage): passage is Passage => passage !== null),
    };
  }

  const reranked = await rerankWithScorer({
    results: candidates,
    query: input.queryText,
    scorer: deps.scorer,
    options: { weights: { ...RERANK.weights }, topK },
  });
  return {
    relevantContext: reranked
      .map(({ result, score }) => toPassage(result, score))
      .filter((passage): passage is Passage => passage !== null),
  };
}

/** Embeds one query with the shared embedder. */
export async function embedQuery(text: string): Promise<number[]> {
  const [embedding] = await embedTexts([text]);
  if (!embedding) {
    throw new Error('The embedder returned no vector for the query.');
  }
  return embedding;
}

/**
 * The production reranker: structured relevance scores from RERANK.modelId,
 * traced under `tracingContext` when there is one.
 */
export function createReranker(
  tracingContext?: TracingContext,
): RelevanceScoreProvider {
  return createRelevanceScorer(chooseModel(RERANK.modelId), tracingContext);
}
