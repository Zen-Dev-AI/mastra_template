import { describe, expect, it } from 'vitest';
import { rankOf, scoreRetrieval } from './retrieval';

describe('rankOf', () => {
  it('finds the 1-based rank within the first k', () => {
    expect(rankOf('b', ['a', 'b', 'c'], 3)).toBe(2);
    expect(rankOf('c', ['a', 'b', 'c'], 2)).toBeNull();
    expect(rankOf('z', [], 5)).toBeNull();
  });
});

describe('scoreRetrieval', () => {
  it('computes hit rate, MRR and misses', () => {
    const scores = scoreRetrieval(
      [
        { id: 'one', expectedUrl: 'a', retrievedUrls: ['a', 'b'] },
        { id: 'two', expectedUrl: 'a', retrievedUrls: ['b', 'a'] },
        { id: 'three', expectedUrl: 'a', retrievedUrls: ['b', 'c'] },
        { id: 'four', expectedUrl: 'a', retrievedUrls: ['b', 'c', 'a'] },
      ],
      2,
    );
    expect(scores).toEqual({
      cases: 4,
      hitRate: 0.5,
      mrr: (1 + 0.5) / 4,
      misses: ['three', 'four'],
    });
  });

  it('scores an empty set as 0', () => {
    expect(scoreRetrieval([], 5)).toMatchObject({ hitRate: 0, mrr: 0 });
  });
});
