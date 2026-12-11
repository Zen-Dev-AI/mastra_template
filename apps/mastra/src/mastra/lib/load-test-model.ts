import {
  APICallError,
  type Experimental_DecisionModelV4 as DecisionModelV4,
  type Experimental_DecisionModelV4Answer as DecisionModelV4Answer,
  type Experimental_DecisionModelV4Question as DecisionModelV4Question,
  type LanguageModelV4,
  type LanguageModelV4CallOptions,
  type LanguageModelV4StreamPart,
  type LanguageModelV4Usage,
} from '@ai-sdk/provider';
import { z } from 'zod';

/**
 * A fake language model for load testing: real HTTP, agent, memory and
 * storage paths, no provider calls and no token cost. Turned on with
 * LOAD_TEST_MOCK_MODEL=true; every agent, guard and reranker model then
 * goes through chooseModel() below. Eval judges stay real.
 *
 * It answers with filler text (one word per token), never calls tools,
 * and for structured-output calls returns the smallest value that fits
 * the schema (nullable fields null), so guard detectors find nothing.
 */

const rate = z.coerce.number().min(0).max(1);
const ms = z.coerce.number().int().min(0).max(600_000);

export const MockModelConfigSchema = z.object({
  /** Delay before the first token (and before a 500 is returned). */
  ttftMs: ms.default(400),
  /** Words of filler text per reply; one word counts as one token. */
  outputTokens: z.coerce.number().int().min(1).max(100_000).default(150),
  /** Streaming speed after the first token; 0 sends everything at once. */
  tokensPerSecond: z.coerce.number().min(0).max(100_000).default(60),
  /** Share of calls that fail with HTTP 500 (retryable). */
  errorRate: rate.default(0),
  /** Share of calls that fail at once with HTTP 429 and retry-after. */
  rateLimitRate: rate.default(0),
  /** retry-after on injected 429s, in seconds. */
  retryAfterSeconds: z.coerce.number().int().min(0).max(3_600).default(1),
});
export type MockModelConfig = z.infer<typeof MockModelConfigSchema>;

/** Environment variables, mapped to config fields. */
const ENV_KEYS = {
  ttftMs: 'MOCK_MODEL_TTFT_MS',
  outputTokens: 'MOCK_MODEL_OUTPUT_TOKENS',
  tokensPerSecond: 'MOCK_MODEL_TOKENS_PER_SECOND',
  errorRate: 'MOCK_MODEL_ERROR_RATE',
  rateLimitRate: 'MOCK_MODEL_RATE_LIMIT_RATE',
  retryAfterSeconds: 'MOCK_MODEL_RETRY_AFTER_SECONDS',
} as const satisfies Record<keyof MockModelConfig, string>;

type Env = Record<string, string | undefined>;

/**
 * Whether the mock is on. Refuses to run in production, using Mastra's own
 * rule: `mastra dev` runs its server with NODE_ENV=production but sets
 * MASTRA_DEV=true, which counts as development.
 */
export function mockModelEnabled(env: Env): boolean {
  const enabled = env.LOAD_TEST_MOCK_MODEL === 'true';
  const production = env.NODE_ENV === 'production' && env.MASTRA_DEV !== 'true';
  if (enabled && production) {
    throw new Error(
      'LOAD_TEST_MOCK_MODEL=true is not allowed with NODE_ENV=production.',
    );
  }
  return enabled;
}

/** Reads the MOCK_MODEL_* variables; empty ones use the defaults. */
export function parseMockModelConfig(env: Env): MockModelConfig {
  const raw = Object.fromEntries(
    Object.entries(ENV_KEYS)
      .map(([field, key]) => [field, env[key]?.trim()])
      .filter(([, value]) => value !== undefined && value !== ''),
  );
  const parsed = MockModelConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => {
        const field = String(issue.path[0]) as keyof MockModelConfig;
        return `${ENV_KEYS[field] ?? field}: ${issue.message}`;
      })
      .join('; ');
    throw new Error(`Invalid mock model settings: ${issues}`);
  }
  return parsed.data;
}

type JsonSchema = {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema | JsonSchema[];
  minItems?: number;
  minLength?: number;
  minimum?: number;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
};

/**
 * The smallest value that fits a JSON schema: null where null is allowed,
 * required properties only, empty arrays unless minItems says otherwise.
 */
