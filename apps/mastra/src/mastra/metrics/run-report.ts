import type {
  DocsAssistantRunReport,
  RunOutcome,
  TokenBreakdown,
} from '@repo/contracts/mastra';

/** One docs-assistant run, from its root span and its trace's metrics. */
export interface RunObservation {
  traceId: string;
  outcome: RunOutcome;
  durationMs: number | null;
  timeToFirstTokenMs: number | null;
  /** Estimated USD, or null when the run had no priced model call. */
  costUsd: number | null;
  tokens: TokenBreakdown;
}

export const emptyTokens = (): TokenBreakdown => ({
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
  reasoning: 0,
});

/** Nearest-rank percentile (p in 0..1) of the values, or null if none. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[rank - 1] ?? null;
}

const percentiles = (values: (number | null)[]) => {
  const present = values.filter((value): value is number => value !== null);
  return { p50: percentile(present, 0.5), p95: percentile(present, 0.95) };
};

/** Aggregates run observations into the report (query-time aggregation). */
export function buildRunReport(
  runs: RunObservation[],
  window: { start: Date; end: Date },
): DocsAssistantRunReport {
  const outcomes: Record<RunOutcome, number> = {
    resolved: 0,
    escalated: 0,
    failed: 0,
  };
  const tokens = emptyTokens();
  let total = 0;
  for (const run of runs) {
    outcomes[run.outcome] += 1;
    total += run.costUsd ?? 0;
    for (const key of Object.keys(tokens) as (keyof TokenBreakdown)[]) {
      tokens[key] += run.tokens[key];
    }
  }
  return {
    window: {
      start: window.start.toISOString(),
      end: window.end.toISOString(),
    },
    runs: runs.length,
    outcomes,
    cost: {
      total,
      perRun: runs.length > 0 ? total / runs.length : null,
      perResolved: outcomes.resolved > 0 ? total / outcomes.resolved : null,
      unit: 'USD',
    },
    tokens,
    latencyMs: {
      total: percentiles(runs.map((run) => run.durationMs)),
      timeToFirstToken: percentiles(runs.map((run) => run.timeToFirstTokenMs)),
    },
  };
}
