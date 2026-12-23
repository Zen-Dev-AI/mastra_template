# Technical overview: `apps/mastra`

How the Mastra app is put together: the main pieces, the code that matters, and why it's built that way. Each section links to the topic page with the details. For the monorepo around it (API, web app, contracts, database), see [Architecture](./architecture.md).

## 1. What it is

`zen_dev_mastra` is the monorepo starter plus a Mastra app at `apps/mastra`. It's a learning project that runs locally only, built to production standards, working through Mastra's main features one tested example at a time. There are no plans to deploy it, so there is no CI or deployment setup. The centre of it is a **docs assistant**:

- RAG over ingested pages.
- Access by role.
- Guardrails.
- Evals.
- Cost and latency metrics.
- MCP.
- Memory across runs, filtered by role.
- Generative UI: catalog components over AG-UI (OpenUI).
- A mock model for load testing.

Around it are a general starter agent, a learning coach with memory, page-summary workflows, and a triage flow with a human in the loop.

```
apps/mastra/src/mastra/
├── index.ts      composition root: the one Mastra instance
├── agents/       agent · summarizer · learning-coach · docs-assistant · docs-baseline
├── workflows/    page-summary · reviewed-page-summary · ingest-pages · triage-request · reviewed-triage · migrate-user-memory
├── lib/          rag.ts (all RAG settings) · docs-search · access · triage policy · load-test-model · …
├── guardrails/   input/output processors for the docs assistant
├── evals/        scorers, golden dataset, *.eval.ts (real models, `pnpm eval`)
├── metrics/      outcome tagging, cost/latency report, GET /metrics/docs-assistant
├── mcp/          docs MCP server · vetted third-party fetch server
├── user-memory/  the docs assistant's per-user memory: schema + migration, role policy, write guard
├── generative-ui/ OpenUI catalog prompt (processor) · POST /ag-ui/docs-assistant (AG-UI)
└── tools/        schedule tools
```

**Stack:**

- **Mastra:** `@mastra/core` 1.89, `@mastra/memory`, `@mastra/pg` (Postgres storage and pgvector), `@mastra/rag`, `@mastra/evals`, `@mastra/mcp` and `@mastra/observability`.
- **Generative UI:** `@ag-ui/mastra` (AG-UI bridge) and `@openuidev/lang-core` (OpenUI Lang prompt and parser).
- **Embeddings:** `@mastra/fastembed`, i.e. `bge-small-en-v1.5` running locally on the CPU, with no API key.
- **Models:** Claude through Mastra's model router (`ANTHROPIC_API_KEY`):
  - Haiku 5.5 by default.
  - Sonnet 5.5 for staff on the docs assistant, and as the eval judge.
- **Tests:** Vitest 4 unit tests, which never call a model, and eval files that do.

**Web app** (`apps/web`, port 3000): Chat, Summaries, Docs, Triage, Generative UI and Metrics pages, which call the Mastra server on port 4111. Shared input and output schemas live in `@repo/contracts/mastra`; the generative UI catalog lives in `@repo/contracts/generative-ui`.

## 2. The Mastra instance

[index.ts](../apps/mastra/src/mastra/index.ts) registers everything, and everything shares one storage layer and one observability setup:

```ts
export const mastra = new Mastra({
  agents: { agent, summarizer, learningCoach, docsAssistant, docsBaseline },
  workflows: {
    pageSummaryWorkflow,
    reviewedPageSummaryWorkflow,
    ingestPagesWorkflow,
    triageRequestWorkflow,
    reviewedTriageWorkflow,
    migrateUserMemoryWorkflow,
  },
  classifiers: { triage: triageClassifier }, // decision-model classifier
  scorers: docsAssistantScorers, // so live scores are stored
  tools: { startScheduleTool, stopScheduleTool },
  storage: new PostgresStoreVNext({
    // VNext adds an observability store (metrics)
    id: 'mastra-storage',
    connectionString,
    schemaName: 'mastra',
    observability: {
      connectionString: observabilityConnectionString,
      schemaName: 'mastra',
    },
  }),
  vectors: {
    pgVector: new PgVector({
      id: 'pg-vector',
      connectionString,
      schemaName: 'mastra',
    }),
  },
  mcpServers: { docs: docsMcpServer }, // served at /api/mcp/docs/mcp
  server: {
    cors: { origin: corsOrigins },
    mcp: { enabled: false }, // the built-in /api/mcp would expose everything
    apiRoutes: [
      chatRoute({ path: '/chat/:agentId', version: 'v7' }), // the web app's useChat()
      docsAssistantMetricsRoute, // GET /metrics/docs-assistant
    ],
  },
  observability: new Observability({
    configs: {
      default: {
        serviceName: 'mastra',
        exporters: [new MastraStorageExporter()], // traces to Postgres, visible in Studio
        spanOutputProcessors: [new SensitiveDataFilter()], // strips secrets from spans
      },
    },
  }),
});
```

