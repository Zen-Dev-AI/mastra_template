# `evals/`

Quality tests for the AI parts. A unit test asks "did the code do the right thing?" and gets the same answer every time. An eval asks "was the answer good?", about output that is worded differently on every run.

## Files

| File                         | What it does                                              | Calls models? |
| ---------------------------- | --------------------------------------------------------- | ------------- |
| `docs-assistant-scorers.ts`  | Three judges, two gates and the pass marks                | Judges do     |
| `golden-dataset.ts`          | Loads and checks the [question set](./datasets/README.md) | No            |
| `ingest-corpus.ts`           | Ingests the pages the questions are about                 | No            |
| `retrieval.ts`               | Hit rate and MRR, as plain arithmetic                     | No            |
| `report.ts`, `sampling.ts`   | The terminal report; how many live answers to score       | No            |
| `index.ts`                   | One shared instance of each scorer                        | No            |
| `docs-assistant.eval.ts`     | The main check: gates and judges over the question set    | Yes           |
| `retrieval.eval.ts`          | Search alone: is the right page in the top 5?             | Reranker only |
| `docs-baseline.eval.ts`      | The same questions with no search. Report only            | Yes           |
| `governance.eval.ts`         | A confidential page must never reach a guest              | See below     |
| `docs-memory.eval.ts`        | Preferences and corrections carry over to later chats     | Yes           |
| `docs-generative-ui.eval.ts` | The right component for the right question                | Yes           |
| `mcp.eval.ts`                | A real fetch, and a search through the MCP server         | Reranker only |

`*.spec.ts` files run with `pnpm test`, offline. `*.eval.ts` files run with `pnpm eval`, and need Postgres, a network connection and an API key. Two Vitest configs keep them apart.

## Data flow: the main eval

```text
golden questions ──► ingest their pages (so the result doesn't depend on your local index)
        ▼
run the docs assistant on each question, 2 at a time
        ▼
gates (code)     did it search?   did it cite the right page?      must always pass
judges (model)   on topic?   backed by the passages?   admits gaps?   average ≥ 0.8
        ▼
verdict → terminal report + eval-reports/*.json


live answers ──► a 10% sample ──► two of the judges, in the background
```

## Key code

### Check in code what code can check

From `docs-assistant-scorers.ts`:

```ts
}).generateScore(({ run }) =>
  extractToolCalls(run.output).tools.includes(SEARCH_DOCS_TOOL_KEY) ? 1 : 0,
);
```

"Did it search?" is a fact, so no model is asked. Checks like this are free, exact and never change their mind. Keep judges for what code can't decide.

### Words instead of numbers

```ts
export const GRADE_SCORES = { good: 1, fair: 0.5, poor: 0 } as const;
```

Ask a model for a score out of 10 and you'll get 7 today and 8 tomorrow, because nobody defined either. The judge picks one of three described categories, and the code turns that into a number.

### Making "I don't know" a right answer

```ts
            good: 'If covered: gives the substance of the reference answer. If not covered: clearly says the docs do not cover it and does not answer from general knowledge.',
```

Some questions are deliberately not in the docs. Without them, an assistant that always produces something confident would score full marks.

## Not obvious from the code

- **Test search and answers separately.** When an answer is wrong, either the right passage wasn't found or it was found and used badly. `retrieval.eval.ts` tells you which.
- **Hit rate and MRR.** Hit rate asks whether the right page is in the top 5. MRR (mean reciprocal rank) asks how high: first place scores 1, second 0.5, third 0.33. Two searches can both hit every time and still differ in MRR.
- **Grounded is not the same as true.** The grounding judge compares the answer only with the passages it retrieved. A correct answer from the model's own knowledge fails, which is intended: nobody could check it.
- **The baseline does well on relevancy.** Without docs, the model still writes on-topic answers. The gap shows in coverage, where it answers questions it should have declined.
- **A judge has biases.** This one is a bigger model than the one it grades, but from the same family, so it may prefer that style. Compare its scores with each other over time; don't read one as a truth.
- **"Not scorable" isn't zero.** There's no expected page for an uncovered question, so the citation gate leaves it out of the average instead of failing it.
- **`scored` means failed here.** It's Mastra's verdict when the gates pass but a judge's average is too low. The test expects `passed`.
- **The corpus is ingested as `public` explicitly.** Re-ingesting keeps a page's classification. If an earlier run left one marked confidential, guests couldn't find it and the scores would drop for no visible reason.
- **Evals run one file at a time.** They share one index, and each one ingests into it.
- **`governance.eval.ts` isn't about quality.** It's a pass/fail security test. It's here because it needs a real database, and it cleans up after itself. Part of it skips the reranker; the part that goes through the agent's tool uses it.
- **Live scoring has no reference answer.** Real questions don't come with one, so the coverage judge can't run on them.
- **Small sets are noisy.** With 10 questions, one changed grade moves an average by 0.05 or 0.1. Run it again before believing a small change.

## Try it

```bash
pnpm eval
```

A full run makes well over a hundred model calls and takes a few minutes. To run one file:

```bash
pnpm --filter @repo/mastra exec vitest run --config vitest.evals.config.ts retrieval
```

A good exercise: remove "Always search before answering" from the docs assistant's instructions, run the main eval, and see which gate notices.

## Related

- [Testing](../../../../../docs/testing.md#evals-appsmastra): what each scorer checks, and its pass mark.
