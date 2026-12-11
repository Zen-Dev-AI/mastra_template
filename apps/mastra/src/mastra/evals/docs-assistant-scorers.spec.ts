import {
  createAgentTestRun,
  createTestMessage,
} from '@mastra/evals/scorers/utils';
import { describe, expect, it, vi } from 'vitest';
import { SEARCH_DOCS_TOOL_KEY } from '../lib/rag';
import {
  citesExpectedSourceGate,
  citesUrl,
  createAnswerRelevancyScorer,
  createCoverageHandlingScorer,
  createGroundingScorer,
  retrievedPassages,
  searchedDocsGate,
} from './docs-assistant-scorers';

type JudgeModel = NonNullable<Parameters<typeof createGroundingScorer>[0]>;

/** A fake decision model that always picks `choice` and records its input. */
function fakeJudge(question: string, choice: string) {
  const doDecide = vi.fn(async () => ({
    answers: { [question]: { type: 'choice' as const, choice } },
    warnings: [],
  }));
  const model: JudgeModel = {
    specificationVersion: 'v4',
    provider: 'test',
    modelId: 'fake-judge',
    supportedQuestionTypes: ['choice', 'score', 'boolean'],
    doDecide,
  };
  return { model, doDecide };
}

const passages = {
  relevantContext: [
    { text: 'Use .parallel() to run steps at once.', url: 'https://a.test/x' },
  ],
};

function agentRun(options: { searched: boolean; answer: string }) {
  return createAgentTestRun({
    inputMessages: [
      createTestMessage({
        content: 'How do I run steps in parallel?',
        role: 'user',
      }),
    ],
    output: [
      createTestMessage({
        content: options.answer,
        role: 'assistant',
        toolInvocations: options.searched
          ? [
              {
                toolCallId: 'call-1',
                toolName: SEARCH_DOCS_TOOL_KEY,
                args: { queryText: 'parallel steps' },
                result: passages,
                state: 'result',
              },
            ]
          : [],
      }),
    ],
  });
}

describe('retrievedPassages', () => {
  it('returns the docs search results as text', () => {
    const run = agentRun({ searched: true, answer: 'Use .parallel().' });
    expect(retrievedPassages(run.output)).toContain('Use .parallel()');
  });

  it('is empty when the agent did not search', () => {
    const run = agentRun({ searched: false, answer: 'Use .parallel().' });
    expect(retrievedPassages(run.output)).toBe('');
  });
});

describe('citesUrl', () => {
  it('ignores a trailing slash and case', () => {
    expect(
      citesUrl('Source: https://Mastra.ai/docs/x/', 'https://mastra.ai/docs/x'),
    ).toBe(true);
  });

  it('is false when the URL is missing', () => {
    expect(citesUrl('No sources.', 'https://mastra.ai/docs/x')).toBe(false);
  });
});

describe('gates', () => {
  it('searchedDocsGate passes only when the search tool ran', async () => {
    const searched = await searchedDocsGate.run(
      agentRun({ searched: true, answer: 'x' }),
    );
    const skipped = await searchedDocsGate.run(
      agentRun({ searched: false, answer: 'x' }),
    );
    expect(searched.score).toBe(1);
    expect(skipped.score).toBe(0);
  });

  it('citesExpectedSourceGate checks the expected URL', async () => {
    const groundTruth = {
      covered: true,
      expectedSourceUrl: 'https://a.test/x',
      expectedAnswer: 'Use .parallel().',
    };
    const cited = await citesExpectedSourceGate.run({
      ...agentRun({
        searched: true,
        answer: 'Use .parallel(). https://a.test/x',
      }),
      groundTruth,
    });
    const uncited = await citesExpectedSourceGate.run({
      ...agentRun({ searched: true, answer: 'Use .parallel().' }),
      groundTruth,
    });
    expect(cited.score).toBe(1);
    expect(uncited.score).toBe(0);
  });

  it('citesExpectedSourceGate skips uncovered items', async () => {
    const result = await citesExpectedSourceGate.run({
      ...agentRun({ searched: true, answer: 'The docs do not cover this.' }),
      groundTruth: {
        covered: false,
        expectedSourceUrl: null,
        expectedAnswer: 'Not covered.',
      },
    });
    expect(result.notScorable).toBeDefined();
    expect(result.score).toBeUndefined();
  });
});

describe('judges (mocked)', () => {
  it('maps the categorical grade to a score', async () => {
    const { model } = fakeJudge('relevancy', 'fair');
    const result = await createAnswerRelevancyScorer(model).run(
      agentRun({ searched: true, answer: 'Use .parallel().' }),
    );
    expect(result.score).toBe(0.5);
  });

  it('gives the grounding judge the retrieved passages', async () => {
    const { model, doDecide } = fakeJudge('grounding', 'good');
    const result = await createGroundingScorer(model).run(
      agentRun({ searched: true, answer: 'Use .parallel().' }),
    );
    expect(result.score).toBe(1);
    expect(JSON.stringify(doDecide.mock.calls[0])).toContain(
      'Use .parallel() to run steps at once.',
    );
  });

  it('gives the coverage judge the ground truth', async () => {
    const { model, doDecide } = fakeJudge('coverage', 'poor');
    const result = await createCoverageHandlingScorer(model).run({
      ...agentRun({ searched: true, answer: 'Canberra.' }),
      groundTruth: {
        covered: false,
        expectedSourceUrl: null,
        expectedAnswer: 'Not covered.',
      },
    });
    expect(result.score).toBe(0);
    expect(JSON.stringify(doDecide.mock.calls[0])).toContain(
      'docsCoverQuestion',
    );
  });
});