export function minimalFromSchema(schema: unknown): unknown {
  const s = (schema ?? {}) as JsonSchema;
  if ('const' in s) {
    return s.const;
  }
  if (s.enum?.length) {
    return s.enum.includes(null) ? null : s.enum[0];
  }
  const options = s.anyOf ?? s.oneOf;
  if (options?.length) {
    const nullable = options.find((option) => option.type === 'null');
    return minimalFromSchema(nullable ?? options[0]);
  }
  if (s.allOf?.length) {
    return minimalFromSchema(s.allOf[0]);
  }
  const types = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  if (types.includes('null')) {
    return null;
  }
  switch (types[0] ?? (s.properties ? 'object' : undefined)) {
    case 'object':
      return Object.fromEntries(
        (s.required ?? []).map((key) => [
          key,
          minimalFromSchema(s.properties?.[key]),
        ]),
      );
    case 'array': {
      const item = Array.isArray(s.items) ? s.items[0] : s.items;
      return Array.from({ length: s.minItems ?? 0 }, () =>
        minimalFromSchema(item),
      );
    }
    case 'string':
      return 'x'.repeat(s.minLength ?? 0);
    case 'number':
    case 'integer':
      return s.minimum ?? 0;
    case 'boolean':
      return false;
    default:
      return null;
  }
}

/** Filler reply of exactly `tokens` words. */
export function fillerWords(tokens: number): string[] {
  const words = [
    'This',
    'is',
    'a',
    'load-test',
    'reply',
    'from',
    'the',
    'mock',
    'model.',
  ];
  return Array.from(
    { length: tokens },
    (_, i) => words[i % words.length] ?? 'token',
  );
}

/** Rough prompt size (characters / 4), for the usage the mock reports. */
function estimateInputTokens(options: LanguageModelV4CallOptions): number {
  return Math.ceil(JSON.stringify(options.prompt).length / 4);
}

function usage(input: number, output: number): LanguageModelV4Usage {
  return {
    inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning: 0 },
  };
}

export interface MockModelDeps {
  random: () => number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const defaultDeps: MockModelDeps = {
  random: Math.random,
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (ms <= 0) {
        resolve();
        return;
      }
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(signal.reason);
        },
        { once: true },
      );
    }),
};

const MOCK_URL = 'https://mock-model.invalid/v1/messages';

function injectedError(
  kind: 'rate-limit' | 'server',
  config: MockModelConfig,
): APICallError {
  return kind === 'rate-limit'
    ? new APICallError({
        message: 'Mock model: rate limited (injected 429).',
        url: MOCK_URL,
        requestBodyValues: {},
        statusCode: 429,
        responseHeaders: { 'retry-after': String(config.retryAfterSeconds) },
        isRetryable: true,
      })
    : new APICallError({
        message: 'Mock model: server error (injected 500).',
        url: MOCK_URL,
        requestBodyValues: {},
        statusCode: 500,
        isRetryable: true,
      });
}

