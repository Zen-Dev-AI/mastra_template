import type { ProcessOutputResultArgs } from '@mastra/core/processors';
import { describe, expect, it, vi } from 'vitest';
import {
  classifyCompletedRun,
  outcomeForTripwire,
  RUN_OUTCOME_METRIC,
  TagRunOutcome,
} from './run-outcome';

describe('classifyCompletedRun', () => {
  it('resolves a sourced answer', () => {
    expect(
      classifyCompletedRun({
        text: 'Use .parallel().\n\nSources: https://mastra.ai/docs/workflows/control-flow',
        finishReason: 'stop',
      }),
    ).toBe('resolved');
  });

  it('escalates "the docs don\'t cover it" and unsourced answers', () => {
    expect(
      classifyCompletedRun({
        text: "The ingested docs don't cover Helm charts. https://mastra.ai/x",
        finishReason: 'stop',
      }),
    ).toBe('escalated');
    expect(
      classifyCompletedRun({ text: 'Probably yes.', finishReason: 'stop' }),
    ).toBe('escalated');
  });

  it('fails on a step limit or an empty answer', () => {
    expect(
      classifyCompletedRun({
        text: 'https://a.test',
        finishReason: 'tool-calls',
      }),
    ).toBe('failed');
    expect(classifyCompletedRun({ text: ' ', finishReason: 'stop' })).toBe(
      'failed',
    );
  });
});

describe('outcomeForTripwire', () => {
  it('escalates safety blocks and fails limits', () => {
    expect(outcomeForTripwire('prompt-injection-detector')).toBe('escalated');
    expect(outcomeForTripwire('block-injected-passages')).toBe('escalated');
    expect(outcomeForTripwire('cap-run-spend')).toBe('failed');
    expect(outcomeForTripwire('stop-repeated-tool-failure')).toBe('failed');
    expect(outcomeForTripwire(undefined)).toBe('failed');
  });

  it('counts a guard whose own model call failed as failed, not escalated', () => {
    expect(
      outcomeForTripwire(
        'pii-detector',
        'PII detection failed because the internal model call failed',
      ),
    ).toBe('failed');
    expect(
      outcomeForTripwire(
        'block-injected-passages',
        'Blocked: a retrieved passage looks like a prompt injection (Prompt injection detection failed because the internal model call failed).',
      ),
    ).toBe('failed');
    expect(outcomeForTripwire('pii-detector', 'Blocked: PII detected')).toBe(
      'escalated',
    );
  });
});

describe('TagRunOutcome', () => {
  it('emits the outcome metric and keeps the messages', () => {
    const emit = vi.fn();
    const messages: unknown[] = [];
    const out = new TagRunOutcome().processOutputResult({
      result: { text: 'See https://a.test', finishReason: 'stop' },
      messages,
      metrics: { emit },
    } as unknown as ProcessOutputResultArgs);
    expect(out).toBe(messages);
    expect(emit).toHaveBeenCalledWith(RUN_OUTCOME_METRIC, 1, {
      outcome: 'resolved',
    });
  });
});
