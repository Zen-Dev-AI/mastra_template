import { createStep, createWorkflow } from '@mastra/core/workflows';
import {
  PageSummarySchema,
  PageUrlInputSchema,
  REVIEW_STEP_ID,
  ReviewDecisionSchema,
  type ReviewOutcome,
  ReviewOutcomeSchema,
  ReviewRequestSchema,
} from '@repo/contracts/mastra';
import { z } from 'zod';
import { fetchPage, summarize } from './page-summary-workflow';

const reviewedSummarySchema = PageSummarySchema.extend({
  comment: z.string().nullable(),
});

/**
 * Pauses the run until a person reviews the summary. The run is saved to
 * storage while it waits, so it survives a server restart and can be
 * resumed later from Studio, the API or code.
 */
export const reviewSummary = createStep({
  id: REVIEW_STEP_ID,
  description: 'Waits for a person to approve, edit or reject the summary.',
  inputSchema: PageSummarySchema,
  outputSchema: reviewedSummarySchema,
  // What the reviewer sees while the run is paused.
  suspendSchema: ReviewRequestSchema,
  // What the reviewer sends back to resume the run.
  resumeSchema: ReviewDecisionSchema,
  execute: async ({ inputData, resumeData, suspend, bail }) => {
    if (!resumeData) {
      return await suspend({
        message: `Review the summary of ${inputData.url}. Approve it (optionally with an edited summary) or reject it.`,
        summary: inputData.summary,
        keyPoints: inputData.keyPoints,
      });
    }

    const comment = resumeData.comment ?? null;
    if (!resumeData.approved) {
      // Ends the run successfully and skips the remaining steps.
      return bail<ReviewOutcome>({
        decision: 'rejected',
        url: inputData.url,
        markdown: null,
        comment,
      });
    }

    return {
      ...inputData,
      summary: resumeData.summary ?? inputData.summary,
      comment,
    };
  },
});

/** Turns an approved summary into a Markdown note. */
export const formatNote = createStep({
  id: 'format-note',
  description: 'Formats the approved summary as a Markdown note.',
  inputSchema: reviewedSummarySchema,
  outputSchema: ReviewOutcomeSchema,
  execute: async ({ inputData }) => {
    const markdown = [
      `# ${inputData.title ?? inputData.url}`,
      '',
      `Source: ${inputData.url}`,
      '',
      inputData.summary,
      '',
      '## Key points',
      '',
      ...inputData.keyPoints.map((point) => `- ${point}`),
      '',
    ].join('\n');

    return {
      decision: 'approved' as const,
      url: inputData.url,
      markdown,
      comment: inputData.comment,
    };
  },
});

/**
 * page-summary plus a human review: the run suspends after summarizing and
 * only produces a note once someone approves it.
 */
export const reviewedPageSummaryWorkflow = createWorkflow({
  id: 'reviewed-page-summary',
  description:
    'Fetches and summarizes a web page, then waits for a person to approve the summary.',
  inputSchema: PageUrlInputSchema,
  outputSchema: ReviewOutcomeSchema,
})
  .then(fetchPage)
  .then(summarize)
  .then(reviewSummary)
  .then(formatNote)
  .commit();
