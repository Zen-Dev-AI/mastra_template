import type { ProcessInputStepArgs } from '@mastra/core/processors';
import { describe, expect, it, vi } from 'vitest';
import { CapRunSpend, runSpend } from './run-spend';

const MODEL = 'anthropic/claude-haiku-5-5';
const step = (inputTokens: number, outputTokens: number) => ({
  usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
});

describe('runSpend', () => {
  it('is zero before any step', () => {
    expect(runSpend([], MODEL)).toEqual({ cost: 0, partial: false });
  });

  it('adds up the steps', () => {
    const one = runSpend([step(1_000, 100)], MODEL).cost;
    expect(one).toBeGreaterThan(0);
    expect(
      runSpend([step(1_000, 100), step(1_000, 100)], MODEL).cost,
    ).toBeCloseTo(one * 2, 10);
  });

  it('marks unknown models as partial', () => {
    expect(runSpend([step(1_000, 100)], 'nobody/no-such-model')).toEqual({
      cost: 0,
      partial: true,
    });
  });
});

describe('CapRunSpend', () => {
  const run = (cap: number, steps: unknown[]) => {
    const abort = vi.fn((reason?: string): never => {
      throw new Error(reason);
    });
    const call = () =>
      new CapRunSpend(cap, MODEL).processInputStep({
        steps,
        abort,
      } as unknown as ProcessInputStepArgs);
    return { call, abort };
  };

  it('stops once the cap is reached', () => {
    expect(run(0.000001, [step(10_000, 1_000)]).call).toThrow(/spend cap/);
  });

  it('lets the first step and cheap runs through', () => {
    const first = run(0.000001, []);
    first.call();
    expect(first.abort).not.toHaveBeenCalled();
    const cheap = run(1, [step(1_000, 100)]);
    cheap.call();
    expect(cheap.abort).not.toHaveBeenCalled();
  });
});