- **One Postgres, two owners.** The NestJS API uses Drizzle in `public`. Mastra uses the `mastra` schema for memory, workflow snapshots, traces, metrics, scores and the pgvector chunk table. `DATABASE_URL` is required: startup fails fast without it.
- **Registry key vs. id.** `mastra.getAgent()` takes the registry key (`'docsAssistant'`); `mastra.getAgentById()` takes the agent's `id` (`'docs-assistant'`). The HTTP API and Studio use the id.

## 3. Agents

### 3.1 Starter agent: [agent.ts](../apps/mastra/src/mastra/agents/agent.ts)

Mastra's scaffolded general assistant, the tool-heavy end of Mastra:

- **Built-in tools:** `webSearchTool`, `webFetchTool` and `askUserTool`, plus the custom schedule tools.
- **A Workspace:** a local filesystem and sandbox under `workspace/`. The agent must read a file before writing or editing it, and deleting a file or running a command needs human approval. The web chat shows Approve and Decline on the waiting tool call. A scheduled run waits the same way: open its chat to answer.
- **Observational memory:** old messages are compressed into observations by a second model call.
- **Memory processors:** these drop old web results and cap the prompt (§10).

```ts
export const agent = new Agent({
  id: 'agent',
  model: chooseModel('anthropic/claude-haiku-5-5'),
  defaultOptions: {
    maxSteps: 100,
    autoResumeSuspendedTools: true,
    providerOptions: memorySafeAnthropicOptions,
  }, // §13.1
  memory: new Memory({
    options: {
      generateTitle: true,
      observationalMemory: { model: chooseModel('anthropic/claude-haiku-5-5') },
    },
  }),
  inputProcessors: memoryPromptProcessors(),
  workspace,
  tools: { ask_user, start_schedule, stop_schedule, web_fetch, web_search },
});
```

The schedule tools ([schedule-tools.ts](../apps/mastra/src/mastra/tools/schedule-tools.ts)) show `createTool` with a Zod input schema. They read the run context (`agent.threadId` / `resourceId`) and call `mastra.schedules.create(...)` from inside the tool.

### 3.2 Summarizer: [summarizer-agent.ts](../apps/mastra/src/mastra/agents/summarizer-agent.ts)

A small agent with no tools and no memory, used as a step inside workflows. Its instructions treat page text as content, never as instructions.

### 3.3 Learning coach: [learning-coach-agent.ts](../apps/mastra/src/mastra/agents/learning-coach-agent.ts)

The memory example. It also uses the vetted MCP fetch tool (§11).

```ts
memory: new Memory({ options: {
  messageHistory: { maxTokens: 32_000 },   // this thread's recent turns, capped by tokens
  workingMemory: {
    enabled: true,
    scope: 'resource',                     // one profile per user, shared across threads
    schema: learnerProfileSchema,          // name, level, goals, topicsCovered, style
  },
  generateTitle: true,
} }),
```

- **Threads and resources:** every call passes `memory: { thread, resource }`. The thread is one conversation; the resource is the user.
- **Working memory** is a JSON profile per user. Mastra injects it into the system prompt and gives the agent an `updateWorkingMemory` tool.
- **Schema merges:** with a Zod schema, updates are merged. The agent sends only the fields that changed, `null` deletes a field, and arrays are replaced whole.

### 3.4 Docs assistant and baseline

See §4. The baseline ([docs-baseline-agent.ts](../apps/mastra/src/mastra/agents/docs-baseline-agent.ts)) is Haiku with no tools and `maxSteps: 1`. It exists to measure what RAG adds.

## 4. The docs assistant: one request end to end

Most features are a layer on this path:

```
request (+ requestContext.role)
  │  requestContextSchema: unknown role → HTTP 400, no model call           §6
  ▼
input processors: stopRepeatedToolFailure → capRunSpend →
                  blockPromptInjection → redactPiiFromQuestion →            §7
                  RecallUserMemory (this role's items only) →              §4.1
                  OfferGenerativeUi (AG-UI requests only: the catalog)      §4.2
  ▼  every model call: HideHistoryAboveRole drops old turns above the role  §4.1
  ▼
model = DOCS_MODEL_BY_ROLE[role]   (guest: Haiku, staff: Sonnet)            §6
tools = guest: search · staff: search + list-pages; all: memory tools      §6, §4.1
  ▼
searchDocsTool: embed → pgvector (topic/section ∧ role filter) → rerank     §5
  ▼
output processors: blockInjectedPassages (on tool results) →
                   redactPiiFromAnswer → TagRunOutcome                      §7, §9
  ▼
live scorers (sampled): relevancy, grounding                                §8
```

