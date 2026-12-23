import { Mastra } from '@mastra/core/mastra';
import { InMemoryStore } from '@mastra/core/storage';
import { createWorkflow } from '@mastra/core/workflows';
import { TriageInputSchema } from '@repo/contracts/mastra';
import { describe, expect, it, vi } from 'vitest';
import {
  classifyForReviewStep,
  confirmRoute,
} from '../workflows/reviewed-triage-workflow';
import { routeRequestStep } from '../workflows/triage-request-workflow';
import {
  type ClassifierOutput,
  createTriageClassifier,
  findFirstUrl,
  reviewReasonFor,
  RoutedRequestSchema,
  routeRequest,
  scoreToLevel,
  toClassification,
} from './triage';

// The review step reads the chosen page before it goes on.
vi.mock('../workflows/page-summary-workflow', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../workflows/page-summary-workflow')
  >()),
  loadPage: vi.fn(async (url: string) => ({
    url,
    title: null,
    text: 'Text.',
    truncated: false,
  })),
}));

type DecisionModel = Parameters<typeof createTriageClassifier>[0] & object;

const answers = (
  route: string,
  ambiguity = 0.1,
): ClassifierOutput['answers'] => ({
  route: { type: 'choice', choice: route },
  level: { type: 'score', score: 1 },
  ambiguous: { type: 'boolean', probability: ambiguity },
});

const refused: ClassifierOutput = {
  answers: {
    route: { type: 'refusal' },
    level: { type: 'refusal' },
    ambiguous: { type: 'refusal' },
  },
};

describe('findFirstUrl', () => {
  it('finds a URL and drops trailing punctuation', () => {
    expect(findFirstUrl('Summarize https://example.com/a?b=1, please.')).toBe(
      'https://example.com/a?b=1',
    );
  });

  it('returns null without a URL', () => {
    expect(findFirstUrl('What is a workflow?')).toBeNull();
  });
});

describe('scoreToLevel', () => {
  it('rounds fractional scores to the nearest level and clamps', () => {
    expect(scoreToLevel(0.2)).toBe('beginner');
    expect(scoreToLevel(1.4)).toBe('intermediate');
    expect(scoreToLevel(1.6)).toBe('advanced');
    expect(scoreToLevel(7)).toBe('advanced');
  });
});

describe('routeRequest (triage-request policy)', () => {
  it('follows the classifier when its choice is usable', () => {
    const routed = routeRequest('How do tools work?', {
      answers: answers('docs-question'),
    });
    expect(routed).toMatchObject({
      route: 'docs-question',
      decidedBy: 'classifier',
      note: null,
      classification: { route: 'docs-question', level: 'intermediate' },
    });
  });

  it('keeps summarize-page when the message has a URL', () => {
    const routed = routeRequest('Summarize https://example.com', {
      answers: answers('summarize-page'),
    });
    expect(routed.route).toBe('summarize-page');
    expect(routed.url).toBe('https://example.com');
  });

  it('falls back to general when a summary has no URL', () => {
    const routed = routeRequest('Summarize that page', {
      answers: answers('summarize-page'),
    });
    expect(routed.route).toBe('general');
    expect(routed.classification.route).toBe('summarize-page');
    expect(routed.note).toMatch(/no URL/);
  });

  it('falls back to general when the classifier refuses', () => {
    const routed = routeRequest('Hi', refused);
    expect(routed).toMatchObject({
      route: 'general',
      classification: { route: null, level: null, ambiguity: null },
    });
    expect(routed.note).toMatch(/declined/);
  });
});

describe('reviewReasonFor (reviewed-triage policy)', () => {
  const classify = (output: ClassifierOutput['answers']) =>
    toClassification({ answers: output });

  it('needs no review for a clear, runnable route', () => {
    expect(reviewReasonFor(classify(answers('general')), null)).toBeNull();
  });

  it('asks for review when the message is ambiguous', () => {
    expect(
      reviewReasonFor(classify(answers('docs-question', 0.7)), null),
    ).toMatch(/more than one route/);
  });

  it('asks for review when a summary has no URL', () => {
    expect(reviewReasonFor(classify(answers('summarize-page')), null)).toMatch(
      /no URL/,
    );
  });

  it('asks for review when the chosen route has a low probability', () => {
    const classification = classify({
      ...answers('general'),
      route: {
        type: 'choice',
        choice: 'general',
        probabilities: { general: 0.4, 'docs-question': 0.35 },
      },
    });
    expect(reviewReasonFor(classification, null)).toMatch(/Low confidence/);
  });

  it('asks for review when the classifier refuses', () => {
    expect(reviewReasonFor(toClassification(refused), null)).toMatch(
      /could not pick/,
    );
  });
});

