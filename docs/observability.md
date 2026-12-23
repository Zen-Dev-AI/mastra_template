# Observability: cost, outcomes and latency

Mastra traces every agent and workflow run and stores the traces in Postgres (`PostgresStoreVNext`, `mastra` schema; see [Guardrails](./guardrails.md#design-notes) for why that store). Studio shows them under **Observability** at `http://localhost:4111`.

## What Mastra records on its own

These are built in. Nothing in this repo emits them.

| Data                  | Where                                                                                                                                                                                                                                                                       | Notes                                                                                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tokens per model call | metrics `mastra_model_total_input_tokens`, `mastra_model_input_text_tokens`, `mastra_model_input_cache_read_tokens`, `mastra_model_input_cache_write_tokens`, `mastra_model_total_output_tokens`, `mastra_model_output_text_tokens`, `mastra_model_output_reasoning_tokens` | Cache and reasoning metrics only appear when the provider reports them.                                                                                     |
| Estimated cost        | `estimatedCost` on the token metrics                                                                                                                                                                                                                                        | Priced from Mastra's bundled models.dev snapshot. The detailed metrics carry the same cost as the totals, so add up cost from the two `total` metrics only. |
| Durations             | metrics `mastra_agent_duration_ms`, `mastra_model_duration_ms`, `mastra_tool_duration_ms`, …                                                                                                                                                                                |                                                                                                                                                             |
| Time to first token   | `timeToFirstTokenMs` on each agent run span                                                                                                                                                                                                                                 | Measured from the start of the model call that streamed the first chunk, so it leaves out the time the input guards take.                                   |

The metrics are in `mastra.mastra_metric_events` and the spans in `mastra.mastra_span_events`. Both are append-only and partitioned by day.

## What this repo adds

**Outcome tag.** `TagRunOutcome` (`apps/mastra/src/mastra/metrics/run-outcome.ts`) is an output processor on the docs assistant. It emits a `docs_assistant_run_outcome` metric (value 1, label `outcome`) on the run's trace:

| Outcome     | Meaning                                                                                                                                                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolved`  | Answered from the docs with a source URL, or carried out a memory request (saved or cleared a preference) and nothing else.                                                                                 |
| `escalated` | Needs a person or another source. Either the answer opens by saying the docs don't cover the question, or it cites no source, or a safety guard (prompt injection, injected passages, PII) stopped the run. |
| `failed`    | An error; a limit (spend cap, repeated tool failure, step limit); a guard whose own model call failed; or no usable answer.                                                                                 |

A run a guard stops never reaches the output processor. The report reads the guard from the run span's `tripwireAbort` instead. A guard that stopped the run because its own model call failed (a provider outage or rate limit, since the guards fail closed) counts as `failed`, not `escalated`: nothing there needs review.

Only the answer's first sentence is checked for "the docs don't cover this": full answers often add "the docs don't mention X" about a side point.

The tag also carries a `rules` label (`OUTCOME_RULES`). Raise it when the rules change. The report then classifies older and untagged runs again, from the answer stored on the span and the tools the run called, so history follows the current rules. A stored `failed` tag is kept, because the stored answer doesn't show that a run stopped early.

**Report route.** `GET http://localhost:4111/metrics/docs-assistant?hours=24` (1 to 720 hours) returns `DocsAssistantRunReport` from `@repo/contracts/mastra`:

```json
{
  "runs": 22,
  "outcomes": { "resolved": 11, "escalated": 11, "failed": 0 },
  "cost": {
    "total": 0.0164,
    "perRun": 0.00075,
    "perResolved": 0.0015,
    "unit": "USD"
  },
  "tokens": {
    "input": 176960,
    "cacheRead": 0,
    "cacheWrite": 0,
    "output": 14438,
    "reasoning": 8748
  },
  "latencyMs": {
    "total": { "p50": 11830, "p95": 18471 },
    "timeToFirstToken": { "p50": 744, "p95": 1300 }
  }
}
```

- **Cost per resolved task** is the total cost of all runs divided by the resolved runs. Escalated and failed runs still cost money, so they count against it.
- **Run cost** includes every model call in the run's trace: the agent, the reranker and the guards. Live scorer calls run in their own traces and are left out.
  - Mastra stores a guard's tokens without a model, so they have no `estimatedCost`. The report prices them with `estimateModelCost` at `GUARD_MODEL`'s rate (`guardCost` in `metrics/load-runs.ts`).
  - A model call made by your own code inside a tool or processor is only recorded if you pass it the `tracingContext` you were given. The reranker, the passage check and the memory-write checks do. Runs from before 2026-12-23 don't have those calls, so their cost is too low.
  - Tokens include the same calls.
- **Scope:** only runs where the docs assistant is the root span (chat, the Docs page, evals, direct API calls). When a workflow calls it (triage), the root span is the workflow, so those runs aren't included.

## How the report is computed

Nothing is pre-aggregated. Mastra keeps the raw spans and metrics, and the route aggregates them per request (`metrics/load-runs.ts` and `metrics/run-report.ts`):

1. `listTraces` finds the docs assistant's finished root spans in the window.
2. `listMetrics` finds their outcome tags.
3. `getMetricBreakdown`, grouped by `traceId`, metric name and model, gets tokens and cost per run. A second one, over `mastra_tool_duration_ms`, gets the tools each run called.
4. P50/P95 are computed with the nearest-rank method over the runs.

For dashboards over time, Mastra's own `getMetricPercentiles` and `getMetricTimeSeries` (store, `MastraClient`, or `POST /api/observability/metrics/*`) give bucketed percentiles of the built-in metrics, for example `mastra_agent_duration_ms`.

## The Metrics page

The web app's **Metrics** page (`apps/web/src/pages/metrics/`, nav link "Metrics") shows the same report for the last 24 hours, 7 days or 30 days (`?hours=24|168|720`):

| Section  | From the report                                                  | Shown as                                                                |
| -------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Outcomes | `runs`, `outcomes`                                               | A stacked bar and the count and share of resolved, escalated and failed |
| Cost     | `cost.perResolved`, `cost.perRun`, `cost.total`                  | Cost per resolved task first, since that's the number that matters      |
| Latency  | `latencyMs.timeToFirstToken`, `latencyMs.total`                  | P50 and P95, time to first token on its own row, apart from the total   |
| Tokens   | `tokens.input`, `cacheRead`, `cacheWrite`, `output`, `reasoning` | One row each; `output` is labelled "Text" (output text tokens)          |

How it's built:

- `src/api/metrics.ts` calls the route through `mastraHttp` (a `ky` instance on the Mastra URL; the client SDK doesn't cover custom `apiRoutes`) and parses the body with `DocsAssistantRunReportSchema` from `@repo/contracts/mastra`, the schema the route itself validates against. A response that breaks the contract shows as an error, not as wrong numbers.
- The query refetches every 30 seconds while the page is open, and there is a Refresh button.
- Loading, error ("Is the Mastra server running?") and empty ("No Docs Assistant runs in this window yet") states are separate. The page computes nothing but shares for display: every number comes from the report.

The endpoint already had every field the page needed, so the report didn't change. `apps/e2e/tests/metrics.spec.ts` covers the four states against a mocked route (the e2e suite doesn't start Mastra).
