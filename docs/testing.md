# Testing

This monorepo combines **Vitest 4** for fast unit tests and **Playwright** for end-to-end browser and API contract tests.

## Unit Tests (`Vitest`)

- Configured in `apps/api/vitest.config.ts` with `globals: true` and Vite 8 `resolve.tsconfigPaths: true`.
- Unit tests live alongside source files as `*.spec.ts` (excluded from production builds by `apps/api/tsconfig.build.json`).
- **Database tests use PGlite** (Postgres compiled to WASM, in memory). `createTestDb()` from `@repo/db/testing` returns a fully migrated Drizzle `db`, a `reset()` that empties every table, and `close()`. No Docker needed:

  ```ts
  import { createTestDb, type TestDb } from '@repo/db/testing';

  let testDb: TestDb;
  beforeAll(async () => {
    testDb = await createTestDb();
  });
  afterAll(() => testDb.close());
  beforeEach(() => testDb.reset());
  ```

  The starter's removed Todos slice used this in `todos.service.spec.ts` (find it with `git log --diff-filter=D --oneline -- apps/api/src/todos`). `@repo/db/testing` is a separate entry point, so production code never loads PGlite; a workspace that uses it adds `@electric-sql/pglite` as a devDependency.

Run all unit tests via Turborepo:

```bash
pnpm test
```

Run in watch mode for the API:

```bash
pnpm --filter @repo/api test:watch
```

## Evals (`apps/mastra`)

Unit tests check code. Evals check answer quality, which changes with the model, the prompt and the indexed docs. The docs assistant has an eval gate: `pnpm eval` runs it on a golden set and fails when a score drops below its threshold.

### What is scored

Everything lives in `apps/mastra/src/mastra/evals/`.

| Scorer                           | Kind                    | What it checks                                                                                                         | Threshold        |
| -------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `docs-searched-before-answering` | gate (code)             | The agent called the docs search tool.                                                                                 | must average 1.0 |
| `docs-cites-expected-source`     | gate (code)             | A covered answer cites the expected source URL. Skipped (`notScorable`) for uncovered items.                           | must average 1.0 |
| `docs-answer-relevancy`          | judge                   | The answer addresses the question.                                                                                     | >= 0.8           |
| `docs-answer-grounding`          | judge                   | Every claim is supported by the passages the agent retrieved.                                                          | >= 0.8           |
| `docs-coverage-handling`         | judge (golden set only) | Covered questions get the reference answer; uncovered ones get "the docs don't cover this", not an answer from memory. | >= 0.8           |

- **Judges grade in categories** (`good`, `fair`, `poor`, mapped to 1, 0.5 and 0), using Mastra's `createClassifierScorer` with one question per classifier. Categories are easier to define and apply consistently than a 1-10 number.
- **Judge model:** `claude-sonnet-5-5` (`JUDGE_MODEL_ID`). It is a bigger model than the Haiku agent, but the same family, so it may favour Claude-style answers (self-preference bias). A judge from another provider would avoid that; it needs another key.
- The thresholds are `DOCS_EVAL_THRESHOLDS` in `docs-assistant-scorers.ts`. Raise them as the agent improves.

### Golden dataset

`evals/datasets/docs-assistant.golden.v1.json` holds the questions, each with an expected answer and, for covered questions, the expected source URL. Items with `covered: false` are deliberately outside the docs. It also lists its `corpus`: the pages the eval ingests before it runs, so results don't depend on what is in your local index.

The file is versioned. When an item changes meaning, copy it to `.v2.json`, bump `version` and point `DOCS_ASSISTANT_GOLDEN_V1` (or a new constant) at it, so old reports stay comparable. `golden-dataset.ts` validates the file with Zod (unique ids, sources inside the corpus).

### Running

Needs Postgres (`docker compose up -d`, migrated) and `ANTHROPIC_API_KEY` in `apps/mastra/.env`.

```bash
pnpm eval
```

It runs seven eval files, one at a time:

| File                         | What it checks                                                                                                                                                                                   | Fails when                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `docs-assistant.eval.ts`     | The agent's answers, with the gates and judges above.                                                                                                                                            | the verdict isn't `passed`                               |
| `retrieval.eval.ts`          | Search alone, no agent: is each covered question's expected page in the top 5? Vector-only and reranked, side by side (hit rate and MRR).                                                        | reranked hit rate < `RETRIEVAL_HIT_RATE_THRESHOLD` (0.8) |
| `docs-baseline.eval.ts`      | The no-RAG baseline (`docs-baseline` agent: same model, no search tool) on the same questions and judges, for comparison.                                                                        | never (report only)                                      |
| `governance.eval.ts`         | Role filters against the real index: a page ingested as `confidential` is hidden from guests and employees and found by admins; an unknown role fails. See [Governance](./governance.md).        | any check fails                                          |
| `mcp.eval.ts`                | A real fetch through the pinned MCP fetch server (needs `uvx`), blocked URLs refused, and a search through the docs MCP server. See [MCP](./mcp.md).                                             | any check fails                                          |
| `docs-memory.eval.ts`        | Six cases: preferences and corrections carry over to a later chat, forgetting works, and a guest never gets what an admin's chat saved. See [Memory across runs](./memory-across-runs.md#tests). | any check fails                                          |
| `docs-generative-ui.eval.ts` | Seven questions: does the answer use the right component, or plain text when none fits? See [Generative UI](./generative-ui.md#tests-and-eval).                                                  | any check fails                                          |

The docs assistant eval asks each question, scores the answers and fails unless the verdict is `passed`. A judge below its threshold gives the verdict `scored`, which also fails. The full result, with each item's answer and scores, is written to `apps/mastra/eval-reports/docs-assistant-golden.v<version>.json` (git-ignored). Scores are also stored in `mastra.mastra_scorers` with source `TEST` (and as observability score events in `mastra.mastra_score_events`), and show in Studio under the scorers.

The retrieval and baseline results go to `eval-reports/retrieval.v<version>.json` and `eval-reports/docs-baseline.v<version>.json`. The memory eval (`docs-memory.eval.ts`, [details](./memory-across-runs.md#tests)) writes `eval-reports/docs-memory.v2.json`. The generative UI eval (`docs-generative-ui.eval.ts`, [details](./generative-ui.md#tests-and-eval)) writes `eval-reports/docs-generative-ui.v2.json`.

Read the baseline report next to the docs assistant's. The relevancy judge only checks that an answer is on topic, so the baseline scores well there. The gap shows in coverage handling: without the docs, the model answers questions the docs don't cover, and it can't cite a source. Grounding and the gates are left out for the baseline, because it retrieves nothing.

A full run takes a few minutes. These three files make about 150 model calls:

- Docs assistant: 10 Haiku answers and 30 Sonnet judgements.
- Baseline: 10 Haiku answers and 20 Sonnet judgements.
- Retrieval: one Haiku reranker call per candidate, so 8 questions × 10 candidates.

The memory eval (14 chat turns and one Sonnet judgement) and the generative UI eval (7 answers) add to that. Each of their turns can take several model calls, because the agent also calls tools, reranks search results and runs its guards.

`pnpm eval` is separate from `pnpm test`: unit tests stay offline and deterministic, and mock the judge (`docs-assistant-scorers.spec.ts` passes a fake decision model).

### Live scoring

The relevancy and grounding judges are also attached to the docs assistant (`scorers` on the agent), so they grade a sample of real answers in the background without slowing the reply. `DOCS_ASSISTANT_SCORE_SAMPLE_RATE` (0 to 1, default `0.1`) sets the share; Mastra decides per trace, so the same trace always gets the same decision. Live scores are stored with source `LIVE`. Coverage handling isn't live, because it needs ground truth.

## Playwright E2E Tests (`apps/e2e`)

Playwright tests live in `apps/e2e/tests/` and are configured in `apps/e2e/playwright.config.ts`:

- **Isolated from dev, no Docker:** settings live in `apps/e2e/setup/env.ts`. The suite starts its own servers (`@repo/api` on `http://localhost:3101`, `@repo/web` on `http://localhost:3100`) and never reuses running ones, so it is safe to run while `pnpm dev` is up.
- **Global setup (`apps/e2e/setup/global-setup.ts`):** starts a migrated in-memory PGlite and serves it over TCP on `127.0.0.1:5434` with `@electric-sql/pglite-socket`. The API under test and the fixtures connect to it with their normal Postgres driver. It is discarded when the run ends.
- **Database Fixture (`apps/e2e/fixtures/db.fixture.ts`):** Extends `@playwright/test` with `db` and `resetDb` fixtures using `createDb()` from `@repo/db`. Each test empties every table in the public schema (`TRUNCATE ... RESTART IDENTITY CASCADE`) for deterministic runs.
- **Contract Assertions:** API tests parse responses with Zod schemas imported from `@repo/contracts` (for example `ApiErrorResponseSchema` in `apps/e2e/tests/smoke.spec.ts`).

### Running E2E Tests Locally

1. Install Chromium (first time only):
   ```bash
   pnpm --filter @repo/e2e exec playwright install chromium
   ```
2. Build shared packages and run Playwright:
   ```bash
   pnpm build
   pnpm test:e2e
   ```
3. To debug interactively with Playwright UI:
   ```bash
   pnpm --filter @repo/e2e test:e2e:ui
   ```
