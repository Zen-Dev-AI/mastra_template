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
  TRIAGE_REVIEW_STEP_ID,
  type TriageResult,
  TriageResultSchema,
  type TriageReviewDecision,
  type TriageReviewRequest,
  TriageReviewRequestSchema,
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

/** The run itself failed. It has ended, so it can't be resumed or retried. */
export class WorkflowFailedError extends Error {
  override readonly name = 'WorkflowFailedError';
}

/** Returns the run's output, or throws with the workflow's own error message. */
function expectOutput<T>(raw: unknown, schema: z.ZodType<T>): T {
  const run = RunResultSchema.parse(raw);
  // `bailed` is how a step ends the run early on purpose (e.g. a rejection).
  if (run.status === 'success' || run.status === 'bailed') {
    return schema.parse(run.result);
  }
  throw new WorkflowFailedError(
    run.error?.message ?? `The workflow ended with status "${run.status}".`,
  );
}

export const workflowKeys = {
  all: ['workflows'] as const,
  pendingReviews: () => [...workflowKeys.all, 'pending-reviews'] as const,
  finishedSummaries: () => [...workflowKeys.all, 'finished-summaries'] as const,
  finishedTriage: () => [...workflowKeys.all, 'finished-triage'] as const,
  pendingTriageReviews: () =>
    [...workflowKeys.all, 'pending-triage-reviews'] as const,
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

/** A finished page-summary or reviewed-page-summary run. */
export type FinishedSummary = { runId: string; finishedAt: string } & (
  | { kind: 'summary'; summary: PageSummary }
  | { kind: 'outcome'; outcome: ReviewOutcome }
);

const MAX_FINISHED = 10;

/** One workflow's finished runs, read from the snapshot stored with each. */
async function finishedRuns<T>(
  workflowId: string,
  snapshotSchema: z.ZodType<T>,
) {
  const { runs } = await mastraClient.getWorkflow(workflowId).runs({
    status: 'success',
    resourceId: getBrowserUserId(),
    perPage: MAX_FINISHED,
  });
  return runs.flatMap((run) => {
    const raw =
      typeof run.snapshot === 'string'
        ? (JSON.parse(run.snapshot) as unknown)
        : run.snapshot;
    const snapshot = snapshotSchema.safeParse(raw);
    return snapshot.success
      ? [
          {
            runId: run.runId,
            finishedAt: new Date(run.updatedAt).toISOString(),
            snapshot: snapshot.data,
          },
        ]
      : [];
  });
}

/** The newest runs of a list merged from several workflows. */
function latest<T extends { finishedAt: string }>(runs: T[]): T[] {
  return runs
    .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))
    .slice(0, MAX_FINISHED);
}

/**
 * This browser's latest finished summaries, newest first. They are read from
 * the stored runs, so they are still there after a reload.
 */
export async function listFinishedSummaries(): Promise<FinishedSummary[]> {
  const [summaries, outcomes] = await Promise.all([
    finishedRuns(
      MastraWorkflowId.pageSummary,
      z.object({ result: PageSummarySchema }),
    ),
    finishedRuns(
      MastraWorkflowId.reviewedPageSummary,
      z.object({ result: ReviewOutcomeSchema }),
    ),
  ]);
  return latest([
    ...summaries.map(({ snapshot, ...run }) => ({
      ...run,
      kind: 'summary' as const,
      summary: snapshot.result,
    })),
    ...outcomes.map(({ snapshot, ...run }) => ({
      ...run,
      kind: 'outcome' as const,
      outcome: snapshot.result,
    })),
  ]);
}