[docs-assistant-agent.ts](../apps/mastra/src/mastra/agents/docs-assistant-agent.ts):

```ts
export const docsAssistantAgent = new Agent({
  id: 'docs-assistant',
  requestContextSchema: DocsRequestContextSchema,
  model: ({ requestContext }) =>
    chooseModel(DOCS_MODEL_BY_ROLE[roleFrom(requestContext)]),
  tools: ({ requestContext }): ToolsInput =>
    canListPages(roleFrom(requestContext))
      ? {
          [SEARCH_DOCS_TOOL_KEY]: searchDocsTool,
          [LIST_DOCS_PAGES_TOOL_KEY]: listDocsPagesTool,
        }
      : { [SEARCH_DOCS_TOOL_KEY]: searchDocsTool },
  scorers: {
    relevancy: {
      scorer: docsAnswerRelevancy,
      sampling: { type: 'ratio', rate: docsLiveScoreSampleRate },
    },
    grounding: {
      scorer: docsAnswerGrounding,
      sampling: { type: 'ratio', rate: docsLiveScoreSampleRate },
    },
  },
  inputProcessors: docsAssistantInputGuards,
  outputProcessors: [...docsAssistantOutputGuards, new TagRunOutcome()],
  defaultOptions: { providerOptions: memorySafeAnthropicOptions, maxSteps: 10 },
});
```

### 4.1 Memory across runs ([details](./memory-across-runs.md))

The docs assistant keeps each thread (Mastra message history) and a per-user record across threads: answer preferences, topics of interest and structured corrections, in `user-memory/`.

```ts
memory: new Memory({ options: {
  messageHistory: { maxTokens: 32_000 },
  workingMemory: { enabled: false },   // its injection can't see the role
} }),
tools: { ...docsTools, ...userMemoryTools }, // save-user-preferences · record-correction · forget-user-memory
inputProcessors: [...docsAssistantInputGuards, new RecallUserMemory(), new HideHistoryAboveRole()],
```

- **Own row.** The record is stored in `mastra_resources` under `docs-assistant:<user>`, through Mastra's memory domain (`mergeResourceWorkingMemory`, atomic on Postgres). The plain user id is the learning coach's row; sharing it would mix the two.
- **Guarded writes.** A regex screen, then the PII detector (block) and the injection detector, both failing closed. A rejected write stores nothing and the agent says so.
- **Role on write and read.** Free text is tagged with the writer's highest clearance; recall shows only what the current role may see, so a downgraded user loses what they wrote at the old level. Earlier thread turns that retrieved pages above the role are dropped from the prompt.
- **Corrections never beat sources.** A fact correction is recalled as an unverified claim: the agent searches again and says when the docs disagree.
- **Versioned schema.** `schemaVersion` 2 (v1 was flat). `readStoredUserMemory()` upgrades any known version, purely and idempotently; records migrate in place on recall, on write, or in bulk with the `migrate-user-memory` workflow.

### 4.2 Generative UI ([details](./generative-ui.md))

`POST /ag-ui/docs-assistant` runs the docs assistant through `@ag-ui/mastra`'s `MastraAgent` and streams AG-UI events. It sets `requestContext.ui = 'openui'`, so `OfferGenerativeUi` adds the catalog to the prompt: when to use a component, and the OpenUI Lang signatures generated from the catalog. The answer is text, plus at most a few `openui-lang` blocks.

```ts
// @repo/contracts/generative-ui: the one definition of the catalog (Zod only)
export const GENERATIVE_UI_CATALOG = {
  SourceCards: { props: SourceCardsPropsSchema, description: '…' },
  Steps: { props: StepsPropsSchema, description: '…' },
  ComparisonTable: { props: ComparisonTablePropsSchema, description: '…' },
} as const;
export function planAnswer(
  answer: string,
  parse: ParseBlock,
  complete = true,
): AnswerPart[];
// → text | components | fallback | pending

// apps/mastra generative-ui/library.ts (and apps/web lib/generative-ui.ts)
const library = createLibrary({
  components: [answer, sourceCards, steps, comparisonTable],
  root: 'Answer',
});
library.prompt(); // the model's reference · createParser(library.toJSONSchema()) → ParseBlock
```

