import {
  APICallError,
  type LanguageModelV4CallOptions,
} from '@ai-sdk/provider';
import { describe, expect, it } from 'vitest';
import {
  chooseModel,
  createLoadTestDecisionModel,
  createLoadTestModel,
  fillerWords,
  minimalFromSchema,
  MockModelConfigSchema,
  mockModelEnabled,
  parseMockModelConfig,
} from './load-test-model';

const config = (overrides: Partial<Record<string, unknown>> = {}) =>
  MockModelConfigSchema.parse({
    ttftMs: 300,
    outputTokens: 4,
    tokensPerSecond: 10,
    ...overrides,
  });

/** Deterministic deps: a fixed random draw and a sleep that records delays. */
const deps = (draw = 0.99) => {
  const sleeps: number[] = [];
  return {
    sleeps,
    deps: {
      random: () => draw,
      sleep: async (ms: number) => {
        sleeps.push(ms);
      },
    },
  };
};

const call = (
  overrides: Partial<LanguageModelV4CallOptions> = {},
): LanguageModelV4CallOptions => ({
  prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hello there' }] }],
  ...overrides,
});

async function collect(stream: ReadableStream<unknown>) {
  const parts: { type: string; [key: string]: unknown }[] = [];
  for await (const part of stream as unknown as AsyncIterable<{
    type: string;
  }>) {
    parts.push(part);
  }
  return parts;
}

describe('mockModelEnabled', () => {
  it('is on only for LOAD_TEST_MOCK_MODEL=true, and never in production', () => {
    expect(mockModelEnabled({})).toBe(false);
    expect(mockModelEnabled({ LOAD_TEST_MOCK_MODEL: '1' })).toBe(false);
    expect(mockModelEnabled({ LOAD_TEST_MOCK_MODEL: 'true' })).toBe(true);
    expect(() =>
      mockModelEnabled({
        LOAD_TEST_MOCK_MODEL: 'true',
        NODE_ENV: 'production',
      }),
    ).toThrow(/not allowed/);
    // mastra dev: NODE_ENV=production, but MASTRA_DEV=true.
    expect(
      mockModelEnabled({
        LOAD_TEST_MOCK_MODEL: 'true',
        NODE_ENV: 'production',
        MASTRA_DEV: 'true',
      }),
    ).toBe(true);
  });
});

describe('parseMockModelConfig', () => {
  it('uses defaults for unset or empty variables', () => {
    expect(parseMockModelConfig({ MOCK_MODEL_TTFT_MS: '' })).toEqual({
      ttftMs: 400,
      outputTokens: 150,
      tokensPerSecond: 60,
      errorRate: 0,
      rateLimitRate: 0,
      retryAfterSeconds: 1,
    });
  });

  it('reads each variable', () => {
    expect(
      parseMockModelConfig({
        MOCK_MODEL_TTFT_MS: '50',
        MOCK_MODEL_OUTPUT_TOKENS: '20',
        MOCK_MODEL_TOKENS_PER_SECOND: '0',
        MOCK_MODEL_ERROR_RATE: '0.1',
        MOCK_MODEL_RATE_LIMIT_RATE: '0.25',
        MOCK_MODEL_RETRY_AFTER_SECONDS: '3',
      }),
    ).toEqual({
      ttftMs: 50,
      outputTokens: 20,
      tokensPerSecond: 0,
      errorRate: 0.1,
      rateLimitRate: 0.25,
      retryAfterSeconds: 3,
    });
  });

  it('names the variable that is wrong', () => {
    expect(() => parseMockModelConfig({ MOCK_MODEL_ERROR_RATE: '2' })).toThrow(
      /MOCK_MODEL_ERROR_RATE/,
    );
    expect(() => parseMockModelConfig({ MOCK_MODEL_TTFT_MS: 'fast' })).toThrow(
      /MOCK_MODEL_TTFT_MS/,
    );
  });
});

describe('minimalFromSchema', () => {
  it('builds the smallest valid value, preferring null', () => {
    expect(
      minimalFromSchema({
        type: 'object',
        required: ['flagged', 'reason', 'score', 'tags', 'kind', 'nested'],
        properties: {
          flagged: { type: 'boolean' },
          reason: { type: ['string', 'null'] },
          score: { type: 'number', minimum: 0.5 },
          tags: {
            type: 'array',
            items: { type: 'string', minLength: 2 },
            minItems: 1,
          },
          kind: { enum: ['a', 'b'] },
          nested: {
            anyOf: [{ type: 'object', properties: {} }, { type: 'null' }],
          },
          optional: { type: 'string' },
        },
      }),
    ).toEqual({
      flagged: false,
      reason: null,
      score: 0.5,
      tags: ['xx'],
      kind: 'a',
      nested: null,
    });
  });
});

