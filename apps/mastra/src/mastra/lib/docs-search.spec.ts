import type { QueryResult } from '@mastra/core/vector';
import { describe, expect, it, vi } from 'vitest';
import {
  buildDocsFilter,
  type DocsSearchDeps,
  searchDocs,
} from './docs-search';
import { CANDIDATE_TOP_K, MIN_SIMILARITY, RESULT_TOP_K } from './rag';

const chunk = (id: string, url: string, score: number): QueryResult => ({
  id,
  score,
  metadata: {
    text: `text ${id}`,
    url,
    title: null,
    topic: 'workflows',
    section: 'docs',
  },
});

describe('buildDocsFilter', () => {
  it('is undefined with nothing to filter on', () => {
    expect(buildDocsFilter({})).toBeUndefined();
  });

  it('uses a single clause as is and normalises the topic', () => {
    expect(buildDocsFilter({ topic: ' Workflows ' })).toEqual({
      topic: 'workflows',
    });
  });

  it('ANDs the model filters with the access filter, which always stays', () => {
    const access = { classification: { $in: ['public'] } };
    expect(buildDocsFilter({ section: 'docs' }, access)).toEqual({
      $and: [{ section: 'docs' }, access],
    });
    expect(buildDocsFilter({}, access)).toEqual(access);
  });
});

describe('searchDocs', () => {
  const deps = (results: QueryResult[], scorer: DocsSearchDeps['scorer']) => {
    const query = vi.fn(async () => results);
    return {
      query,
      deps: {
        vectorStore: { query } as unknown as DocsSearchDeps['vectorStore'],
        embed: vi.fn(async () => [0.1, 0.2]),
        scorer,
      } satisfies DocsSearchDeps,
    };
  };

  it('without a reranker, asks for RESULT_TOP_K above the similarity floor', async () => {
    const { query, deps: d } = deps(
      [chunk('a', 'https://x.test/a', 0.9)],
      null,
    );
    const { relevantContext } = await searchDocs(
      { queryText: 'parallel steps', topic: 'workflows' },
      d,
    );
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({
        topK: RESULT_TOP_K,
        filter: { topic: 'workflows' },
        minScore: MIN_SIMILARITY,
        queryVector: [0.1, 0.2],
      }),
    );
    expect(relevantContext).toEqual([
      expect.objectContaining({
        text: 'text a',
        url: 'https://x.test/a',
        score: 0.9,
      }),
    ]);
  });

  it('reranks only the candidates the vector query returned', async () => {
    const candidates = Array.from({ length: 8 }, (_, i) =>
      chunk(`c${i}`, `https://x.test/${i}`, 0.9 - i * 0.01),
    );
    // The scorer prefers the last candidate.
    const getRelevanceScore = vi.fn(async (_q: string, text: string) =>
      text === 'text c7' ? 1 : 0,
    );
    const { query, deps: d } = deps(candidates, { getRelevanceScore });

    const { relevantContext } = await searchDocs({ queryText: 'q' }, d);

    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ topK: CANDIDATE_TOP_K }),
    );
    expect(getRelevanceScore).toHaveBeenCalledTimes(candidates.length);
    expect(relevantContext).toHaveLength(RESULT_TOP_K);
    expect(relevantContext[0]?.url).toBe('https://x.test/7');
  });

  it('skips chunks without text or url, and the reranker when nothing matched', async () => {
    const getRelevanceScore = vi.fn(async () => 1);
    const empty = deps([], { getRelevanceScore });
    expect(
      (await searchDocs({ queryText: 'q' }, empty.deps)).relevantContext,
    ).toEqual([]);
    expect(getRelevanceScore).not.toHaveBeenCalled();

    const broken = deps(
      [{ id: 'x', score: 0.9, metadata: { url: 'u' } }],
      null,
    );
    expect(
      (await searchDocs({ queryText: 'q' }, broken.deps)).relevantContext,
    ).toEqual([]);
  });
});