export const finishedSummariesQueryOptions = () =>
  queryOptions({
    queryKey: workflowKeys.finishedSummaries(),
    queryFn: listFinishedSummaries,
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

// triage-request and reviewed-triage

/** Runs triage-request: classify, then branch, with no human step. */
export async function runTriage(message: string): Promise<TriageResult> {
  const run = await mastraClient
    .getWorkflow(MastraWorkflowId.triageRequest)
    .createRun({ resourceId: getBrowserUserId() });
  return expectOutput(
    await run.startAsync({ inputData: { message } }),
    TriageResultSchema,
  );
}

export type ReviewedTriageStart =
  | { status: 'done'; result: TriageResult }
  | { status: 'waiting'; runId: string };

/**
 * Runs reviewed-triage. Clear messages finish straight away; uncertain ones
 * suspend at the review step and show up in the pending list.
 */
export async function startReviewedTriage(
  message: string,
): Promise<ReviewedTriageStart> {
  const run = await mastraClient
    .getWorkflow(MastraWorkflowId.reviewedTriage)
    .createRun({ resourceId: getBrowserUserId() });
  const raw = await run.startAsync({ inputData: { message } });
  if (RunResultSchema.parse(raw).status === 'suspended') {
    return { status: 'waiting', runId: run.runId };
  }
  return { status: 'done', result: expectOutput(raw, TriageResultSchema) };
}

/**
 * Resumes a suspended reviewed-triage run with the reviewer's route. The run
 * can pause again when it can't read the chosen page: it is then back in the
 * pending list, with the reason.
 */
export async function resumeTriage(
  runId: string,
  decision: TriageReviewDecision,
): Promise<ReviewedTriageStart> {
  const run = await mastraClient
    .getWorkflow(MastraWorkflowId.reviewedTriage)
    .createRun({ runId });
  const raw = await run.resumeAsync({
    step: TRIAGE_REVIEW_STEP_ID,
    resumeData: decision,
  });
  if (RunResultSchema.parse(raw).status === 'suspended') {
    return { status: 'waiting', runId };
  }
  return { status: 'done', result: expectOutput(raw, TriageResultSchema) };
}

/** A finished triage-request or reviewed-triage run. */
export interface FinishedTriage {
  runId: string;
  finishedAt: string;
  message: string;
  result: TriageResult;
}

const FinishedTriageSnapshotSchema = z.object({
  context: z.object({ input: z.object({ message: z.string() }) }),
  result: TriageResultSchema,
});

/** This browser's latest finished triage runs, newest first. */
export async function listFinishedTriage(): Promise<FinishedTriage[]> {
  const runs = await Promise.all([
    finishedRuns(MastraWorkflowId.triageRequest, FinishedTriageSnapshotSchema),
    finishedRuns(MastraWorkflowId.reviewedTriage, FinishedTriageSnapshotSchema),
  ]);
  return latest(
    runs.flat().map(({ snapshot, ...run }) => ({
      ...run,
      message: snapshot.context.input.message,
      result: snapshot.result,
    })),
  );
}

export const finishedTriageQueryOptions = () =>
  queryOptions({
    queryKey: workflowKeys.finishedTriage(),
    queryFn: listFinishedTriage,
  });

export interface PendingTriageReview {
  runId: string;
  createdAt: string;
  request: TriageReviewRequest;
}

const SuspendedTriageSnapshotSchema = z.object({
  context: z.object({
    [TRIAGE_REVIEW_STEP_ID]: z.object({
      suspendPayload: TriageReviewRequestSchema,
    }),
  }),
});

/** This browser's reviewed-triage runs waiting for a route, newest first. */
export async function listPendingTriageReviews(): Promise<
  PendingTriageReview[]
> {
  const { runs } = await mastraClient
    .getWorkflow(MastraWorkflowId.reviewedTriage)
    .runs({ status: 'suspended', resourceId: getBrowserUserId(), perPage: 20 });

  return runs.flatMap((run) => {
    const raw =
      typeof run.snapshot === 'string'
        ? (JSON.parse(run.snapshot) as unknown)
        : run.snapshot;
    const snapshot = SuspendedTriageSnapshotSchema.safeParse(raw);
    if (!snapshot.success) {
      return [];
    }
    return [
      {
        runId: run.runId,
        createdAt: new Date(run.createdAt).toISOString(),
        request: snapshot.data.context[TRIAGE_REVIEW_STEP_ID].suspendPayload,
      },
    ];
  });
}

export const pendingTriageReviewsQueryOptions = () =>
  queryOptions({
    queryKey: workflowKeys.pendingTriageReviews(),
    queryFn: listPendingTriageReviews,
  });