- **One catalog.** The server's prompt (`library.prompt()`) and the web app's validation come from the same Zod schemas. Contracts stay Zod-only: each app builds the OpenUI library from them with `@openuidev/lang-core`. Renderers are typed by the catalog's names.
- **Validation in two layers.** OpenUI's parser (unknown component, wrong type, missing prop), then each component's Zod schema (http(s) URLs only, lengths, one cell per column). Any error rejects the whole block, which is then shown as plain text built from its strings. Model output is never rendered as HTML.
- **The route trusts little.** Only the newest user message is passed (the thread is in memory). The client's tools and other forwarded props are dropped, so a client can't add tools or switch on A2UI injection.
- **A2UI was compared, not built** (see the details page): it needs a render subagent and an A2UI renderer, for interactivity these read-only components don't need.

## 5. RAG ([details](./rag.md))

### 5.1 Settings in one place: [rag.ts](../apps/mastra/src/mastra/lib/rag.ts)

Ingest and query read the same constants, so they can't drift apart:

```ts
export const DOCS_INDEX = 'docs_chunks';
export const EMBEDDING_DIMENSION = 384; // bge-small-en-v1.5
export const CANDIDATE_TOP_K = 10; // the vector query returns this many…
export const RESULT_TOP_K = 5; // …the reranker keeps this many
export const MIN_SIMILARITY = 0.5;
export const RERANK = {
  modelId: 'anthropic/claude-haiku-5-5',
  weights: { semantic: 0.5, vector: 0.3, position: 0.2 },
} as const;
export const FILTERABLE_FIELDS = [
  'url',
  'topic',
  'section',
  'classification',
] as const;
```

How pages are chunked:

- Pages are split into 1,000-character chunks with a 150-character overlap.
- `pageFacets(url)` derives `section` and `topic` from the URL path, so `/docs/workflows/overview` gives section `docs` and topic `workflows`.
- The chunk text is also stored in the metadata, because PgVector queries return metadata rather than documents.

### 5.2 Ingest: [ingest-pages-workflow.ts](../apps/mastra/src/mastra/workflows/ingest-pages-workflow.ts)

```
{ urls, classification } → map → foreach(fetchPage, concurrency 3) → index-pages
```

```ts
await vectorStore.createIndex({
  indexName: DOCS_INDEX,
  dimension: 384,
  metric: 'cosine',
  indexConfig: { type: 'hnsw' },
  metadataIndexes: [...FILTERABLE_FIELDS],
}); // idempotent
await vectorStore.upsert({
  indexName: DOCS_INDEX,
  vectors: embeddings,
  metadata: chunks.map((c) => c.metadata),
  deleteFilter: { url: page.url }, // re-ingesting replaces the page's old chunks
});
```

- **Reuse:** it uses page-summary's `fetchPage` step, including its retries.
- **HNSW index:** chosen over IVFFlat because it keeps recall high on a small, growing table.
- **Classification:** it is read with `params.getInitData()`, because `foreach` passes each step one page. Without one, a page already in the index keeps its own and a new page is `public`.

### 5.3 Search: [docs-search.ts](../apps/mastra/src/mastra/lib/docs-search.ts)

```ts
export function buildDocsFilter(input, accessFilter?) {
  // the model's optional topic/section, AND-ed with the caller's access filter (always kept)
  return clauses.length === 1 ? clauses[0] : { $and: clauses };
}

export async function searchDocs(
  input,
  deps,
  { accessFilter, topK = RESULT_TOP_K } = {},
) {
  const candidates = await deps.vectorStore.query({
    indexName: DOCS_INDEX,
    queryVector: await deps.embed(input.queryText),
    topK: deps.scorer ? Math.max(CANDIDATE_TOP_K, topK) : topK,
    filter: buildDocsFilter(input, accessFilter),
    minScore: MIN_SIMILARITY,
  });
  if (!deps.scorer) return; /* vector order */
  return rerankWithScorer({
    results: candidates,
    query: input.queryText,
    scorer: deps.scorer,
    options: { weights: RERANK.weights, topK },
  });
}
```

- **Hybrid search:** the model chooses topic and section filters itself; the role filter is added in code.
- **Reranking scope:** the reranker only re-scores the candidates and never searches on its own.
- **Testing:** dependencies are injected (`vectorStore`, `embed`, `scorer`), so unit tests need no database or model.

