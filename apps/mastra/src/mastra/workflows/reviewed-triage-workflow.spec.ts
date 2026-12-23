import { Mastra } from '@mastra/core/mastra';
import { InMemoryStore } from '@mastra/core/storage';
import { createWorkflow } from '@mastra/core/workflows';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClassifiedRequestSchema, RoutedRequestSchema } from '../lib/triage';
import { loadPage } from './page-summary-workflow';
import { confirmRoute } from './reviewed-triage-workflow';

vi.mock('./page-summary-workflow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./page-summary-workflow')>()),
  loadPage: vi.fn(),
}));

// Just the review step, so the tests need neither the network nor a model.
const reviewTestWorkflow = createWorkflow({
  id: 'route-review-test',
  inputSchema: ClassifiedRequestSchema,
  outputSchema: RoutedRequestSchema,
})
  .then(confirmRoute)
  .commit();
const mastra = new Mastra({
  workflows: { reviewTestWorkflow },
  storage: new InMemoryStore(),
  logger: false,
});

const unclear = {
  message: 'Summarize that article',
  classification: {
    route: 'summarize-page' as const,
    routeProbabilities: null,
    level: null,
    ambiguity: 0.8,
  },
  url: null,
  reviewReason: 'The message has no URL.',
};

async function startReview(input: typeof ClassifiedRequestSchema._input) {
  const run = await mastra.getWorkflow('reviewTestWorkflow').createRun();
  return { run, started: await run.start({ inputData: input }) };
}

const PAGE = 'https://example.com/article';

describe('confirm-route', () => {
  beforeEach(() => {
    vi.mocked(loadPage).mockReset().mockResolvedValue({
      url: PAGE,
      title: null,
      text: 'Text.',
      truncated: false,
    });
  });

  it('passes a clear request through without asking', async () => {
    const { started } = await startReview({ ...unclear, reviewReason: null });
    expect(started.status).toBe('success');
  });

  it('asks again when the page cannot be read, then accepts another', async () => {
    const { run, started } = await startReview(unclear);
    expect(started.status).toBe('suspended');

    vi.mocked(loadPage).mockRejectedValueOnce(new Error('Failed: 404'));
    const again = await run.resume({
      step: confirmRoute,
      resumeData: { route: 'summarize-page', url: `${PAGE}-typo` },
    });
    expect(again.status).toBe('suspended');
    expect(again.steps['confirm-route']).toMatchObject({
      suspendPayload: {
        url: `${PAGE}-typo`,
        urlError: "Couldn't read that page. Failed: 404",
      },
    });

    const done = await run.resume({
      step: confirmRoute,
      resumeData: { route: 'summarize-page', url: PAGE },
    });
    expect(done).toMatchObject({
      status: 'success',
      result: { route: 'summarize-page', decidedBy: 'human', url: PAGE },
    });
  });

  it('asks again when a page summary has no URL', async () => {
    const { run } = await startReview(unclear);
    const again = await run.resume({
      step: confirmRoute,
      resumeData: { route: 'summarize-page' },
    });
    expect(again.status).toBe('suspended');
    expect(loadPage).not.toHaveBeenCalled();
  });

  it('does not fetch anything for the other routes', async () => {
    const { run } = await startReview({ ...unclear, url: PAGE });
    const done = await run.resume({
      step: confirmRoute,
      resumeData: { route: 'general' },
    });
    expect(done.status).toBe('success');
    expect(loadPage).not.toHaveBeenCalled();
  });
});
