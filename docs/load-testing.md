# Load testing with the mock model

Set `LOAD_TEST_MOCK_MODEL=true` and every agent, guard detector, reranker and classifier model in `apps/mastra` is replaced by a fake model (`apps/mastra/src/mastra/lib/load-test-model.ts`). Requests still go through the real HTTP server, agents, processors, memory, Postgres and tracing. Only the provider call is fake, so a load test measures your stack without spending tokens or hitting Anthropic's rate limits. Eval judges are not affected.

This is the model side only. To generate load, send requests from any HTTP client, as in [What a first run showed](#what-a-first-run-showed).

## Settings

All in `apps/mastra/.env` (or the environment). Empty means the default.

| Variable                         | Default | What it does                                                              |
| -------------------------------- | ------- | ------------------------------------------------------------------------- |
| `LOAD_TEST_MOCK_MODEL`           | unset   | `true` turns the mock on. Refused in production (see below).              |
| `MOCK_MODEL_TTFT_MS`             | `400`   | Delay before the first token.                                             |
| `MOCK_MODEL_OUTPUT_TOKENS`       | `150`   | Length of each reply (one filler word = one token).                       |
| `MOCK_MODEL_TOKENS_PER_SECOND`   | `60`    | Streaming speed after the first token. `0` sends the whole reply at once. |
| `MOCK_MODEL_ERROR_RATE`          | `0`     | Share of calls (0 to 1) that fail with HTTP 500, after the TTFT.          |
| `MOCK_MODEL_RATE_LIMIT_RATE`     | `0`     | Share of calls that fail at once with HTTP 429.                           |
| `MOCK_MODEL_RETRY_AFTER_SECONDS` | `1`     | The `retry-after` header on injected 429s.                                |

A bad value stops the app at startup with an error naming the variable.

## How it behaves

- **Replies** are filler text and never call tools, so an agent run ends after one model step. The docs assistant tags such runs `escalated` (no source URL) in the [metrics](./observability.md).
- **Structured output** (the guard detectors, the reranker) gets the smallest value that fits the schema, with nullable fields set to null. The detectors find nothing and the reranker scores 0.
- **Decision models** (the triage classifier) pick the first choice, score 0 and answer `false`.
- **Errors** are real `APICallError`s marked retryable, so Mastra's own retries and backoff run as they would against the provider. Every call draws again, so retries can succeed.
- **Usage** is reported (input estimated as prompt characters / 4) under provider `mock` with the real model id. Cost estimates come out empty, because `mock` has no pricing.
- **Production guard:** the app refuses to start with the mock on when `NODE_ENV=production`, unless `MASTRA_DEV=true`. That follows Mastra's own rule (`mastra dev` runs its server with `NODE_ENV=production` and `MASTRA_DEV=true`).

## What a first run showed

With TTFT 250 ms, 40 tokens at 200 tokens/s and a 30% 429 rate, six docs-assistant requests all succeeded. One took 1.5 s with no faults; the others took 4.4 to 7 s because of Mastra's retry backoff.

The logs also showed `[PIIDetector] Detection agent failed, allowing content`. By default, Mastra's `PIIDetector` **fails open**: when its model call fails, it lets the content through unchecked. Both PII guards now fail closed (see [Guardrails](./guardrails.md)). With `MOCK_MODEL_RATE_LIMIT_RATE=1`, a question containing an email is blocked with a tripwire after about 6 s of retries, and no text is returned. Under load, expect guard failures to show up as blocked runs (outcome `failed` in the [metrics](./observability.md)), not as unredacted answers.
