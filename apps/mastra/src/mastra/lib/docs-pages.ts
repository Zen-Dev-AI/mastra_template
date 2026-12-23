import type { QueryResult } from '@mastra/core/vector';
import {
  type Classification,
  ClassificationSchema,
} from '@repo/contracts/mastra';
import type { DocsFilter, DocsSearchDeps } from './docs-search';
import { DOCS_INDEX } from './rag';

/** Upper bound on chunks read to build the page list (one small index). */
export const PAGE_LIST_CHUNK_LIMIT = 5_000;

export interface IndexedPage {
  url: string;
  title: string | null;
  topic: string | null;
  section: string | null;
  classification: string | null;
  chunks: number;
}

/** What a page is classified as when nobody says otherwise. */
export const DEFAULT_CLASSIFICATION: Classification = 'public';

/** One entry per page, from its chunks, sorted by URL. */
export function summarizePages(chunks: QueryResult[]): IndexedPage[] {
  const pages = new Map<string, IndexedPage>();
  const str = (value: unknown) => (typeof value === 'string' ? value : null);
  for (const { metadata } of chunks) {
    const url = str(metadata?.url);
    if (!url) {
      continue;
    }
    const page = pages.get(url);
    if (page) {
      page.chunks += 1;
    } else {
      pages.set(url, {
        url,
        title: str(metadata?.title),
        topic: str(metadata?.topic),
        section: str(metadata?.section),
        classification: str(metadata?.classification),
        chunks: 1,
      });
    }
  }
  return [...pages.values()].sort((a, b) => a.url.localeCompare(b.url));
}

/**
 * The pages a role may see, from a metadata-only query (no embedding):
 * the access filter decides what is listed, exactly as in search.
 */
export async function listDocsPages(
  vectorStore: DocsSearchDeps['vectorStore'],
  accessFilter: DocsFilter,
): Promise<IndexedPage[]> {
  const chunks = await vectorStore.query({
    indexName: DOCS_INDEX,
    filter: accessFilter,
    topK: PAGE_LIST_CHUNK_LIMIT,
  });
  return summarizePages(chunks);
}

/**
 * The classification to store a page with. An explicit one wins. Otherwise a
 * page already in the index keeps the one it has, so adding an internal page
 * again to refresh its text can't make it public. If its chunks disagree, the
 * most restricted one wins.
 */
export async function classificationFor(
  vectorStore: DocsSearchDeps['vectorStore'],
  url: string,
  requested?: Classification,
): Promise<Classification> {
  if (requested) {
    return requested;
  }
  const chunks = await vectorStore.query({
    indexName: DOCS_INDEX,
    filter: { url },
    topK: PAGE_LIST_CHUNK_LIMIT,
  });
  const stored = new Set(chunks.map((chunk) => chunk.metadata?.classification));
  return (
    ClassificationSchema.options.filter((level) => stored.has(level)).at(-1) ??
    DEFAULT_CLASSIFICATION
  );
}
