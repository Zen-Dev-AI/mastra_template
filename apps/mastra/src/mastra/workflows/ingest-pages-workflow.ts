import { createStep, createWorkflow } from '@mastra/core/workflows';
import { PgVector } from '@mastra/pg';
import { z } from 'zod';
import {
  chunkPage,
  DOCS_INDEX,
  EMBEDDING_DIMENSION,
  embedTexts,
  VECTOR_STORE_NAME,
} from '../lib/rag';
import { fetchPage, pageSchema } from './page-summary-workflow';

const ingestInputSchema = z.object({
  urls: z
    .array(z.url({ protocol: /^https?$/ }))
    .min(1)
    .max(20),
});

const ingestResultSchema = z.object({
  indexName: z.string(),
  totalChunks: z.number(),
  pages: z.array(
    z.object({
      url: z.string(),
      title: z.string().nullable(),
      chunks: z.number(),
    }),
  ),
});

/**
 * Chunks each page, embeds the chunks locally and writes them to pgvector.
 * Re-ingesting a URL replaces its old chunks, so the index never holds stale
 * or duplicate text for a page.
 */
export const indexPages = createStep({
  id: 'index-pages',
  description: 'Chunks, embeds and stores the fetched pages.',
  inputSchema: z.array(pageSchema),
  outputSchema: ingestResultSchema,
  execute: async ({ inputData, mastra }) => {
    const vectorStore = mastra.getVector(VECTOR_STORE_NAME);
    if (!(vectorStore instanceof PgVector)) {
      throw new Error(
        `Vector store "${VECTOR_STORE_NAME}" must be a PgVector.`,
      );
    }

    // Idempotent: creates the table and HNSW index on the first run only.
    // HNSW (unlike the default IVFFlat) keeps good recall on a small,
    // growing table. The btree index on url speeds up the replace below.
    await vectorStore.createIndex({
      indexName: DOCS_INDEX,
      dimension: EMBEDDING_DIMENSION,
      metric: 'cosine',
      indexConfig: { type: 'hnsw' },
      metadataIndexes: ['url'],
    });

    const pages = [];
    for (const page of inputData) {
      const chunks = await chunkPage(page);
      const embeddings = await embedTexts(chunks.map((chunk) => chunk.text));

      await vectorStore.upsert({
        indexName: DOCS_INDEX,
        vectors: embeddings,
        metadata: chunks.map((chunk) => chunk.metadata),
        // Removes this page's previous chunks in the same operation.
        deleteFilter: { url: page.url },
      });

      pages.push({ url: page.url, title: page.title, chunks: chunks.length });
    }

    return {
      indexName: DOCS_INDEX,
      totalChunks: pages.reduce((sum, page) => sum + page.chunks, 0),
      pages,
    };
  },
});

/**
 * RAG ingestion: fetch each URL (up to 3 at a time, reusing page-summary's
 * fetch step and its retries), then chunk, embed and store the text.
 */
export const ingestPagesWorkflow = createWorkflow({
  id: 'ingest-pages',
  description:
    'Fetches web pages and stores them as embedded chunks for the docs assistant.',
  inputSchema: ingestInputSchema,
  outputSchema: ingestResultSchema,
})
  .map(async ({ inputData }) => inputData.urls.map((url) => ({ url })))
  .foreach(fetchPage, { concurrency: 3 })
  .then(indexPages)
  .commit();
