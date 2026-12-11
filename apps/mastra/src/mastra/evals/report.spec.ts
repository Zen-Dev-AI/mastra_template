import { describe, expect, it } from 'vitest';
import { formatEvalReport } from './report';

describe('formatEvalReport', () => {
  it('lists gates, judges, skipped runs and weak items', () => {
    const report = formatEvalReport(
      {
        verdict: 'scored',
        scores: {},
        summary: {
          totalItems: 3,
          notScorable: { 'docs-cites-expected-source': 1 },
        },
        gateResults: [{ id: 'searched', passed: true, score: 1 }],
        thresholdResults: [
          {
            id: 'grounding',
            passed: false,
            averageScore: 0.5,
            threshold: 0.8,
          },
          {
            id: 'range',
            passed: true,
            averageScore: 0.5,
            threshold: { min: 0.2, max: 0.9 },
          },
        ],
      },
      [
        {
          id: 'item-a',
          question: 'q',
          answer: 'a',
          scores: { grounding: 0.5, relevancy: 1, skipped: null },
        },
        { id: 'item-b', question: 'q', answer: 'a', scores: { grounding: 1 } },
      ],
    );

    expect(report).toContain('Verdict: scored (3 items)');
    expect(report).toContain('PASS  searched  1.00');
    expect(report).toContain('FAIL  grounding  0.50 (needs >= 0.8)');
    expect(report).toContain('(needs >= 0.2 and <= 0.9)');
    expect(report).toContain('docs-cites-expected-source: 1');
    expect(report).toContain('item-a: grounding=0.5');
    expect(report).not.toContain('item-b');
  });
});