### 5.4 Reranker: [relevance-scorer.ts](../apps/mastra/src/mastra/lib/relevance-scorer.ts)

The reranker asks for the score as structured output (`z.object({ score: z.number().min(0).max(1) })`), not as text. Mastra's built-in scorer parsed text and broke whenever the model added a sentence ([lesson 6](./lessons-learned.md#6-parse-model-replies-with-structured-output-never-from-text)).

**Measured:**

- **Retrieval:** hit@5 was 1.0 both with and without reranking. MRR rose from 0.92 to 1.0 with reranking.
- **Baseline:** the no-RAG baseline scored 0.75 on coverage, against 1.0 with RAG.

## 6. Governance and dynamic config ([governance](./governance.md), [dynamic agents](./dynamic-agents.md))

[access.ts](../apps/mastra/src/mastra/lib/access.ts): classification is set on ingest, and the role is enforced inside the vector query.

```ts
export const ROLE_CLEARANCE = {
  guest: ['public'],
  employee: ['public', 'internal'],
  admin: ['public', 'internal', 'confidential'],
};
export const DEFAULT_ROLE = 'guest'; // least privilege
export const DocsRequestContextSchema = z.object({
  role: DocsRoleSchema.optional(),
});
export function accessFilterFor(role) {
  return { classification: { $in: [...ROLE_CLEARANCE[role]] } };
}
```

- **The prompt can't widen access.** The filter is added by the tool's code, not chosen by the model.
- **Unknown roles fail fast.** `requestContextSchema` is on both the agent and the tools, so an unknown role gets HTTP 400 before any tokens are spent.
- **Old chunks stay hidden.** Chunks with no classification match no role.
- **MCP callers are guests.** MCP calls carry no role, so they only see public pages.
- **Local only:** there is no auth, so the role is trusted from the client. That's fine locally; with real users it would have to come from auth.

[docs-assistant-profile.ts](../apps/mastra/src/mastra/lib/docs-assistant-profile.ts) sets the model per role (guest: Haiku; employee and admin: Sonnet). `canListPages` gives staff the page-listing tool. In Studio, `request-context-presets.json` adds a role picker.

## 7. Guardrails ([details](./guardrails.md))

[docs-assistant-guards.ts](../apps/mastra/src/mastra/guardrails/docs-assistant-guards.ts):

| Guard                                 | Hook                | What it does                                                                                                               |
| ------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `StopRepeatedToolFailure(2)` (custom) | before each step    | Stops when the same tool fails twice with the same error                                                                   |
| `CapRunSpend` (custom)                | before each step    | Sums the run's own step usage through Mastra's price table and stops at the cap (default $0.05)                            |
| `PromptInjectionDetector`             | input               | Blocks injection, jailbreak and system-override attempts in the question                                                   |
| `PIIDetector` (redact)                | input and output    | Masks emails, phone numbers, cards, SSNs and API keys. The output side uses regex only, so it adds no model call per chunk |
| `BlockInjectedPassages` (custom)      | `processToolResult` | Runs the injection detector on retrieved passages before the model reads them                                              |

- **Fail closed:** every model-backed guard uses `errorStrategy: 'strict'`. If the guard's own model fails, the run stops instead of letting text through unchecked ([lesson 3](./lessons-learned.md#3-model-backed-guards-fail-open-by-default)).
- **Why the spend cap is custom:** Mastra's `TokenCostControl` reads stored metrics, which are written asynchronously. On a short run it can't see the earlier steps in time.

```ts
processInputStep({ steps, abort }) {
  const spend = runSpend(steps, this.model);   // estimateModelCost per step
  if (spend.cost >= this.maxCostUsd) abort(`Stopped: … spend cap …`, { metadata: spend });
}
```

## 8. Evals ([details](./testing.md))

[docs-assistant-scorers.ts](../apps/mastra/src/mastra/evals/docs-assistant-scorers.ts): the judges are decision-model classifiers that return a grade (good, fair or poor) rather than a 1–10 number. Grades are applied more consistently.

```ts
export const JUDGE_MODEL_ID = 'claude-sonnet-5-5';
export const GRADE_SCORES = { good: 1, fair: 0.5, poor: 0 } as const;

createClassifierScorer({
  id: 'docs-answer-grounding',
  classifier: new Classifier({
    model,
    questions: {
      grounding: {
        type: 'choice',
        instructions: 'Compare the answer with the retrieved passages only…',
        criteria: { good: '…', fair: '…', poor: '…' },
      },
    },
  }),
  question: 'grounding',
  scores: GRADE_SCORES,
  type: 'agent',
  state: ({ run }) => ({
    ...questionAndAnswer(run),
    passages: retrievedPassages(run.output),
  }),
});
```

