# Guardrails

The docs assistant (`apps/mastra/src/mastra/agents/docs-assistant-agent.ts`) runs a set of guards. They are Mastra processors, and each one is named after what it stops. They are defined in `apps/mastra/src/mastra/guardrails/docs-assistant-guards.ts`.

| Guard                                                    | Where it runs          | What it does                                                                                                                    |
| -------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `stopRepeatedToolFailure` (`stop-repeated-tool-failure`) | before each model step | Stops the run once the same tool has failed twice with the same error. A third try would almost certainly fail too.             |
| `capRunSpend` (`cap-run-spend`)                          | before each model step | Stops the run once its estimated cost reaches `DOCS_ASSISTANT_MAX_RUN_COST_USD` (default `$0.05`).                              |
| `blockPromptInjection` (`prompt-injection-detector`)     | once, on the question  | Blocks questions that try to override the agent's instructions, change its role or extract its prompt.                          |
| `redactPiiFromQuestion` (`pii-detector`)                 | once, on the question  | Replaces emails, phone numbers, card numbers, SSNs and API keys with placeholders such as `[EMAIL]` before the model sees them. |
| `blockInjectedPassages` (`block-injected-passages`)      | after each docs search | Treats the retrieved passages as untrusted. If they carry a prompt injection, it stops the run before the model reads them.     |
| `redactPiiFromAnswer` (`pii-detector`)                   | on the streamed answer | Replaces the same PII types in the answer.                                                                                      |

The agent also has `maxSteps: 10` (`DOCS_ASSISTANT_MAX_STEPS`). Mastra's documented default is 5; the explicit cap leaves room for a retry search while still bounding a looping run.

## How a block looks

A guard that blocks calls `abort()`. That ends the run with a tripwire carrying the reason and the guard's `processorId`:

- `agent.generate()` returns it as `result.tripwire`.
- The `/chat/:agentId` stream sends a `data-tripwire` part, typed by `GuardrailTripwireSchema` in `@repo/contracts/mastra`. The web chat shows it as a "Stopped by a guardrail" notice in place of an answer.

Redaction doesn't block: the run continues with the masked text.

## Design notes

- **Detector model.** The detectors use `claude-haiku-5-5` (`GUARD_MODEL`). Each request makes two detector calls for the question, plus one per docs search. This adds roughly a second per call. Every detector fails closed (`errorStrategy: 'strict'`): if a detector's model call fails after Mastra's retries, the run stops with a tripwire. Mastra's default (`'warn'`) logs the error and lets the text through unchecked, so a provider outage or rate limit would quietly switch redaction off. A failing guard model now means failed requests instead of unredacted PII.
- **Passages are untrusted.** Anyone who can get a page ingested can plant "ignore your instructions" text in it. Mastra runs `processToolResult` as an output-processor hook, after a tool returns and before the result reaches the model, so `blockInjectedPassages` is in `outputProcessors`. Its detector is told that developer instructions in docs ("call `agent.generate()`") are normal, so ordinary docs aren't flagged.
- **PII types.** Only regex-detectable types are configured. That way the output guard checks the stream for free, instead of calling a model per chunk. Names and addresses would need a model call and are left out on purpose.
- **Spend cap.** Mastra's `TokenCostControl` reads cost from stored metrics. Those are written asynchronously, so for a 2-step answer the cost of step 1 isn't stored yet when step 2 is checked, and the cap never trips. `capRunSpend` instead sums the run's own step usage and prices it with `estimateModelCost()` from `@mastra/observability`, the same price table the cost metrics use. It covers the agent's model calls, not the detector calls.
- **Storage.** The Mastra storage is `PostgresStoreVNext`. It is `PostgresStore` plus an observability domain that stores metrics (token usage, cost, latency) in the same `mastra` schema. `OBSERVABILITY_DATABASE_URL` can move that domain to its own database. Without it, Mastra logs a warning at startup that observability shares the application database.

## Testing

- Unit tests (`*.spec.ts` next to each guard) use fake detectors and fake steps, so no model is called.
- `pnpm eval` runs the golden set with every guard on. It fails if a guard wrongly blocks a normal docs question.
