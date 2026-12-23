import type { QueryResult } from '@mastra/core/vector';
import { describe, expect, it, vi } from 'vitest';
import type { DocsSearchDeps } from './docs-search';
import { classificationFor, listDocsPages, summarizePages } from './docs-pages';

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

describe('classificationFor', () => {
  const URL = 'https://a.test';
  const storeWith = (...classifications: unknown[]) => {
    const query = vi.fn(async (_params: object) =>
      classifications.map((classification) => chunk(URL, { classification })),
    );
    return {
      query,
      store: { query } as unknown as DocsSearchDeps['vectorStore'],
    };
  };

  it('makes a new page public', async () => {
    const { store } = storeWith();
    expect(await classificationFor(store, URL)).toBe('public');
  });

  it.each(['public', 'internal', 'confidential'] as const)(
    'keeps %s when the page is added again without a classification',
    async (stored) => {
      const { query, store } = storeWith(stored, stored);
      expect(await classificationFor(store, URL)).toBe(stored);
      // Only this page's chunks count.
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({ filter: { url: URL } }),
      );
    },
  );

  it('uses an explicit classification, also to lower it', async () => {
    const { store } = storeWith('confidential');
    expect(await classificationFor(store, URL, 'public')).toBe('public');
  });

  it('takes the most restricted one when chunks disagree', async () => {
    const { store } = storeWith('internal', 'confidential', 'public');
    expect(await classificationFor(store, URL)).toBe('confidential');
  });

  it('ignores missing and unknown values', async () => {
    const { store } = storeWith(undefined, 'secret-ish');
    expect(await classificationFor(store, URL)).toBe('public');
  });
});
