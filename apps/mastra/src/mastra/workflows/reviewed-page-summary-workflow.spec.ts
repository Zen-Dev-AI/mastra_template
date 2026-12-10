import { Mastra } from '@mastra/core/mastra';
import { InMemoryStore } from '@mastra/core/storage';
import { createWorkflow } from '@mastra/core/workflows';
import { describe, expect, it } from 'vitest';
import { pageSummarySchema } from './page-summary-workflow';
import {
  formatNote,
  reviewOutcomeSchema,
  reviewSummary,
} from './reviewed-page-summary-workflow';

// Just the review part of reviewed-page-summary, so the tests need neither
// the network nor a model. Resuming reads the run's saved snapshot, so the
// workflow is registered on a Mastra instance with in-memory storage.
const reviewTestWorkflow = createWorkflow({
  id: 'review-test',
  inputSchema: pageSummarySchema,
  outputSchema: reviewOutcomeSchema,
})
  .then(reviewSummary)
  .then(formatNote)
  .commit();

const mastra = new Mastra({
  workflows: { reviewTestWorkflow },
  storage: new InMemoryStore(),
  logger: false,
});
const reviewWorkflow = mastra.getWorkflow('reviewTestWorkflow');

const summary = {
  url: 'https://example.com/',
  title: 'Example Domain',
  summary: 'A domain reserved for documentation examples.',
  keyPoints: ['Free to use in docs', 'Not a real service'],
};

async function startSuspendedRun() {
  const run = await reviewWorkflow.createRun();
  const started = await run.start({ inputData: summary });
  return { run, started };
}

describe('reviewed-page-summary review steps', () => {
  it('suspends with the summary for a reviewer', async () => {
    const { started } = await startSuspendedRun();

    expect(started.status).toBe('suspended');
    if (started.status !== 'suspended') return;
    expect(started.suspended).toEqual([['review-summary']]);
    expect(started.steps['review-summary']).toMatchObject({
      status: 'suspended',
      suspendPayload: {
        summary: summary.summary,
        keyPoints: summary.keyPoints,
      },
    });
  });

  it('produces a note when approved, using an edited summary', async () => {
    const { run } = await startSuspendedRun();

    const result = await run.resume({
      step: reviewSummary,
      resumeData: {
        approved: true,
        summary: 'Edited summary.',
        comment: 'Tightened it up.',
      },
    });

    expect(result.status).toBe('success');
    if (result.status !== 'success') return;
    expect(result.result).toMatchObject({
      decision: 'approved',
      url: summary.url,
      comment: 'Tightened it up.',
    });
    expect(result.result.markdown).toContain('# Example Domain');
    expect(result.result.markdown).toContain('Edited summary.');
    expect(result.result.markdown).toContain('- Not a real service');
  });

  it('bails without a note when rejected', async () => {
    const { run } = await startSuspendedRun();

    const result = await run.resume({
      step: reviewSummary,
      resumeData: { approved: false, comment: 'Too vague.' },
    });

    expect(result.status).toBe('success');
    if (result.status !== 'success') return;
    expect(result.result).toEqual({
      decision: 'rejected',
      url: summary.url,
      markdown: null,
      comment: 'Too vague.',
    });
    expect(result.steps['format-note']).toBeUndefined();
  });
});