// The workflow steps with a fake decision model: no network or API key. The
// branches are left out, so nothing calls an agent.
describe('workflow steps', () => {
  const fakeModel = (output: ClassifierOutput['answers']): DecisionModel => ({
    specificationVersion: 'v4',
    provider: 'test',
    modelId: 'fake-decider',
    supportedQuestionTypes: ['choice', 'score', 'boolean'],
    doDecide: async () => ({ answers: output, warnings: [] }),
  });

  function register(workflow: ReturnType<typeof createWorkflow>) {
    const mastra = new Mastra({
      workflows: { workflow },
      // Resuming reads the run's saved snapshot from storage.
      storage: new InMemoryStore(),
      logger: false,
    });
    return mastra.getWorkflow('workflow');
  }

  it('triage-request routes on the typed answers', async () => {
    const workflow = createWorkflow({
      id: 'triage-routing-test',
      inputSchema: TriageInputSchema,
      outputSchema: RoutedRequestSchema,
    })
      .classifier(createTriageClassifier(fakeModel(answers('summarize-page'))))
      .then(routeRequestStep)
      .commit();

    const run = await register(workflow).createRun();
    const result = await run.start({
      inputData: { message: 'Key points of https://mastra.ai/docs please' },
    });

    expect(result.status).toBe('success');
    if (result.status !== 'success') return;
    expect(result.result).toMatchObject({
      route: 'summarize-page',
      decidedBy: 'classifier',
      url: 'https://mastra.ai/docs',
    });
  });

  function reviewWorkflow(output: ClassifierOutput['answers']) {
    return register(
      createWorkflow({
        id: 'triage-review-test',
        inputSchema: TriageInputSchema,
        outputSchema: RoutedRequestSchema,
      })
        .classifier(createTriageClassifier(fakeModel(output)))
        .then(classifyForReviewStep)
        .then(confirmRoute)
        .commit(),
    );
  }

  it('reviewed-triage passes clear cases straight through', async () => {
    const run = await reviewWorkflow(answers('general')).createRun();
    const result = await run.start({ inputData: { message: 'Hi there' } });

    expect(result.status).toBe('success');
    if (result.status !== 'success') return;
    expect(result.result).toMatchObject({
      route: 'general',
      decidedBy: 'classifier',
    });
  });

  it('reviewed-triage suspends when unsure and resumes with the choice', async () => {
    const run = await reviewWorkflow(answers('docs-question', 0.8)).createRun();
    const started = await run.start({
      inputData: { message: 'What are workflows?' },
    });

    expect(started.status).toBe('suspended');
    if (started.status !== 'suspended') return;
    expect(started.suspended).toEqual([['confirm-route']]);
    expect(started).toMatchObject({
      suspendPayload: {
        'confirm-route': {
          suggestedRoute: 'docs-question',
          reason: expect.stringMatching(/more than one route/),
        },
      },
    });

    const resumed = await run.resume({
      step: confirmRoute,
      resumeData: { route: 'general' },
    });
    expect(resumed.status).toBe('success');
    if (resumed.status !== 'success') return;
    expect(resumed.result).toMatchObject({
      route: 'general',
      decidedBy: 'human',
      note: expect.stringMatching(/more than one route/),
      classification: { route: 'docs-question' },
    });
  });

  it('reviewed-triage takes a URL from the reviewer for a summary', async () => {
    const run = await reviewWorkflow(answers('summarize-page')).createRun();
    await run.start({ inputData: { message: 'Summarize that article' } });

    const resumed = await run.resume({
      step: confirmRoute,
      resumeData: { route: 'summarize-page', url: 'https://example.com/a' },
    });
    expect(resumed.status).toBe('success');
    if (resumed.status !== 'success') return;
    expect(resumed.result).toMatchObject({
      route: 'summarize-page',
      url: 'https://example.com/a',
    });
  });
});
