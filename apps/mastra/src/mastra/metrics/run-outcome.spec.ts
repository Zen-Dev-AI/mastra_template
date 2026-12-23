import type { ProcessOutputResultArgs } from '@mastra/core/processors';
import { describe, expect, it, vi } from 'vitest';
import {
  classifyCompletedRun,
  OUTCOME_RULES,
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

  it.each([
    "I couldn't find the answer in the ingested docs. Searched: https://mastra.ai/x",
    'I couldn’t find anything about that. https://mastra.ai/x',
    "I can't answer either part from the ingested docs. https://mastra.ai/x",
  ])('escalates an answer that opens with "not found": %s', (text) => {
    expect(classifyCompletedRun({ text, finishReason: 'stop' })).toBe(
      'escalated',
    );
  });

  it.each([
    "In `.branch()`, every true condition runs its step. The docs don't say anything about order. https://mastra.ai/x",
    "The docs describe each one by the task it fits, though they don't give a rule. The docs don't mention cost. https://mastra.ai/x",
  ])('resolves a sourced answer with a side note: %s', (text) => {
    expect(classifyCompletedRun({ text, finishReason: 'stop' })).toBe(
      'resolved',
    );
  });

  it('resolves a carried-out memory request, but not a question without a source', () => {
    const run = (tools: string[]) =>
      classifyCompletedRun({ text: 'Saved.', finishReason: 'stop', tools });
    expect(run(['saveUserPreferencesTool'])).toBe('resolved');
    expect(run(['forgetUserMemoryTool'])).toBe('resolved');
    expect(run(['saveUserPreferencesTool:failed'])).toBe('escalated');
    expect(run(['searchDocsTool', 'saveUserPreferencesTool'])).toBe(
      'escalated',
    );
    expect(run([])).toBe('escalated');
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
      rules: OUTCOME_RULES,
    });
  });

  it('reads from the steps whether a memory tool saved', () => {
    const outcome = (payload: object) => {
      const emit = vi.fn();
      new TagRunOutcome().processOutputResult({
        result: {
          text: 'Done.',
          finishReason: 'stop',
          steps: [{ toolResults: [{ payload }] }],
        },
        messages: [],
        metrics: { emit },
      } as unknown as ProcessOutputResultArgs);
      return emit.mock.calls[0]?.[2].outcome;
    };
    const toolName = 'forgetUserMemoryTool';
    expect(outcome({ toolName, result: { saved: true } })).toBe('resolved');
    expect(outcome({ toolName, result: { saved: false } })).toBe('escalated');
    expect(outcome({ toolName, result: 'boom', isError: true })).toBe(
      'escalated',
    );
  });
});