| Scorer                                        | Kind                           | Runs                                              |
| --------------------------------------------- | ------------------------------ | ------------------------------------------------- |
| relevancy, grounding                          | LLM judge                      | Golden set, plus live on a sample of real traffic |
| coverage handling                             | LLM judge (needs ground truth) | Golden set only                                   |
| `searchedDocsGate`, `citesExpectedSourceGate` | code gates (score 0 or 1)      | Golden set                                        |

The gate in [docs-assistant.eval.ts](../apps/mastra/src/mastra/evals/docs-assistant.eval.ts):

- It ingests the golden corpus, then runs `runEvals({ target, data, gates, scorers: [{ scorer, threshold: 0.8 }] })`.
- `pnpm eval` fails if any gate or threshold misses, and a report is written to `eval-reports/`.

The other eval files:

- `retrieval.eval.ts`: hit@5 and MRR, comparing vector-only search with reranked search.
- `docs-baseline.eval.ts`: report only.
- `governance.eval.ts`: a guest can't retrieve an internal page.
- `mcp.eval.ts`: covers the MCP server.
- `docs-memory.eval.ts`: memory across runs (a preference and a correction applied in a later thread, a correction the docs contradict, a role downgrade).
- `docs-generative-ui.eval.ts`: the agent picks `Steps`, `ComparisonTable` or `SourceCards` when the answer has that shape, and plain text for a definition or an off-topic question.

## 9. Metrics ([details](./observability.md))

[run-outcome.ts](../apps/mastra/src/mastra/metrics/run-outcome.ts) tags each run with an outcome, as a metric on its trace:

```ts
export class TagRunOutcome implements Processor<'tag-run-outcome'> {
  processOutputResult({ result, messages, metrics }) {
    metrics?.emit(RUN_OUTCOME_METRIC, 1, {
      outcome: classifyCompletedRun(result),
    });
    return messages;
  }
}
```

The three outcomes:

