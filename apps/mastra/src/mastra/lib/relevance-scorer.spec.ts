import { describe, expect, it, vi } from 'vitest';
import { relevancePrompt, StructuredRelevanceScorer } from './relevance-scorer';

describe('StructuredRelevanceScorer', () => {
  it('returns the model score, clamped to 0..1', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({ score: 0.85 })
      .mockResolvedValueOnce({ score: 1.4 })
      .mockResolvedValueOnce({ score: -0.2 });
    const scorer = new StructuredRelevanceScorer(request);

    expect(await scorer.getRelevanceScore('q', 'a')).toBe(0.85);
    expect(await scorer.getRelevanceScore('q', 'b')).toBe(1);
    expect(await scorer.getRelevanceScore('q', 'c')).toBe(0);
    expect(request).toHaveBeenCalledWith(relevancePrompt('q', 'a'));
  });

  it('fences the passage off from the query', () => {
    expect(relevancePrompt('how?', 'text')).toBe(
      'Query:\nhow?\n\nPassage:\n<passage>\ntext\n</passage>',
    );
  });
});
