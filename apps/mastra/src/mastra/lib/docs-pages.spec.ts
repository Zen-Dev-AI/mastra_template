import type { QueryResult } from '@mastra/core/vector';
import { describe, expect, it, vi } from 'vitest';
import type { DocsSearchDeps } from './docs-search';
import { listDocsPages, summarizePages } from './docs-pages';

const chunk = (
  url: string | undefined,
  extra: Record<string, unknown> = {},
): QueryResult => ({
  id: Math.random().toString(),
  score: 0,
  metadata: {
    url,
    title: 'T',
    topic: 'agents',
    section: 'docs',
    classification: 'public',
    ...extra,
  },
});

describe('summarizePages', () => {
  it('groups chunks by page, counts them and sorts by URL', () => {
    expect(
      summarizePages([
        chunk('https://b.test'),
        chunk('https://a.test'),
        chunk('https://b.test'),
        chunk(undefined),
      ]),
    ).toEqual([
      {
        url: 'https://a.test',
        title: 'T',
        topic: 'agents',
        section: 'docs',
        classification: 'public',
        chunks: 1,
      },
      {
        url: 'https://b.test',
        title: 'T',
        topic: 'agents',
        section: 'docs',
        classification: 'public',
        chunks: 2,
      },
    ]);
  });
});

describe('listDocsPages', () => {
  it('runs a metadata-only query with the access filter', async () => {
    const query = vi.fn(async (_params: object) => [chunk('https://a.test')]);
    const filter = { classification: { $in: ['public'] } };
    const pages = await listDocsPages(
      { query } as unknown as DocsSearchDeps['vectorStore'],
      filter,
    );
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ filter }));
    // No query vector: a metadata-only query.
    expect(query.mock.calls[0]?.[0]).not.toHaveProperty('queryVector');
    expect(pages).toHaveLength(1);
  });
});