- **resolved:** the answer cites a source URL, or the run only carried out a memory request.
- **escalated:** the answer opens by saying the docs don't cover the question, no source is cited, or a safety guard blocked the run.
- **failed:** an error, a limit, a guard whose own model failed ([lesson 4](./lessons-learned.md#4-a-guard-outage-is-not-a-safety-event)), or no usable answer.

Runs a guard stops never reach output processors. For those, the report reads `tripwireAbort` from the run span instead.

[run-report.ts](../apps/mastra/src/mastra/metrics/run-report.ts) and [route.ts](../apps/mastra/src/mastra/metrics/route.ts) serve `GET /metrics/docs-assistant?hours=24`, aggregated when requested from Mastra's stored spans and metrics: outcomes, cost per run and per resolved task, a token breakdown, and P50/P95 latency and time to first token.

The web app's **Metrics** page reads it, parses it with `DocsAssistantRunReportSchema` and shows the outcome mix, cost per resolved task, P50/P95 latency with time to first token apart from the total, and tokens split into input, cache read, cache write, text and reasoning ([details](./observability.md#the-metrics-page)).

## 10. Memory processors ([details](./memory-processors.md))

[memory-processors.ts](../apps/mastra/src/mastra/lib/memory-processors.ts), on the starter agent:

```ts
export const CHAT_PROMPT_TOKEN_LIMIT = 80_000; // under Haiku's 100K higher-price tier
export function memoryPromptProcessors(): InputProcessor[] {
  return [
    new ToolCallFilter({
      exclude: ['web_fetch', 'web_search'],
      preserveModelOutput: true,
    }),
    new TokenLimiterProcessor({
      limit: CHAT_PROMPT_TOKEN_LIMIT,
      trimMode: 'contiguous',
    }),
  ];
}
```

- **Order:** the filter runs first, then the limiter measures what's left.
- **Prompt cache:** both processors rewrite the prompt prefix, which restarts Anthropic's prompt cache. So the filter only touches earlier turns, trimming is contiguous, and the limit is set high enough that trimming is rare.
- **Re-fetch side effect:** with fetch results filtered out, the model doubted its own earlier answer and fetched the page again. An instruction line fixed this, and the second turn's input dropped from about 73K to 14K tokens.

## 11. MCP ([details](./mcp.md))

**Serving:** [docs-server.ts](../apps/mastra/src/mastra/mcp/docs-server.ts) exposes the search tool only:

```ts
export const docsMcpServer = new MCPServer({
  id: 'docs',
  name: 'Docs search',
  version: '1.0.0',
  tools: { searchDocs: searchDocsTool },
});
```

**Consuming:** [vetted-fetch.ts](../apps/mastra/src/mastra/mcp/vetted-fetch.ts) wraps one third-party server (the MCP reference fetch server, over stdio via `uvx`) behind one vetted tool:

```ts
export const FETCH_SERVER_PACKAGE = 'mcp-server-fetch@2026.11.27'; // pinned

execute: async ({ url, startIndex }) => {
  const check = checkFetchUrl(url, allowedHosts); // https, allowlisted host, no creds/port (SSRF guard)
  if (!check.ok) throw new Error(check.reason);
  const result = await fetchTool.execute(
    {
      url: check.url,
      max_length: 8000,
      start_index: startIndex ?? 0,
      raw: false,
    },
    {},
  );
  return {
    url: check.url,
    content: `<untrusted_page url="${check.url}">\n${capped.text}\n</untrusted_page>`,
    truncated,
  };
};
```

- **Server flags:** the server gets the same allowlist (`--allowed-hosts`), so redirects are held to it too, plus `--no-readability-js`.
- **No secrets passed:** the subprocess gets the MCP SDK's minimal environment, so API keys never reach it.
- **Lazy start:** the server starts on first use, so imports and tests don't spawn it.
- **Pure policy:** the rules are pure functions in `fetch-policy.ts`, unit-tested without starting the server.

## 12. Workflows

### 12.1 `page-summary`: [page-summary-workflow.ts](../apps/mastra/src/mastra/workflows/page-summary-workflow.ts)

```
{ url } → fetch-page (retries: 3) → summarize (retries: 2) → { summary, keyPoints, url, title }
```

- **Typed steps:** each step has input and output schemas, and Mastra validates the data between steps.
- **fetch-page:** only accepts `http(s)` URLs, with a 10-second timeout and a content-type check. The URL comes from a user, so [public-fetch.ts](../apps/mastra/src/mastra/lib/public-fetch.ts) refuses private and local addresses (SSRF). It checks the address as the socket connects, so redirects and hostnames that resolve to a private address are covered too. The Docs and Triage workflows reuse this step. Text extraction uses the dependency-free [page-text.ts](../apps/mastra/src/mastra/lib/page-text.ts).
- **summarize:** calls the summarizer with `structuredOutput`, so it gets a typed object back and parses no JSON.

### 12.2 `reviewed-page-summary`: suspend and resume ([source](../apps/mastra/src/mastra/workflows/reviewed-page-summary-workflow.ts))

```
{ url } → fetch-page → summarize → review-summary ⏸ ─┬─ approved → format-note → markdown
                                                     └─ rejected → bail()     → no markdown
```

```ts
execute: async ({ inputData, resumeData, suspend, bail }) => {
  if (!resumeData) return await suspend({ message, summary, keyPoints });
  if (!resumeData.approved) return bail({ decision: 'rejected', url, markdown: null, comment });
  return { ...inputData, summary: resumeData.summary ?? inputData.summary };
},
```

- **`execute` runs twice.** The first time there's no `resumeData`, so `suspend()` saves a snapshot of the run to Postgres.
- **Resuming:** `run.resume({ step, resumeData })` loads the snapshot and runs `execute` again. The call can come from Studio, the HTTP API or code.
- **Restarts:** a paused run survives a server restart.
- **`bail()`** ends the run successfully and skips the remaining steps.
- **Results:** the Summaries page lists this browser's last 10 finished runs from their stored snapshots, so notes are still there after a reload.

### 12.3 Triage: classifier, branching, human in the loop

[triage.ts](../apps/mastra/src/mastra/lib/triage.ts) holds the classifier (Haiku as a decision model) and the routing policy. [triage-branches.ts](../apps/mastra/src/mastra/workflows/triage-branches.ts) holds the branches both workflows share.

```
triage-request:  .classifier(triageClassifier) → route-request → .branch([
                     [routeIs('docs-question'),  answerFromDocs],          // docs assistant
                     [routeIs('summarize-page'), summarizeLinkWorkflow],   // nested workflow
                     [routeIs('general'),        answerGeneral] ]) → pickBranchResult

reviewed-triage: .classifier(…) → check-confidence → confirm-route ⏸ → same branches
```

The model supplies the judgement, and the policy is code, which keeps it testable:

```ts
export const AMBIGUITY_THRESHOLD = 0.5;
export const MIN_ROUTE_PROBABILITY = 0.6;
export function reviewReasonFor(classification, url) {
  if (route === null) return 'The classifier could not pick a route.';
  if (route === 'summarize-page' && !url)
    return 'Asked for a page summary, but the message has no URL.';
  if (ambiguity >= AMBIGUITY_THRESHOLD)
    return '…could fit more than one route…';
  if (routeProbabilities?.[route] < MIN_ROUTE_PROBABILITY)
    return `Low confidence in "${route}"…`;
  return null; // clear: no person needed
}
```

`confirm-route` only suspends when there is a review reason. The web app's Triage page lists waiting runs and resumes them with the route a person picks. A failed run can't be resumed, so for a page summary the step reads the page first: if that fails, the run suspends again with the reason (`urlError`) and the person can correct the URL. The page is then fetched a second time by the branch. Finished runs are listed from storage, like summaries.

## 13. Cross-cutting

### 13.1 Thinking blocks and memory

Every Claude agent passes `memorySafeAnthropicOptions` (`drop_block`). Mastra memory rewrites earlier turns, which would otherwise make the API reject replayed thinking blocks with a 400. See [Thinking blocks and memory](./thinking-blocks-and-memory.md).

### 13.2 Mock model for load testing ([details](./load-testing.md))

Every model reference goes through one switch in [load-test-model.ts](../apps/mastra/src/mastra/lib/load-test-model.ts):

```ts
export function chooseModel(id: string): string | LanguageModelV4 {
  if (!config) return id; // normal: model-router string
  return mocks.get(id) ?? createLoadTestModel(id, config); // LOAD_TEST_MOCK_MODEL=true
}
```

What it covers:

- **What gets mocked:** agents, the observational-memory model, the guards and the reranker. Triage uses `chooseDecisionModel`. Eval judges stay real.
- **The mock itself:** a hand-written `LanguageModelV4` that waits out the configured TTFT, then streams filler words at a set speed.
- **Structured output:** it returns the smallest value that fits the JSON schema.
- **Fault injection:** 429s (with `retry-after`) and 500s are real retryable `APICallError`s, so Mastra's own retries run.
- **Production guard:** it refuses to start in production, using Mastra's own rule for telling dev from production.

### 13.3 Lessons learned

The non-obvious problems found along the way, each with symptom, fix and cost, are in [Lessons learned](./lessons-learned.md).

## 14. Testing and checks ([details](./testing.md))

| Command                                | What it covers                                                                                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                    | oxfmt                                                                                                                                                       |
| `pnpm turbo build typecheck lint test` | All packages. Mastra unit tests never call a model: they use mock models (`createMockModel`), injected dependencies, and `InMemoryStore` for suspend/resume |
| `pnpm test:e2e`                        | Playwright                                                                                                                                                  |
| `pnpm eval`                            | Real models plus pgvector: golden set, retrieval, baseline, governance, MCP, memory across runs, generative UI                                              |

`mastra build` refuses to run while `mastra dev` is running in the same folder, so stop the dev server before running the build checks.

## 15. Decisions

| Decision                                                          | Why                                                                                   |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Mastra's built-in workflow engine                                 | Learning scope; Inngest worked but was dropped for now                                |
| One Postgres, separate `mastra` schema                            | No extra infrastructure; tables stay apart from Drizzle's                             |
| Local embeddings (fastembed)                                      | No key, no cost, deterministic                                                        |
| Policy in code, judgement in the model (triage, access, outcomes) | Thresholds are testable and easy to change                                            |
| Same-family judge (Sonnet grading Haiku)                          | Only one provider key; the bias risk is documented                                    |
| Custom spend cap instead of `TokenCostControl`                    | Stored metrics arrive too late to stop a short run                                    |
| Unit tests never call models                                      | Fast, free and deterministic; live behaviour is checked with evals and the dev server |

**Not planned:** deployment, CI, and load-test scripts (k6 or similar). The project runs locally only; checks are run by hand (§14).

**Possible next steps:**

- Trends on the Metrics page: the report per hour or day, so a change shows as a line rather than one number.
- Show users what the docs assistant remembers about them (a read-only view over `user-memory`, with a forget button).
- Tag memory with the classification of the pages actually retrieved in the run, instead of the writer's highest clearance, so harmless items survive a downgrade.
- Check `SourceCards` URLs against the pages search-docs returned in the run (server-side, before the answer is sent), not only by instruction and the eval.
- Render catalog components in the main Chat page too, for the docs assistant, and keep the AG-UI page as the protocol example.
- A2UI for interactive surfaces, if one is needed (a preferences form over `user-memory`, say), next to the read-only OpenUI components.
