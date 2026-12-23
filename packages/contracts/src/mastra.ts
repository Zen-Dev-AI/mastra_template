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
  triageRequest: 'triageRequestWorkflow',
  reviewedTriage: 'reviewedTriageWorkflow',
  migrateUserMemory: 'migrateUserMemoryWorkflow',
} as const;

/** Agent ids served by the `/chat/:agentId` route. */
export const ChatAgentIdSchema = z.enum([
  'agent',
  'learning-coach',
  'docs-assistant',
]);
export type ChatAgentId = z.infer<typeof ChatAgentIdSchema>;

/**
 * Data of the `data-tripwire` part the chat stream sends when a guardrail
 * (an agent processor) stops the run. `processorId` names the guard.
 */
export const GuardrailTripwireSchema = z.object({
  reason: z.string(),
  processorId: z.string().optional(),
});
export type GuardrailTripwire = z.infer<typeof GuardrailTripwireSchema>;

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

/**
 * How sensitive an ingested page is. Stored on every chunk; a request only
 * retrieves chunks its role is cleared for. Ordered from least to most
 * restricted.
 */
export const ClassificationSchema = z.enum([
  'public',
  'internal',
  'confidential',
]);
export type Classification = z.infer<typeof ClassificationSchema>;

/** Who is asking, from the request context (`role`). */
export const DocsRoleSchema = z.enum(['guest', 'employee', 'admin']);
export type DocsRole = z.infer<typeof DocsRoleSchema>;

export const IngestPagesInputSchema = z.object({
  urls: z
    .array(HttpUrlSchema)
    .min(1, 'Add at least one URL.')
    .max(20, 'Add at most 20 URLs at a time.'),
  /**
   * Applies to every page in the request. Left out, a page already in the
   * index keeps its classification and a new one is public.
   */
  classification: ClassificationSchema.optional(),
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
      classification: ClassificationSchema,
    }),
  ),
});
export type IngestPagesResult = z.infer<typeof IngestPagesResultSchema>;

// triage-request

export const TriageInputSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Enter a message.')
    .max(2000, 'Keep the message to 2,000 characters.'),
});
export type TriageInput = z.infer<typeof TriageInputSchema>;

/** The branches a request can be routed to. */
export const TriageRouteSchema = z.enum([
  'docs-question',
  'summarize-page',
  'general',
]);
export type TriageRoute = z.infer<typeof TriageRouteSchema>;

/** How experienced the asker seems, used to pitch general answers. */
export const TriageLevelSchema = z.enum([
  'beginner',
  'intermediate',
  'advanced',
]);
export type TriageLevel = z.infer<typeof TriageLevelSchema>;

/** What the classifier decided, before any human review. */
export const TriageClassificationSchema = z.object({
  /** The chosen route, or null when the model declined to answer. */
  route: TriageRouteSchema.nullable(),
  /** Probability per route, when the decision model reports them. */
  routeProbabilities: z.record(z.string(), z.number()).nullable(),
  level: TriageLevelSchema.nullable(),
  /** P(the message fits more than one route), or null if refused. */
  ambiguity: z.number().min(0).max(1).nullable(),
});
export type TriageClassification = z.infer<typeof TriageClassificationSchema>;

/** reviewed-triage's step that suspends until a person confirms the route. */
export const TRIAGE_REVIEW_STEP_ID = 'confirm-route';

/** What the reviewer sees while the run waits. */
export const TriageReviewRequestSchema = z.object({
  message: z.string(),
  suggestedRoute: TriageRouteSchema.nullable(),
  reason: z.string(),
  classification: TriageClassificationSchema,
  /** The URL found in the message, or the one that was just tried. */
  url: z.string().nullable(),
  /** Why the reviewer's URL couldn't be read, when the run asks again. */
  urlError: z.string().nullable().default(null),
});
export type TriageReviewRequest = z.infer<typeof TriageReviewRequestSchema>;

/** What the reviewer sends back to resume the run. */
export const TriageReviewDecisionSchema = z.object({
  route: TriageRouteSchema,
  /** Required for summarize-page when the message has no URL. */
  url: HttpUrlSchema.optional(),
});
export type TriageReviewDecision = z.infer<typeof TriageReviewDecisionSchema>;

/** Output of both triage-request and reviewed-triage. */
export const TriageResultSchema = z.object({
  /** The branch that actually ran. */
  route: TriageRouteSchema,
  /** Whether the classifier's route was used or a person chose it. */
  decidedBy: z.enum(['classifier', 'human']),
  /** Why the route differs from the classifier's pick, or why it was reviewed. */
  note: z.string().nullable(),
  classification: TriageClassificationSchema,
  /** The branch's answer, as Markdown. */
  answer: z.string(),
});
export type TriageResult = z.infer<typeof TriageResultSchema>;

// docs-assistant run metrics (GET /metrics/docs-assistant)

/**
 * How a docs-assistant run ended. `resolved`: answered from the docs with a
 * source, or carried out a memory request. `escalated`: needs a person or another source (the docs don't
 * cover it, or a safety guard stopped it). `failed`: errored, hit a limit
 * (steps, spend, repeated tool failure) or gave no usable answer.
 */
export const RunOutcomeSchema = z.enum(['resolved', 'escalated', 'failed']);
export type RunOutcome = z.infer<typeof RunOutcomeSchema>;

const PercentilesSchema = z.object({
  p50: z.number().nullable(),
  p95: z.number().nullable(),
});

export const TokenBreakdownSchema = z.object({
  input: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  output: z.number(),
  reasoning: z.number(),
});
export type TokenBreakdown = z.infer<typeof TokenBreakdownSchema>;

export const DocsAssistantRunReportSchema = z.object({
  window: z.object({ start: z.iso.datetime(), end: z.iso.datetime() }),
  runs: z.number().int(),
  outcomes: z.record(RunOutcomeSchema, z.number().int()),
  /** Estimated USD, including guard and reranker model calls in the run. */
  cost: z.object({
    total: z.number(),
    perRun: z.number().nullable(),
    /** Total cost of all runs divided by resolved runs. */
    perResolved: z.number().nullable(),
    unit: z.literal('USD'),
  }),
  tokens: TokenBreakdownSchema,
  latencyMs: z.object({
    total: PercentilesSchema,
    timeToFirstToken: PercentilesSchema,
  }),
});
export type DocsAssistantRunReport = z.infer<
  typeof DocsAssistantRunReportSchema
>;

// migrate-user-memory (the docs assistant's per-user memory)

export const MigrateUserMemoryInputSchema = z.object({
  /** Count what would change without writing anything. */
  dryRun: z.boolean().default(false),
});
export type MigrateUserMemoryInput = z.infer<
  typeof MigrateUserMemoryInputSchema
>;

export const MigrateUserMemoryResultSchema = z.object({
  /** The schema version every migrated record is now on. */
  schemaVersion: z.number().int(),
  dryRun: z.boolean(),
  scanned: z.number().int(),
  /** Records upgraded by this run (or that would be, in a dry run). */
  migrated: z.number().int(),
  /** Already on the current schema: left untouched. */
  current: z.number().int(),
  /** Unreadable records, left in place for a person to look at. */
  invalid: z.number().int(),
  invalidUserIds: z.array(z.string()),
});
export type MigrateUserMemoryResult = z.infer<
  typeof MigrateUserMemoryResultSchema
>;
