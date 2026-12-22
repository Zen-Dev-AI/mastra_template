# Lessons learned

Things in `apps/mastra` that were not obvious from the docs and only showed up by running the code. Each one has the problem, how it showed up, the fix, and what the fix costs. The topic pages linked from each section have the details.

| #   | Lesson                                                                                                                         | Fixed in                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| 1   | [Mastra memory breaks Claude's thinking blocks](#1-mastra-memory-breaks-claudes-thinking-blocks)                               | `lib/anthropic-options.ts`            |
| 2   | [Installing `@mastra/mcp` exposes everything at `/api/mcp`](#2-installing-mastramcp-exposes-everything-at-apimcp)              | `index.ts`                            |
| 3   | [Model-backed guards fail open by default](#3-model-backed-guards-fail-open-by-default)                                        | `guardrails/docs-assistant-guards.ts` |
| 4   | [A guard outage is not a safety event](#4-a-guard-outage-is-not-a-safety-event)                                                | `metrics/run-outcome.ts`              |
| 5   | [`mastra dev` runs with `NODE_ENV=production`](#5-mastra-dev-runs-with-node_envproduction)                                     | `lib/load-test-model.ts`              |
| 6   | [Parse model replies with structured output, never from text](#6-parse-model-replies-with-structured-output-never-from-text)   | `lib/relevance-scorer.ts`             |
| 7   | [`uvx pkg==version` breaks on Windows](#7-uvx-pkgversion-breaks-on-windows)                                                    | `mcp/vetted-fetch.ts`                 |
| 8   | [Resource working memory is one row per user, for every agent](#8-resource-working-memory-is-one-row-per-user-for-every-agent) | `user-memory/store.ts`                |

## 1. Mastra memory breaks Claude's thinking blocks

**Problem:** current Claude models bind each thinking block to the exact conversation that produced it (system prompt, tools, earlier messages). Mastra memory rewrites those between requests.

**Symptom:** the second message in a memory thread failed with `400 Invalid signature in thinking block ... bound to a different conversation`.

**Fix:** `blockBinding: { prefixMismatchBehavior: 'drop_block' }` on every Claude agent. The API drops stale thinking blocks instead of failing.

**Cost:** the model loses its earlier reasoning, not the conversation.

This one has its own page: [Thinking blocks and Mastra memory](./thinking-blocks-and-memory.md).

## 2. Installing `@mastra/mcp` exposes everything at `/api/mcp`

**Problem:** the goal was to serve one tool (docs search) over MCP. But installing `@mastra/mcp` also turns on a built-in endpoint, `/api/mcp`, that serves **every** registered agent, workflow and tool. In dev it has no auth.

**Why it matters:**

- Anyone who can reach the server could run the general-purpose `agent`, which has web fetch, a workspace sandbox and schedule tools, or start any workflow, at your token cost.
- Nothing in the code you wrote mentions it: it appears just from installing the package.

**Fix:** turn the built-in endpoint off and register only named servers, in [index.ts](../apps/mastra/src/mastra/index.ts):

```ts
mcpServers: { docs: docsMcpServer },  // served at /api/mcp/docs/mcp
server: {
  mcp: { enabled: false },            // the catch-all /api/mcp
},
```

**How it was checked:** after the change, `/api/mcp` returns 404, and an MCP client connected to `/api/mcp/docs/mcp` lists only `docs_searchDocs`.

**General rule:** after adding a Mastra package, check which routes the server gained. See [MCP](./mcp.md).

## 3. Model-backed guards fail open by default

**Problem:** Mastra's guards that call a model (`PIIDetector`, `PromptInjectionDetector`, moderation, and others) have an `errorStrategy` option. The default is `'warn'`: if the guard's own model call fails, Mastra logs a warning and **lets the content through unchecked**.

**Symptom:** during the first load test with injected 429s, the logs showed:

```
[PIIDetector] Detection agent failed, allowing content: APICallError ... 429
```

The PII guards were configured, but under rate limiting they quietly stopped redacting. Nothing failed, so nothing in the metrics or the response showed it.

**Fix:** `errorStrategy: 'strict'` on every model-backed guard. When the guard's model fails (after Mastra's retries), the run stops with a tripwire instead:

```ts
export const piiRedaction: PIIDetectorOptions = {
  model: chooseModel(GUARD_MODEL),
  strategy: 'redact',
  // ...
  errorStrategy: 'strict',
};
```

**Cost:** a provider outage or rate limit now means failed requests instead of unchecked ones. For a guard that exists to stop data leaking, that is the right trade.

**General rules:**

- For any guard, ask what happens when its own dependency fails. A guard that fails open is a guard that switches off under load.
- Load testing with injected errors (the [mock model](./load-testing.md)) finds this kind of bug; happy-path tests don't.

The unit test in `docs-assistant-guards.spec.ts` uses a guard model that always fails. A control test shows the default would have let an email address through. See [Guardrails](./guardrails.md).

## 4. A guard outage is not a safety event

**Problem:** lesson 3 has a side effect on metrics. The [run report](./observability.md) counted every run a safety guard stopped as `escalated`, meaning "a person should look at this". Once the guards fail closed, an outage of the guard model stops runs with the same guard's tripwire. So an outage would have shown up as a wave of fake safety escalations, and real ones would be lost in it.

**Why the guard id isn't enough:** a real prompt injection and an outage of the injection detector's model both stop the run with `processorId: 'prompt-injection-detector'`. Only the tripwire's **reason** differs:

- A real block: the detector's verdict about the content.
- An outage: `Prompt injection detection failed because the internal model call failed`.

The PII guards only redact, so they never stop a run for safety reasons. Since lesson 3, every PII-guard tripwire is an outage (`PII detection failed because ...`).

**Fix:** `outcomeForTripwire(processorId, reason)` checks the reason first:

```ts
const GUARD_MODEL_FAILED = /failed because the internal model call failed/;

export function outcomeForTripwire(processorId, reason?) {
  if (reason && GUARD_MODEL_FAILED.test(reason)) return 'failed';
  return processorId && SAFETY_GUARDS.has(processorId) ? 'escalated' : 'failed';
}
```

The reason comes from the run span's `tripwireAbort` attribute, which Mastra records with `processorId` and `reason`. `BlockInjectedPassages` puts the detector's message inside its own reason, so the same pattern matches there too.

**Cost and risk:** this matches Mastra's message text, which is not a stable API. If a Mastra upgrade rewords it, outages go back to counting as `escalated`. The tests in `run-outcome.spec.ts` use the current wording, so check them after upgrading Mastra.

**General rule:** keep "the system refused" apart from "the system broke" in metrics. They need different people to respond.

## 5. `mastra dev` runs with `NODE_ENV=production`

**Problem:** the load-test mock model must never run in production, so the first version refused to start when `NODE_ENV=production`.

**Symptom:** the dev server crashed on startup with `LOAD_TEST_MOCK_MODEL=true is not allowed with NODE_ENV=production`. With the server down, requests to it hung.

**Why:** `mastra dev` bundles the app and runs the bundle as a separate Node process with `NODE_ENV=production` set. It also sets `MASTRA_DEV=true`, and Mastra itself counts that as development:

```js
// @mastra/core: dev if MASTRA_DEV says so, otherwise go by NODE_ENV
process.env.MASTRA_DEV === 'true' || process.env.NODE_ENV !== 'production';
```

**Fix:** the mock's production check uses the same rule:

```ts
const production = env.NODE_ENV === 'production' && env.MASTRA_DEV !== 'true';
```

**General rule:** inside a Mastra server, `NODE_ENV` alone doesn't tell you whether you're in dev. Check `MASTRA_DEV` too, as Mastra does. See [Load testing](./load-testing.md).

## 6. Parse model replies with structured output, never from text

**Problem:** the reranker scores each search result with a small model call. `@mastra/rag`'s `MastraAgentRelevanceScorer` asks the model for a number and parses the reply text as one.

**Symptom:** now and then Haiku answered with a number plus a sentence of explanation. The parse threw `Invalid relevance score`, and because reranking runs inside the search tool, **the whole search failed**. It was intermittent, so it looked like flakiness.

**Fix:** `StructuredRelevanceScorer` ([relevance-scorer.ts](../apps/mastra/src/mastra/lib/relevance-scorer.ts)) asks for structured output against a schema, so the reply is validated JSON rather than text:

```ts
const RelevanceSchema = z.object({ score: z.number().min(0).max(1) });

const result = await agent.generate(prompt, {
  structuredOutput: { schema: RelevanceSchema },
});
return Math.min(1, Math.max(0, result.object.score));
```

**Side benefit:** the load-test mock model answers structured-output calls with the smallest value that fits the schema, so the reranker runs under the mock with no special handling.

**General rule:** when code consumes a model's answer, use structured output (or a decision model with typed answers, as the triage classifier and the eval judges do). "Reply with only a number" is a request, not a guarantee. See [RAG](./rag.md).

## 7. `uvx pkg==version` breaks on Windows

**Problem:** the third-party MCP fetch server runs over stdio with `uvx`, pinned to one version. The usual pin is `uvx mcp-server-fetch==2026.11.27`.

**Symptom:** started from the Mastra dev server, `uvx` rejected the package name and the MCP server never came up.

**Why:** the MCP client spawns the server through `cross-spawn`. On Windows it builds a command line for `cmd.exe` and quotes the arguments, and the `==` didn't survive the quoting intact. The arguments were correct in the code; they were changed on the way to the process.

**Fix:** uv's other pin form, which has no special characters:

```ts
export const FETCH_SERVER_PACKAGE = 'mcp-server-fetch@2026.11.27';
```

**General rules:**

- Test stdio MCP servers by starting them **through the client** on each OS you support, not only in a terminal.
- Prefer arguments without shell-special characters (`=`, `&`, `^`, `%`, quotes) when a process is started via a shell on Windows.

See [MCP](./mcp.md).

## 8. Resource working memory is one row per user, for every agent

**Problem:** the plan was to give the docs assistant resource-scoped working memory, like the learning coach. Mastra stores resource working memory in `mastra_resources`, keyed by resource id only. Nothing in the key says which agent wrote it.

**Why it matters:** the web app sends the same browser user id as the resource to every agent. Two agents with resource-scoped working memory would read and overwrite one record: the coach's learner profile and the docs assistant's preferences would land in the same JSON, each agent would see the other's data, and each schema would reject the other's fields.

**Fix:** the docs assistant's record is stored under its own resource id, `docs-assistant:<user>` ([store.ts](../apps/mastra/src/mastra/user-memory/store.ts)), and read and written by its own code rather than by Mastra's working-memory injection, which also can't filter by the request's role. A unit test checks that writing it leaves the coach's row untouched.

**Cost:** the record no longer appears as the user's working memory in Studio's agent view, and the code that reads and writes it is this project's to maintain.

**General rule:** when two agents share a resource id, they share its working memory. Namespace the resource, or keep one agent's memory out of working memory. See [Memory across runs](./memory-across-runs.md).
