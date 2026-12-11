import { z } from 'zod';

/**
 * Contracts between the Mastra server (apps/mastra) and its callers
 * (apps/web). The workflows use these schemas as their input, output,
 * suspend and resume schemas, so both sides validate against one source.
 */

/** Mastra registry keys, as used in URLs and by the client SDK. */
export const MastraWorkflowId = {
  pageSummary: 'pageSummaryWorkflow',
  reviewedPageSummary: 'reviewedPageSummaryWorkflow',
  ingestPages: 'ingestPagesWorkflow',
} as const;

/** Agent ids served by the `/chat/:agentId` route. */
export const ChatAgentIdSchema = z.enum([
  'agent',
  'learning-coach',
  'docs-assistant',
]);
export type ChatAgentId = z.infer<typeof ChatAgentIdSchema>;

const HttpUrlSchema = z.url({ protocol: /^https?$/ });

// page-summary

export const PageUrlInputSchema = z.object({ url: HttpUrlSchema });
export type PageUrlInput = z.infer<typeof PageUrlInputSchema>;

export const SummarySchema = z.object({
  summary: z.string(),
  keyPoints: z.array(z.string()),
});

export const PageSummarySchema = SummarySchema.extend({
  url: z.string(),
  title: z.string().nullable(),
});
export type PageSummary = z.infer<typeof PageSummarySchema>;

// reviewed-page-summary

/** Id of the step that suspends for a human review. */
export const REVIEW_STEP_ID = 'review-summary';

/** What a reviewer sees while the run is suspended. */
export const ReviewRequestSchema = z.object({
  message: z.string(),
  summary: z.string(),
  keyPoints: z.array(z.string()),
});
export type ReviewRequest = z.infer<typeof ReviewRequestSchema>;

/** What a reviewer sends back to resume the run. */
export const ReviewDecisionSchema = z.object({
  approved: z.boolean(),
  summary: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('An edited summary to use instead of the generated one.'),
  comment: z.string().trim().max(1000).optional(),
});
export type ReviewDecision = z.infer<typeof ReviewDecisionSchema>;

export const ReviewOutcomeSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  url: z.string(),
  markdown: z.string().nullable(),
  comment: z.string().nullable(),
});
export type ReviewOutcome = z.infer<typeof ReviewOutcomeSchema>;

// ingest-pages

export const IngestPagesInputSchema = z.object({
  urls: z.array(HttpUrlSchema).min(1).max(20),
});
export type IngestPagesInput = z.infer<typeof IngestPagesInputSchema>;

export const IngestPagesResultSchema = z.object({
  indexName: z.string(),
  totalChunks: z.number(),
  pages: z.array(
    z.object({
      url: z.string(),
      title: z.string().nullable(),
      chunks: z.number(),
    }),
  ),
});
export type IngestPagesResult = z.infer<typeof IngestPagesResultSchema>;
