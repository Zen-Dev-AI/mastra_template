import { describe, expect, it, vi } from 'vitest';
import {
  guardCost,
  loadRunObservations,
  outcomeFor,
  type RunStore,
} from './load-runs';
import { OUTCOME_RULES, RUN_OUTCOME_METRIC } from './run-outcome';

describe('outcomeFor', () => {
  it('prefers the tripwire, then errors, then the tag, then the stored answer', () => {
    const blocked = {
      attributes: { tripwireAbort: { processorId: 'cap-run-spend' } },
    };
    expect(outcomeFor(blocked, 'resolved')).toBe('failed');
    const guardDown = {
      attributes: {
        tripwireAbort: {
          processorId: 'prompt-injection-detector',
          reason:
            'Prompt injection detection failed because the internal model call failed',
        },
      },
    };
    expect(outcomeFor(guardDown, 'resolved')).toBe('failed');
    expect(outcomeFor({ error: { message: 'x' } }, 'resolved')).toBe('failed');
    expect(outcomeFor({}, 'escalated')).toBe('escalated');
    expect(
      outcomeFor({ output: { text: 'Yes. https://a.test' } }, undefined),
    ).toBe('resolved');
    expect(outcomeFor({}, undefined)).toBe('failed');
    expect(
      outcomeFor({ output: { text: 'Saved.' } }, undefined, [
        'saveUserPreferencesTool',
      ]),
    ).toBe('resolved');
  });
});

describe('loadRunObservations', () => {
  it('joins spans with outcome tags, tokens and cost', async () => {
    const store = {
      listTraces: vi.fn(async () => ({
        pagination: { total: 2, page: 0, perPage: 100, hasMore: false },
        spans: [
          {
            traceId: 'a',
            startedAt: new Date('2026-01-01T00:00:00Z'),
            endedAt: new Date('2026-01-01T00:00:02Z'),
            timeToFirstTokenMs: 300,
          },
          { traceId: 'running', startedAt: new Date(), endedAt: null },
        ],
      })),
      listMetrics: vi.fn(async () => ({
        pagination: { total: 1, page: 0, perPage: 100, hasMore: false },
        metrics: [
          {
            name: RUN_OUTCOME_METRIC,
            traceId: 'a',
            labels: { outcome: 'resolved', rules: OUTCOME_RULES },
          },
        ],
      })),
      getMetricBreakdown: vi.fn(async () => ({
        groups: [
          {
            dimensions: {
              traceId: 'a',
              name: 'mastra_model_total_input_tokens',
            },
            value: 120,
            estimatedCost: 0.002,
          },
          {
            dimensions: {
              traceId: 'a',
              name: 'mastra_model_input_text_tokens',
            },
            value: 120,
            estimatedCost: 0.002,
          },
          {
            dimensions: {
              traceId: 'a',
              name: 'mastra_model_total_output_tokens',
            },
            value: 30,
            estimatedCost: 0.001,
          },
          {
            dimensions: {
              traceId: 'a',
              name: 'mastra_model_output_text_tokens',
            },
            value: 30,
            estimatedCost: 0.001,
          },
        ],
      })),
    } as unknown as RunStore;

    const runs = await loadRunObservations(store, 'docs-assistant', {
      start: new Date('2026-01-01T00:00:00Z'),
      end: new Date('2026-01-02T00:00:00Z'),
    });

    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      traceId: 'a',
      outcome: 'resolved',
      durationMs: 2_000,
      timeToFirstTokenMs: 300,
      tokens: {
        input: 120,
        output: 30,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: 0,
      },
    });
    // Cost from the two totals only, not the detailed metrics again.
    expect(runs[0]?.costUsd).toBeCloseTo(0.003);
  });

  const storeWith = (options: {
    text?: string;
    labels?: Record<string, string>;
    tools?: string[];
    usage?: object[];
  }) => {
    const pagination = { total: 1, page: 0, perPage: 100, hasMore: false };
    return {
      listTraces: vi.fn(async () => ({
        pagination,
        spans: [
          {
            traceId: 'a',
            startedAt: new Date(),
            endedAt: new Date(),
            output: { text: options.text },
          },
        ],
      })),
      listMetrics: vi.fn(async () => ({
        pagination,
        metrics: options.labels
          ? [{ traceId: 'a', labels: options.labels }]
          : [],
      })),
      getMetricBreakdown: vi.fn(async ({ groupBy }: { groupBy: string[] }) => ({
        groups: groupBy.includes('entityName')
          ? (options.tools ?? []).map((entityName) => ({
              dimensions: { traceId: 'a', entityName },
              value: 1,
            }))
          : (options.usage ?? []),
      })),
    } as unknown as RunStore;
  };
  const load = async (options: Parameters<typeof storeWith>[0]) => {
    const window = { start: new Date(0), end: new Date() };
    const [run] = await loadRunObservations(storeWith(options), 'x', window);
    return run;
  };

  it('classifies runs tagged by older rules again, but keeps a failed tag', async () => {
    const saved = { text: 'Saved.', tools: ['saveUserPreferencesTool'] };
    expect(
      (await load({ ...saved, labels: { outcome: 'escalated' } }))?.outcome,
    ).toBe('resolved');
    expect(
      (await load({ ...saved, labels: { outcome: 'failed' } }))?.outcome,
    ).toBe('failed');
    expect(
      (
        await load({
          ...saved,
          labels: { outcome: 'escalated', rules: OUTCOME_RULES },
        })
      )?.outcome,
    ).toBe('escalated');
  });

  it('prices guard tokens, which Mastra stores without a model', async () => {
    const name = 'mastra_model_total_input_tokens';
    const usage = (model: string | null, estimatedCost: number | null) => ({
      dimensions: { traceId: 'a', name, model },
      value: 1_000,
      estimatedCost,
    });
    const guard = guardCost(name, 1_000);
    expect(guard).toBeGreaterThan(0);
    expect(
      guardCost('mastra_model_total_output_tokens', 1_000),
    ).toBeGreaterThan(guard ?? 0);

    const run = await load({
      usage: [usage('claude-haiku-5-5', 0.002), usage(null, null)],
    });
    expect(run?.costUsd).toBeCloseTo(0.002 + (guard ?? 0), 8);
    // A named model without a price stays unpriced: it isn't a guard.
    const unknown = await load({ usage: [usage('new-model', null)] });
    expect(unknown?.costUsd).toBeNull();
  });
});