/** A LanguageModelV4 that behaves as configured; `modelId` names the real model it stands in for. */
export function createLoadTestModel(
  modelId: string,
  config: MockModelConfig,
  deps: MockModelDeps = defaultDeps,
): LanguageModelV4 {
  /** Decides the call's fate up front, so retries see a fresh draw. */
  const fate = (): 'ok' | 'rate-limit' | 'server' => {
    if (deps.random() < config.rateLimitRate) {
      return 'rate-limit';
    }
    return deps.random() < config.errorRate ? 'server' : 'ok';
  };

  const replyText = (options: LanguageModelV4CallOptions) =>
    options.responseFormat?.type === 'json'
      ? JSON.stringify(minimalFromSchema(options.responseFormat.schema))
      : fillerWords(config.outputTokens).join(' ');

  const msPerToken =
    config.tokensPerSecond > 0 ? 1_000 / config.tokensPerSecond : 0;

  return {
    specificationVersion: 'v4',
    provider: 'mock',
    modelId,
    supportedUrls: {},

    async doGenerate(options) {
      const outcome = fate();
      if (outcome === 'rate-limit') {
        throw injectedError(outcome, config);
      }
      await deps.sleep(config.ttftMs, options.abortSignal);
      if (outcome === 'server') {
        throw injectedError(outcome, config);
      }
      const text = replyText(options);
      const outputTokens = text.split(' ').length;
      await deps.sleep(msPerToken * outputTokens, options.abortSignal);
      return {
        content: [{ type: 'text', text }],
        finishReason: { unified: 'stop', raw: 'end_turn' },
        usage: usage(estimateInputTokens(options), outputTokens),
        warnings: [],
        response: { modelId, timestamp: new Date() },
      };
    },

    async doStream(options) {
      const outcome = fate();
      if (outcome === 'rate-limit') {
        throw injectedError(outcome, config);
      }
      const text = replyText(options);
      const words = text.split(' ');
      const inputTokens = estimateInputTokens(options);
      const { sleep } = deps;

      const stream = new ReadableStream<LanguageModelV4StreamPart>({
        async start(controller) {
          try {
            controller.enqueue({ type: 'stream-start', warnings: [] });
            await sleep(config.ttftMs, options.abortSignal);
            if (outcome === 'server') {
              controller.enqueue({
                type: 'error',
                error: injectedError(outcome, config),
              });
              controller.close();
              return;
            }
            controller.enqueue({
              type: 'response-metadata',
              modelId,
              timestamp: new Date(),
            });
            controller.enqueue({ type: 'text-start', id: 'text-0' });
            for (const [index, word] of words.entries()) {
              if (index > 0) {
                await sleep(msPerToken, options.abortSignal);
              }
              controller.enqueue({
                type: 'text-delta',
                id: 'text-0',
                delta: index === 0 ? word : ` ${word}`,
              });
            }
            controller.enqueue({ type: 'text-end', id: 'text-0' });
            controller.enqueue({
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'end_turn' },
              usage: usage(inputTokens, words.length),
            });
            controller.close();
          } catch (error) {
            controller.error(error);
          }
        },
      });
      return { stream };
    },
  };
}

/** The answer the mock decision model gives: the first or lowest option. */
export function minimalAnswer(
  question: DecisionModelV4Question,
): DecisionModelV4Answer {
  switch (question.type) {
    case 'choice':
      return {
        type: 'choice',
        choice: Object.keys(question.criteria)[0] ?? '',
      };
    case 'score':
      return { type: 'score', score: 0 };
    case 'boolean':
      return { type: 'boolean', probability: 0 };
    case 'box':
      return { type: 'box', box: { top: 0, bottom: 0, left: 0, right: 0 } };
  }
}

/** A decision model (classifiers, judges) with the same latency and faults. */
export function createLoadTestDecisionModel(
  modelId: string,
  config: MockModelConfig,
  deps: MockModelDeps = defaultDeps,
): DecisionModelV4 {
  return {
    specificationVersion: 'v4',
    provider: 'mock',
    modelId,
    supportedQuestionTypes: ['choice', 'score', 'boolean', 'box'],
    async doDecide({ questions, abortSignal }) {
      if (deps.random() < config.rateLimitRate) {
        throw injectedError('rate-limit', config);
      }
      await deps.sleep(config.ttftMs, abortSignal);
      if (deps.random() < config.errorRate) {
        throw injectedError('server', config);
      }
      return {
        answers: Object.fromEntries(
          Object.entries(questions).map(([id, question]) => [
            id,
            minimalAnswer(question),
          ]),
        ),
        warnings: [],
        response: { modelId, timestamp: new Date() },
      };
    },
  };
}

const enabled = mockModelEnabled(process.env);
const config = enabled ? parseMockModelConfig(process.env) : undefined;
const mocks = new Map<string, LanguageModelV4>();

/**
 * The model to use for a "provider/model" id: the id itself normally, or
 * a mock standing in for it when LOAD_TEST_MOCK_MODEL=true.
 */
export function chooseModel(id: string): string | LanguageModelV4 {
  if (!config) {
    return id;
  }
  let mock = mocks.get(id);
  if (!mock) {
    mock = createLoadTestModel(id, config);
    mocks.set(id, mock);
  }
  return mock;
}

/**
 * The decision model to use: `real()` normally, or a mock standing in for
 * `id` when LOAD_TEST_MOCK_MODEL=true.
 */
export function chooseDecisionModel<T>(
  id: string,
  real: () => T,
): T | DecisionModelV4 {
  return config ? createLoadTestDecisionModel(id, config) : real();
}
