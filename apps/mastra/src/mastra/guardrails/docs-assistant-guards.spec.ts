import { APICallError } from '@ai-sdk/provider';
import type { MastraDBMessage } from '@mastra/core/agent';
import { PIIDetector } from '@mastra/core/processors';
import { describe, expect, it, vi } from 'vitest';
import {
  createLoadTestModel,
  MockModelConfigSchema,
} from '../lib/load-test-model';
import {
  DEFAULT_MAX_RUN_COST_USD,
  parseMaxRunCost,
  piiRedaction,
} from './docs-assistant-guards';

describe('parseMaxRunCost', () => {
  it('uses the default when unset', () => {
    expect(parseMaxRunCost(undefined)).toBe(DEFAULT_MAX_RUN_COST_USD);
    expect(parseMaxRunCost('')).toBe(DEFAULT_MAX_RUN_COST_USD);
  });

  it('accepts a positive number', () => {
    expect(parseMaxRunCost('0.2')).toBe(0.2);
  });

  it('rejects zero, negatives and text', () => {
    expect(() => parseMaxRunCost('0')).toThrow(/positive/);
    expect(() => parseMaxRunCost('-1')).toThrow(/positive/);
    expect(() => parseMaxRunCost('cheap')).toThrow(/positive/);
  });
});

describe('PII redaction when its model call fails', () => {
  /**
   * A guard model whose every call fails at once. Not retryable, so the
   * test doesn't wait out Mastra's retry backoff; the live load test covers
   * retried 429s (docs/load-testing.md).
   */
  const base = createLoadTestModel(
    'anthropic/claude-haiku-5-5',
    MockModelConfigSchema.parse({}),
  );
  const fail = () =>
    Promise.reject(
      new APICallError({
        message: 'Guard model unavailable.',
        url: 'https://mock-model.invalid/v1/messages',
        requestBodyValues: {},
        statusCode: 503,
        isRetryable: false,
      }),
    );
  const unavailable = { ...base, doGenerate: fail, doStream: fail };

  const question: MastraDBMessage = {
    id: 'm1',
    role: 'user',
    createdAt: new Date(),
    content: {
      format: 2,
      parts: [{ type: 'text', text: 'My email is jane@example.com' }],
    },
  };

  const run = (detector: PIIDetector) => {
    const abort = vi.fn((reason?: string): never => {
      throw new Error(reason);
    });
    const result = detector.processInput({ messages: [question], abort });
    return { abort, result };
  };

  it('stops the run instead of passing unredacted text', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { abort, result } = run(
      new PIIDetector({ ...piiRedaction, model: unavailable }),
    );

    await expect(result).rejects.toThrow(/PII detection failed/);
    expect(abort).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("control: Mastra's default ('warn') lets the text through", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { abort, result } = run(
      new PIIDetector({
        ...piiRedaction,
        model: unavailable,
        errorStrategy: 'warn',
      }),
    );

    const [message] = await result;
    expect(abort).not.toHaveBeenCalled();
    expect(JSON.stringify(message)).toContain('jane@example.com');
    warn.mockRestore();
  });
});