describe('fillerWords', () => {
  it('returns exactly the requested number of words', () => {
    expect(fillerWords(3)).toEqual(['This', 'is', 'a']);
    expect(fillerWords(12)).toHaveLength(12);
  });
});

describe('createLoadTestModel', () => {
  it('streams after the TTFT, paced per token, with usage', async () => {
    const { deps: d, sleeps } = deps();
    const model = createLoadTestModel(
      'anthropic/claude-haiku-5-5',
      config(),
      d,
    );
    const { stream } = await model.doStream(call());
    const parts = await collect(stream);

    expect(parts.map((p) => p.type)).toEqual([
      'stream-start',
      'response-metadata',
      'text-start',
      'text-delta',
      'text-delta',
      'text-delta',
      'text-delta',
      'text-end',
      'finish',
    ]);
    expect(sleeps).toEqual([300, 100, 100, 100]);
    const text = parts
      .filter((p) => p.type === 'text-delta')
      .map((p) => p.delta)
      .join('');
    expect(text).toBe('This is a load-test');
    const finish = parts.at(-1) as unknown as {
      usage: { outputTokens: { total: number } };
    };
    expect(finish.usage.outputTokens.total).toBe(4);
  });

  it('generates the same reply without streaming', async () => {
    const { deps: d, sleeps } = deps();
    const result = await createLoadTestModel('m', config(), d).doGenerate(
      call(),
    );
    expect(result.content).toEqual([
      { type: 'text', text: 'This is a load-test' },
    ]);
    expect(sleeps).toEqual([300, 400]);
  });

  it('answers structured-output calls with a value that fits the schema', async () => {
    const { deps: d } = deps();
    const result = await createLoadTestModel('m', config(), d).doGenerate(
      call({
        responseFormat: {
          type: 'json',
          schema: {
            type: 'object',
            required: ['ok'],
            properties: { ok: { type: 'boolean' } },
          },
        },
      }),
    );
    expect(result.content).toEqual([{ type: 'text', text: '{"ok":false}' }]);
  });

  it('injects a 429 with retry-after, at once', async () => {
    const { deps: d, sleeps } = deps(0);
    const model = createLoadTestModel(
      'm',
      config({ rateLimitRate: 0.5, retryAfterSeconds: 7 }),
      d,
    );
    const error = await Promise.resolve(model.doStream(call())).catch(
      (e: unknown) => e,
    );
    expect(APICallError.isInstance(error)).toBe(true);
    expect(error).toMatchObject({
      statusCode: 429,
      isRetryable: true,
      responseHeaders: { 'retry-after': '7' },
    });
    expect(sleeps).toEqual([]);
  });

  it('injects a 500 after the TTFT, as a stream error part', async () => {
    const { deps: d, sleeps } = deps(0);
    const { stream } = await createLoadTestModel(
      'm',
      config({ errorRate: 0.5 }),
      d,
    ).doStream(call());
    const parts = await collect(stream);
    expect(parts.map((p) => p.type)).toEqual(['stream-start', 'error']);
    expect(parts[1]?.error).toMatchObject({ statusCode: 500 });
    expect(sleeps).toEqual([300]);
  });
});

describe('createLoadTestDecisionModel', () => {
  it('picks the first choice and the lowest values', async () => {
    const { deps: d, sleeps } = deps();
    const result = await createLoadTestDecisionModel('m', config(), d).doDecide(
      {
        state: [{ type: 'text', text: 'hi' }],
        questions: {
          route: { type: 'choice', criteria: { docs: null, summary: null } },
          ambiguous: { type: 'boolean' },
          level: { type: 'score', criteria: [null, null] },
        },
      },
    );
    expect(result.answers).toEqual({
      route: { type: 'choice', choice: 'docs' },
      ambiguous: { type: 'boolean', probability: 0 },
      level: { type: 'score', score: 0 },
    });
    expect(sleeps).toEqual([300]);
  });
});

describe('chooseModel', () => {
  it('returns the real model id when the mock is off', () => {
    expect(chooseModel('anthropic/claude-haiku-5-5')).toBe(
      'anthropic/claude-haiku-5-5',
    );
  });
});
