import type { ObservabilityStorage } from '@mastra/core/storage';
import type { RunOutcome, TokenBreakdown } from '@repo/contracts/mastra';
import { RunOutcomeSchema } from '@repo/contracts/mastra';
import {
  classifyCompletedRun,
  outcomeForTripwire,
  RUN_OUTCOME_METRIC,
} from './run-outcome';
import { emptyTokens, type RunObservation } from './run-report';

export type RunStore = Pick<
  ObservabilityStorage,
  'listTraces' | 'listMetrics' | 'getMetricBreakdown'
>;

/** Mastra's token metrics and the report field each one adds to. */
export const TOKEN_METRICS: Record<string, keyof TokenBreakdown> = {
  mastra_model_input_text_tokens: 'input',
  mastra_model_input_cache_read_tokens: 'cacheRead',
  mastra_model_input_cache_write_tokens: 'cacheWrite',
  mastra_model_output_text_tokens: 'output',
  mastra_model_output_reasoning_tokens: 'reasoning',
};

/**
 * Cost is read from the two total metrics only: the detailed metrics carry
 * the same cost again, so summing them all would count it twice.
 */
export const COST_METRICS = [
  'mastra_model_total_input_tokens',
  'mastra_model_total_output_tokens',
];

const PAGE_SIZE = 100;
/** Most trace ids one metric query accepts. */
const TRACE_ID_BATCH = 1_000;

interface RootSpan {
  traceId: string;
  startedAt: Date;
  endedAt?: Date | null;
  timeToFirstTokenMs?: number | null;
  error?: unknown;
  attributes?: unknown;
  output?: unknown;
}

interface TripwireAbort {
  processorId?: string;
  reason?: string;
}

function tripwireOf(attributes: unknown): TripwireAbort | null {
  return (
    (attributes as { tripwireAbort?: TripwireAbort } | undefined)
      ?.tripwireAbort ?? null
  );
}

/**
 * Outcome of one run: the guard that stopped it, else failed on an error,
 * else the tag the run emitted, else (runs from before tagging) the same
 * classification applied to the answer stored on the run span.
 */
export function outcomeFor(
  span: Pick<RootSpan, 'error' | 'attributes' | 'output'>,
  tagged: RunOutcome | undefined,
): RunOutcome {
  const tripwire = tripwireOf(span.attributes);
  if (tripwire) {
    return outcomeForTripwire(tripwire.processorId, tripwire.reason);
  }
  if (span.error) {
    return 'failed';
  }
  if (tagged) {
    return tagged;
  }
  const text = (span.output as { text?: unknown } | null)?.text;
  return typeof text === 'string'
    ? classifyCompletedRun({ text, finishReason: 'stop' })
    : 'failed';
}

async function listRootSpans(
  store: RunStore,
  agentId: string,
  window: { start: Date; end: Date },
): Promise<RootSpan[]> {
  const spans: RootSpan[] = [];
  for (let page = 0; ; page += 1) {
    const response = await store.listTraces({
      filters: { entityId: agentId, startedAt: window },
      pagination: { page, perPage: PAGE_SIZE },
    });
    spans.push(...(response.spans as RootSpan[]));
    if (!response.pagination?.hasMore) {
      return spans.filter((span) => span.endedAt);
    }
  }
}

async function outcomeTags(store: RunStore, traceIds: string[]) {
  const tags = new Map<string, RunOutcome>();
  for (let page = 0; ; page += 1) {
    const response = await store.listMetrics({
      filters: { name: [RUN_OUTCOME_METRIC], traceIds },
      pagination: { page, perPage: PAGE_SIZE },
    });
    for (const metric of response.metrics) {
      const outcome = RunOutcomeSchema.safeParse(metric.labels?.outcome);
      if (metric.traceId && outcome.success) {
        tags.set(metric.traceId, outcome.data);
      }
    }
    if (!response.pagination?.hasMore) {
      return tags;
    }
  }
}

async function usageByTrace(store: RunStore, traceIds: string[]) {
  const usage = new Map<
    string,
    { cost: number | null; tokens: TokenBreakdown }
  >();
  const entry = (traceId: string) => {
    let value = usage.get(traceId);
    if (!value) {
      value = { cost: null, tokens: emptyTokens() };
      usage.set(traceId, value);
    }
    return value;
  };
  const { groups } = await store.getMetricBreakdown({
    name: [...Object.keys(TOKEN_METRICS), ...COST_METRICS],
    groupBy: ['traceId', 'name'],
    aggregation: 'sum',
    filters: { traceIds },
  });
  for (const group of groups) {
    const traceId = group.dimensions.traceId;
    const name = group.dimensions.name;
    if (!traceId || !name) {
      continue;
    }
    const run = entry(traceId);
    const field = TOKEN_METRICS[name];
    if (field) {
      run.tokens[field] += group.value;
    }
    if (
      COST_METRICS.includes(name) &&
      typeof group.estimatedCost === 'number'
    ) {
      run.cost = (run.cost ?? 0) + group.estimatedCost;
    }
  }
  return usage;
}

/**
 * Reads the agent's root runs in the window and joins each one with its
 * outcome tag, tokens and cost. Runs inside workflows (whose root span is
 * the workflow) are not included.
 */
export async function loadRunObservations(
  store: RunStore,
  agentId: string,
  window: { start: Date; end: Date },
): Promise<RunObservation[]> {
  const spans = await listRootSpans(store, agentId, window);
  const observations: RunObservation[] = [];
  for (let i = 0; i < spans.length; i += TRACE_ID_BATCH) {
    const batch = spans.slice(i, i + TRACE_ID_BATCH);
    const traceIds = batch.map((span) => span.traceId);
    const [tags, usage] = await Promise.all([
      outcomeTags(store, traceIds),
      usageByTrace(store, traceIds),
    ]);
    for (const span of batch) {
      const runUsage = usage.get(span.traceId);
      observations.push({
        traceId: span.traceId,
        outcome: outcomeFor(span, tags.get(span.traceId)),
        durationMs: span.endedAt
          ? new Date(span.endedAt).getTime() -
            new Date(span.startedAt).getTime()
          : null,
        timeToFirstTokenMs: span.timeToFirstTokenMs ?? null,
        costUsd: runUsage?.cost ?? null,
        tokens: runUsage?.tokens ?? emptyTokens(),
      });
    }
  }
  return observations;
}
