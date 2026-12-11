import { fastembed } from '@mastra/fastembed';
import { MDocument } from '@mastra/rag';

/**
 * Shared RAG settings. The ingestion workflow writes with them and the
 * docs agent's query tool reads with them, so they must never drift apart.
 */

/** Registry key of the PgVector store on the Mastra instance. */
export const VECTOR_STORE_NAME = 'pgVector';

/** pgvector table holding the page chunks. */
export const DOCS_INDEX = 'docs_chunks';

/**
 * Key of the docs search tool on the docs assistant. Tool calls are recorded
 * under this name, which the eval scorers use to find retrieved passages.
 */
export const SEARCH_DOCS_TOOL_KEY = 'searchDocsTool';

/**
 * Local embedding model (BAAI bge-small-en-v1.5 via ONNX). Runs on the CPU,
 * needs no API key, and downloads its weights (~130 MB) once to
 * ~/.cache/mastra/fastembed-models on first use.
 */
export const embedder = fastembed;

/** Output size of bge-small-en-v1.5; the index column must match it. */
export const EMBEDDING_DIMENSION = 384;

// bge-small reads at most 512 tokens. ~1,000 characters is ~250 tokens,
// which leaves room and keeps each chunk about one idea.
const CHUNK_MAX_CHARS = 1_000;
const CHUNK_OVERLAP_CHARS = 150;

export interface PageToChunk {
  url: string;
  title: string | null;
  text: string;
}

export interface PageChunk {
  text: string;
  metadata: {
    text: string;
    url: string;
    title: string | null;
    chunkIndex: number;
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

  return chunks
    .map((chunk) => chunk.text.trim())
    .filter((text) => text.length > 0)
    .map((text, chunkIndex) => ({
      text,
      metadata: { text, url: page.url, title: page.title, chunkIndex },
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
