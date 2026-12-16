import { describe, expect, it } from 'vitest';
import {
  buildRunReport,
  emptyTokens,
  percentile,
  type RunObservation,
} from './run-report';

describe('percentile', () => {
  it('uses nearest rank', () => {
    const values = [5, 1, 4, 2, 3];
    expect(percentile(values, 0.5)).toBe(3);
    expect(percentile(values, 0.95)).toBe(5);
    expect(percentile([7], 0.95)).toBe(7);
    expect(percentile([], 0.5)).toBeNull();
  });
});

const run = (overrides: Partial<RunObservation>): RunObservation => ({
  traceId: 't',
  outcome: 'resolved',
  durationMs: 1_000,
  timeToFirstTokenMs: 100,
  costUsd: 0.01,
  tokens: { ...emptyTokens(), input: 100, output: 10 },
  ...overrides,
});

describe('buildRunReport', () => {
  const window = {
    start: new Date('2026-01-01T00:00:00Z'),
    end: new Date('2026-01-02T00:00:00Z'),
  };

  it('computes cost per resolved task across all runs', () => {
    const report = buildRunReport(
      [
        run({ outcome: 'resolved', costUsd: 0.01 }),
        run({ outcome: 'escalated', costUsd: 0.02 }),
        run({
          outcome: 'failed',
          costUsd: null,
          durationMs: 3_000,
          timeToFirstTokenMs: null,
        }),
        run({ outcome: 'resolved', costUsd: 0.01 }),
      ],
      window,
    );
    expect(report.runs).toBe(4);
    expect(report.outcomes).toEqual({ resolved: 2, escalated: 1, failed: 1 });
    expect(report.cost.total).toBeCloseTo(0.04);
    expect(report.cost.perResolved).toBeCloseTo(0.02);
    expect(report.cost.perRun).toBeCloseTo(0.01);
    expect(report.tokens).toEqual({ ...emptyTokens(), input: 400, output: 40 });
    expect(report.latencyMs.total).toEqual({ p50: 1_000, p95: 3_000 });
    expect(report.latencyMs.timeToFirstToken).toEqual({ p50: 100, p95: 100 });
    expect(report.window.start).toBe('2026-01-01T00:00:00.000Z');
  });

  it('has nulls when nothing ran or nothing resolved', () => {
    const report = buildRunReport([], window);
    expect(report.cost).toMatchObject({
      total: 0,
      perRun: null,
      perResolved: null,
    });
    expect(report.latencyMs.total).toEqual({ p50: null, p95: null });
  });
});
