import {
  type IngestPagesResult,
  IngestPagesResultSchema,
  MastraWorkflowId,
  type PageSummary,
  PageSummarySchema,
  REVIEW_STEP_ID,
  type ReviewDecision,
  type ReviewOutcome,
  ReviewOutcomeSchema,
  type ReviewRequest,
  ReviewRequestSchema,
} from '@repo/contracts/mastra';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { getBrowserUserId } from '~/lib/helpers';
import { mastraClient } from './mastra-client';

// Workflow results are validated against @repo/contracts, the same schemas
// the Mastra workflows declare, so a contract drift fails loudly here.

/** The envelope Mastra returns for startAsync() / resumeAsync(). */
const RunResultSchema = z.object({
  runId: z.string().optional(),
  status: z.string(),
  result: z.unknown().optional(),
  error: z.object({ message: z.string().optional() }).optional(),
  suspendPayload: z.record(z.string(), z.unknown()).optional(),
});

/** Returns the run's output, or throws with the workflow's own error message. */
function expectOutput<T>(raw: unknown, schema: z.ZodType<T>): T {
  const run = RunResultSchema.parse(raw);
  // `bailed` is how a step ends the run early on purpose (e.g. a rejection).
  if (run.status === 'success' || run.status === 'bailed') {
    return schema.parse(run.result);
  }
  throw new Error(
    run.error?.message ?? `The workflow ended with status "${run.status}".`,
  );
}

export const workflowKeys = {
  all: ['workflows'] as const,
  pendingReviews: () => [...workflowKeys.all, 'pending-reviews'] as const,
};

// page-summary

export async function summarizePage(url: string): Promise<PageSummary> {
  const run = await mastraClient
    .getWorkflow(MastraWorkflowId.pageSummary)
    .createRun({ resourceId: getBrowserUserId() });
  return expectOutput(
    await run.startAsync({ inputData: { url } }),
    PageSummarySchema,
  );
}

// reviewed-page-summary

export interface PendingReview {
  runId: string;
  url: string;
  title: string | null;
  createdAt: string;
  request: ReviewRequest;
}

/** Starts a reviewed summary. It suspends once the summary is ready. */
export async function startReview(url: string): Promise<{ runId: string }> {
  const run = await mastraClient
    .getWorkflow(MastraWorkflowId.reviewedPageSummary)
    .createRun({ resourceId: getBrowserUserId() });
  const result = RunResultSchema.parse(
    await run.startAsync({ inputData: { url } }),
  );
  if (result.status !== 'suspended') {
    throw new Error(
      result.error?.message ??
        `Expected the run to wait for review, but it ended as "${result.status}".`,
    );
  }
  return { runId: run.runId };
}

/** Sends the reviewer's decision and returns the finished outcome. */
export async function resumeReview(
  runId: string,
  decision: ReviewDecision,
): Promise<ReviewOutcome> {
  const run = await mastraClient
    .getWorkflow(MastraWorkflowId.reviewedPageSummary)
    .createRun({ runId });
  return expectOutput(
    await run.resumeAsync({ step: REVIEW_STEP_ID, resumeData: decision }),
    ReviewOutcomeSchema,
  );
}

/** What this app reads from a suspended run's stored snapshot. */
const SuspendedSnapshotSchema = z.object({
  context: z.object({
    input: z.object({ url: z.string() }),
    [REVIEW_STEP_ID]: z.object({
      payload: z.object({ title: z.string().nullable() }),
      suspendPayload: ReviewRequestSchema,
    }),
  }),
});

/** This browser's runs that are waiting for a review, newest first. */
export async function listPendingReviews(): Promise<PendingReview[]> {
  const { runs } = await mastraClient
    .getWorkflow(MastraWorkflowId.reviewedPageSummary)
    .runs({ status: 'suspended', resourceId: getBrowserUserId(), perPage: 20 });

  return runs.flatMap((run) => {
    const raw =
      typeof run.snapshot === 'string'
        ? (JSON.parse(run.snapshot) as unknown)
        : run.snapshot;
    const snapshot = SuspendedSnapshotSchema.safeParse(raw);
    if (!snapshot.success) {
      return [];
    }
    const review = snapshot.data.context[REVIEW_STEP_ID];
    return [
      {
        runId: run.runId,
        url: snapshot.data.context.input.url,
        title: review.payload.title,
        createdAt: new Date(run.createdAt).toISOString(),
        request: review.suspendPayload,
      },
    ];
  });
}

export const pendingReviewsQueryOptions = () =>
  queryOptions({
    queryKey: workflowKeys.pendingReviews(),
    queryFn: listPendingReviews,
  });

// ingest-pages

export async function ingestPages(urls: string[]): Promise<IngestPagesResult> {
  const run = await mastraClient
    .getWorkflow(MastraWorkflowId.ingestPages)
    .createRun({ resourceId: getBrowserUserId() });
  return expectOutput(
    await run.startAsync({ inputData: { urls } }),
    IngestPagesResultSchema,
  );
}
