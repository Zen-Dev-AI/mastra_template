import type { Classification } from '@repo/contracts/mastra';
import { fastembed } from '@mastra/fastembed';
import { MDocument } from '@mastra/rag';

/**
 * Shared RAG settings. The ingestion workflow writes with them and the
 * docs agent's query tool reads with them, so they must never drift apart.
 */

/** Registry key of the PgVector store on the Mastra instance. */
export const VECTOR_STORE_NAME = 'pgVector';

/** The Postgres schema Mastra owns (storage, memory and vectors). */
export const MASTRA_SCHEMA = 'mastra';

/** pgvector table holding the page chunks. */
export const DOCS_INDEX = 'docs_chunks';

/**
 * Key of the docs search tool on the docs assistant. Tool calls are recorded
 * under this name, which the eval scorers use to find retrieved passages.
 */
export const SEARCH_DOCS_TOOL_KEY = 'searchDocsTool';

/** Key of the docs assistant's page-listing tool (staff only). */
export const LIST_DOCS_PAGES_TOOL_KEY = 'listDocsPagesTool';

/**
 * Local embedding model (BAAI bge-small-en-v1.5 via ONNX). Runs on the CPU,
 * needs no API key, and downloads its weights (~130 MB) once to
 * ~/.cache/mastra/fastembed-models on first use.
 */
export const embedder = fastembed;

/** Output size of bge-small-en-v1.5; the index column must match it. */
export const EMBEDDING_DIMENSION = 384;

// Retrieval. The vector query returns CANDIDATE_TOP_K chunks above
// MIN_SIMILARITY; the reranker re-scores only those candidates (it never
// searches) and the top RESULT_TOP_K reach the model.

/** Chunks the vector query returns for the reranker to re-score. */
export const CANDIDATE_TOP_K = 10;

/** Chunks the search tool returns to the model. */
export const RESULT_TOP_K = 5;

/** Cosine similarity below which a bge-small match is noise. */
export const MIN_SIMILARITY = 0.5;

/**
 * Reranker: one small-model relevance call per candidate (in parallel),
 * blended with the vector score and the original rank. Weights add up to 1.
 */
export const RERANK = {
  modelId: 'anthropic/claude-haiku-5-5',
  weights: { semantic: 0.5, vector: 0.3, position: 0.2 },
} as const;

/**
 * Metadata fields stored on every chunk, usable as filters together with
 * the vector search (hybrid queries).
 */
export const FILTERABLE_FIELDS = [
  'url',
  'topic',
  'section',
  'classification',
] as const;

/** Where a page sits on its site: "docs", "reference" or "other". */
export type PageSection = 'docs' | 'reference' | 'other';

/**
 * Topic and section of a page from its URL path, e.g.
 * https://mastra.ai/docs/workflows/overview → section "docs", topic
 * "workflows". Pages outside /docs or /reference get section "other" and
 * the first path segment (or "general") as topic.
 */
export function pageFacets(url: string): {
  section: PageSection;
  topic: string;
} {
  const segments = new URL(url).pathname
    .split('/')
    .map((segment) => segment.trim().toLowerCase())
    .filter(Boolean);
  const [first, second] = segments;
  if ((first === 'docs' || first === 'reference') && second) {
    return { section: first, topic: second };
  }
  return { section: 'other', topic: first ?? 'general' };
}

// bge-small reads at most 512 tokens. ~1,000 characters is ~250 tokens,
// which leaves room and keeps each chunk about one idea.
const CHUNK_MAX_CHARS = 1_000;
const CHUNK_OVERLAP_CHARS = 150;

export interface PageToChunk {
  url: string;
  title: string | null;
  text: string;
  classification: Classification;
}

export interface PageChunk {
  text: string;
  metadata: {
    text: string;
    url: string;
    title: string | null;
    chunkIndex: number;
    section: PageSection;
    topic: string;
    classification: Classification;
  };
}

/**
 * Splits a page into overlapping chunks. The chunk text is also stored in the
 * metadata because PgVector returns metadata, not documents, from a query.
 */
export async function chunkPage(page: PageToChunk): Promise<PageChunk[]> {
  const chunks = await MDocument.fromText(page.text).chunk({
    strategy: 'recursive',
    maxSize: CHUNK_MAX_CHARS,
    overlap: CHUNK_OVERLAP_CHARS,
  });

  const facets = pageFacets(page.url);
  return chunks
    .map((chunk) => chunk.text.trim())
    .filter((text) => text.length > 0)
    .map((text, chunkIndex) => ({
      text,
      metadata: {
        text,
        url: page.url,
        title: page.title,
        chunkIndex,
        ...facets,
        classification: page.classification,
      },
    }));
}

/** Embeds texts in batches the model accepts. */
export async function embedTexts(values: string[]): Promise<number[][]> {
  const batchSize = (await embedder.maxEmbeddingsPerCall) ?? 64;
  const embeddings: number[][] = [];
  for (let start = 0; start < values.length; start += batchSize) {
    const result = await embedder.doEmbed({
      values: values.slice(start, start + batchSize),
    });
    embeddings.push(...result.embeddings);
  }
  return embeddings;
}
