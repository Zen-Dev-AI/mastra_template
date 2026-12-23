# `metrics/`

Answers one question: is the docs assistant worth what it costs? It labels each run by how it ended, then combines those labels with the cost and timing that Mastra already records.

## Files

| File             | What it does                                                                             |
| ---------------- | ---------------------------------------------------------------------------------------- |
| `run-outcome.ts` | The rules for `resolved`, `escalated` and `failed`, and the processor that tags each run |
| `load-runs.ts`   | Reads runs, tags, tools, tokens and cost from Mastra's storage                           |
| `run-report.ts`  | Plain arithmetic: totals, averages, percentiles                                          |
| `route.ts`       | `GET /metrics/docs-assistant?hours=24`                                                   |

## Data flow

```text
DURING A RUN
  Mastra records spans (what happened, how long) and token metrics
  TagRunOutcome adds one metric: docs_assistant_run_outcome { outcome, rules }

WHEN THE PAGE ASKS
  route → load-runs:  finished root spans in the window
                      + outcome tags + tools called + tokens and cost, joined by traceId
        → run-report: totals and P50 / P95
        → Zod check → JSON
```

Nothing is added up in advance. For local volumes that's simpler, and it means a changed rule applies to old runs too.

## The three outcomes

| Outcome     | Meaning                                                             | Who should look |
| ----------- | ------------------------------------------------------------------- | --------------- |
| `resolved`  | Answered with a source, or did what a memory request asked          | Nobody          |
| `escalated` | The docs don't cover it, no source was cited, or a guard blocked it | A person        |
| `failed`    | An error, a limit, a guard outage, or an empty answer               | An engineer     |

## Key code

### Dividing by what worked

From `run-report.ts`:

```ts
      perRun: runs.length > 0 ? total / runs.length : null,
      perResolved: outcomes.resolved > 0 ? total / outcomes.resolved : null,
```

The top of both fractions is the cost of **all** runs. A cheaper model that solves half as many questions looks better per run and may be worse per solved question. The second number is the one to compare.

### Not counting the cost twice

From `load-runs.ts`:

```ts
export const COST_METRICS = [
  'mastra_model_total_input_tokens',
  'mastra_model_total_output_tokens',
];
```

Mastra also stores detailed metrics (cached tokens, reasoning tokens), and each carries the same cost again. Adding up every row that has a cost would count it several times.

### Changing the rules without losing history

From `run-outcome.ts`:

```ts
export const OUTCOME_RULES = '2';
```

Each tag records which version of the rules made it. When the version doesn't match, the report ignores the tag and applies today's rules to the stored answer. Without this, a rule change would leave a chart that compares two different definitions.

## Not obvious from the code

- **Span, trace, metric.** A span is one timed operation. A trace is all the spans of one request. A metric is a number with labels. `traceId` is what joins them here.
- **A blocked run is never tagged.** The guard stops the run before the output processors, so there's no metric. The report finds the guard's name on the span instead.
- **"Blocked" and "broken" are separate.** If a guard's own model call fails, the run stops too, but that's an outage and counts as `failed`. The code tells them apart by Mastra's message text, so check it after upgrading Mastra.
- **Only the first sentence decides "not covered".** Good answers often end with "the docs don't mention X" about a side point. Checking the whole text marked good answers as escalated.
- **An old `failed` tag is kept.** The stored answer doesn't show that a run hit a limit, so that part can't be worked out again.
- **Guard tokens arrive without a price.** Mastra records them on the span that ran the guard, with no model name. `guardCost` prices them, and it can because every guard uses the same model.
- **Hidden calls are easy to miss.** Reranking makes about ten small model calls per search. Until those calls were given a `tracingContext`, a question's real cost was about three times the reported one.
- **Averages hide slow answers.** P50 is the typical wait. P95 is the wait that 1 in 20 people exceed. With few runs, P95 is simply the slowest one.
- **Time to first token starts at the model call.** The time spent in the input guards isn't in it, so a user waits longer than that number says.
- **Answers inside workflows aren't counted.** The report looks for runs where the docs assistant is the root span. In triage, the workflow is.
- **This is a heuristic.** `resolved` means "has a source and doesn't start with a refusal". Whether the answer is right is what [`evals/`](../evals/README.md) measures.

## Try it

```bash
curl "http://localhost:4111/metrics/docs-assistant?hours=24"
```

Or open the web app's Metrics page. Ask something the docs don't cover, such as the capital of Australia, and watch `escalated` go up.

## Related

- [Observability](../../../../../docs/observability.md): what Mastra records, and the Metrics page.
