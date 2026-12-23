import { createStep, createWorkflow } from '@mastra/core/workflows';
import { PgVector } from '@mastra/pg';
import {
  IngestPagesInputSchema,
  IngestPagesResultSchema,
} from '@repo/contracts/mastra';
import { z } from 'zod';
import { classificationFor } from '../lib/docs-pages';
import {
  chunkPage,
  DOCS_INDEX,
  EMBEDDING_DIMENSION,
  embedTexts,
  FILTERABLE_FIELDS,
  VECTOR_STORE_NAME,
} from '../lib/rag';
import { fetchPage, pageSchema } from './page-summary-workflow';

/**
 * Chunks each page, embeds the chunks locally and writes them to pgvector.
 * Re-ingesting a URL replaces its old chunks, so the index never holds stale
 * or duplicate text for a page.
 */
export const indexPages = createStep({
  id: 'index-pages',
  description: 'Chunks, embeds and stores the fetched pages.',
  inputSchema: z.array(pageSchema),
  outputSchema: IngestPagesResultSchema,
  execute: async (params) => {
    const { inputData, mastra } = params;
    // The classification applies to the whole request; the pages arrive
    // here from the foreach, so it is read from the workflow input.
    const { classification: requested } = IngestPagesInputSchema.parse(
      params.getInitData(),
    );
    const vectorStore = mastra.getVector(VECTOR_STORE_NAME);
    if (!(vectorStore instanceof PgVector)) {
      throw new Error(
        `Vector store "${VECTOR_STORE_NAME}" must be a PgVector.`,
      );
    }

    // Idempotent: creates the table and HNSW index on the first run only.
    // HNSW (unlike the default IVFFlat) keeps good recall on a small,
    // growing table. Btree indexes on the filterable fields speed up
    // filtered searches and the replace below.
    await vectorStore.createIndex({
      indexName: DOCS_INDEX,
      dimension: EMBEDDING_DIMENSION,
      metric: 'cosine',
      indexConfig: { type: 'hnsw' },
      metadataIndexes: [...FILTERABLE_FIELDS],
    });

    const pages = [];
    for (const page of inputData) {
      const classification = await classificationFor(
        vectorStore,
        page.url,
        requested,
      );
      const chunks = await chunkPage({ ...page, classification });
      const embeddings = await embedTexts(chunks.map((chunk) => chunk.text));

      await vectorStore.upsert({
        indexName: DOCS_INDEX,
        vectors: embeddings,
        metadata: chunks.map((chunk) => chunk.metadata),
        // Removes this page's previous chunks in the same operation.
        deleteFilter: { url: page.url },
      });

      pages.push({
        url: page.url,
        title: page.title,
        chunks: chunks.length,
        classification,
      });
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
  inputSchema: IngestPagesInputSchema,
  outputSchema: IngestPagesResultSchema,
})
  .map(async ({ inputData }) => inputData.urls.map((url) => ({ url })))
  .foreach(fetchPage, { concurrency: 3 })
  .then(indexPages)
  .commit();
