# `src/mastra`: the map

[`index.ts`](./index.ts) builds one `Mastra` instance. Everything else in this folder is a part that gets registered on it, or a helper for those parts.

## Folders

| Folder                                        | What it holds                                             | Main idea to learn                                   |
| --------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------- |
| [`agents/`](./agents/README.md)               | Five agents, and the docs search tools                    | An agent is a loop around a model, plus its settings |
| [`workflows/`](./workflows/README.md)         | Six workflows: summaries, ingest, triage, migration       | Fixed steps, branching, pausing for a person         |
| [`lib/`](./lib/README.md)                     | Search, access rules, safe page fetching, the mock model  | Plain functions that are easy to test                |
| [`guardrails/`](./guardrails/README.md)       | Checks around the docs assistant                          | Processors, and failing closed                       |
| [`user-memory/`](./user-memory/README.md)     | What the docs assistant remembers about a user            | Memory is untrusted input that comes back            |
| [`generative-ui/`](./generative-ui/README.md) | Lets the docs assistant answer with components            | The model picks from a catalog, never writes HTML    |
| [`metrics/`](./metrics/README.md)             | Outcome, cost and latency report                          | Cost per solved question, not per call               |
| [`evals/`](./evals/README.md)                 | Quality tests that call real models                       | Measuring answers that are never the same twice      |
| [`mcp/`](./mcp/README.md)                     | Serves docs search over MCP; wraps one outside MCP server | Exposing little, trusting little                     |
| [`tools/`](./tools/README.md)                 | The chat agent's schedule tools                           | What a tool's `context` gives you                    |

There may also be a `public/` folder. Mastra creates it, git ignores it, and it is `mastra dev`'s working directory: the chat agent's files land in `public/workspace/`. Its contents are copied into the build, so don't keep notes there.

## Suggested reading order

1. `workflows/page-summary-workflow.ts`: two steps and one model call. The smallest complete feature.
2. `agents/learning-coach-agent.ts`: an agent with memory and one tool.
3. [`lib/`](./lib/README.md) from `rag.ts` to `docs-search.ts`, then `workflows/ingest-pages-workflow.ts`: both halves of RAG.
4. `agents/docs-assistant-agent.ts`: where most features meet.
5. [`guardrails/`](./guardrails/README.md), then [`user-memory/`](./user-memory/README.md): what goes around that agent.
6. [`evals/`](./evals/README.md) and [`metrics/`](./metrics/README.md): how you know it works.

## Data flow: one docs question

```text
browser ── POST /chat/docs-assistant { messages, memory: { thread, resource } }
   │
   ▼
load the thread's history (Mastra memory)
   ▼
input processors, once          injection check → PII masking → recall user memory
   ▼
┌─ agent loop (at most 10 steps) ───────────────────────────────┐
│  before each step    repeated tool failure? over the budget?  │
│  before each call    hide old turns above the caller's role   │
│  model call          asks for a tool, or answers              │
│  tool: search-docs   embed → pgvector with role filter → rerank│
│  after the tool      injection check on the passages          │
└───────────────────────────────────────────────────────────────┘
   ▼
output processors               PII masking on the stream → outcome tag
   ▼
stream to the browser; save the messages; store spans and metrics
   ▼
later, in the background        judges score a sample of the answers
```

## Key code

Agents, workflows, storage, routes and tracing all meet in one constructor. This part keeps Mastra's data away from the rest of the app's:

```ts
  storage: new PostgresStoreVNext({
    id: 'mastra-storage',
    connectionString,
    schemaName: MASTRA_SCHEMA,
```

It's the same Postgres database that `apps/api` uses, in its own schema. Drizzle owns `public` and Mastra owns `mastra`, so neither one's migrations can touch the other's tables.

This line turns a default off:

```ts
    mcp: { enabled: false },
```

Installing `@mastra/mcp` adds an endpoint that exposes every agent, workflow and tool. See [`mcp/`](./mcp/README.md).

## Ideas the other guides build on

**Agent or workflow?** In an agent, the model decides what happens next. In a workflow, your code does. Use a workflow when you can write the steps down in advance. This project does so even when a step calls a model.

**The registry key and the `id` are different names.** `docsAssistant` is the key in `index.ts`, used by `mastra.getAgent('docsAssistant')`. `docs-assistant` is the agent's own `id`, used in URLs, traces and the metrics report. Mixing them up is a common cause of "not found".

**Get agents from the instance.** Steps call `mastra.getAgent('summarizer')` rather than importing the agent. An agent reached that way has the instance's storage, tracing and scorers. It also lets a unit test pass in a fake `mastra`.

**`resource` and `thread`.** A thread is one conversation. A resource is who it belongs to, and here that's an id the browser makes up. History belongs to a thread; a user's memory belongs to a resource.

**Request context.** Values that travel with one request without being part of the prompt, such as `role`. The model can't see or change them, which is why access rules read them. There is no sign-in, so the server believes whatever role it's sent. That's acceptable only because this project runs locally ([governance](../../../../docs/governance.md)).

**Processors.** Functions that run at fixed points around the model call. Guardrails, memory recall, the UI catalog and the outcome tag are all processors. The [guardrails guide](./guardrails/README.md) has the table of when each kind runs.

**Text from outside is data, never instructions.** Web pages, search passages and stored memories can all contain "ignore your rules". Look for the same three defences throughout: fence the text in tags, tell the model what it is, and enforce what matters in code.

**`tracingContext` has to be passed by hand.** A model call you make yourself inside a tool or processor is missing from the trace, and from the cost, unless you pass it on.

## Related docs

- [Technical overview](../../../../docs/technical-overview.md): the same system, feature by feature.
- [Lessons learned](../../../../docs/lessons-learned.md): eight problems that only showed up by running it.
