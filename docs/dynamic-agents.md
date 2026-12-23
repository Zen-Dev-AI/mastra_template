# Dynamic agents: config from the request context

A Mastra agent's `model`, `tools`, `instructions` and `memory` can each be a function of the request context. Mastra resolves them on every call. The docs assistant uses that for its model and tools, keyed on the caller's `role` (the same request-context key as [Governance](./governance.md)):

| Role              | Model                         | Tools                            |
| ----------------- | ----------------------------- | -------------------------------- |
| `guest` (no role) | `anthropic/claude-haiku-5-5`  | `search-docs`                    |
| `employee`        | `anthropic/claude-sonnet-5-5` | `search-docs`, `list-docs-pages` |
| `admin`           | `anthropic/claude-sonnet-5-5` | `search-docs`, `list-docs-pages` |

- **Model:** guests are anonymous public traffic, so they get the small, fast model. Staff get the stronger one. The map is `DOCS_MODEL_BY_ROLE` in `apps/mastra/src/mastra/lib/docs-assistant-profile.ts`.
- **Tools:** `list-docs-pages` lists the index's pages (URL, title, topic, section, classification), so staff can ask "what do the docs cover?". Guests don't get it, so the inventory of the index isn't public. It runs a metadata-only pgvector query with the same role filter as search, so it never lists a page the caller can't search.
- **Memory:** the same setup for every role, so it isn't a function of the request context here. Every role also gets the three memory tools (`save-user-preferences`, `record-correction` and `forget-user-memory`). What a user has saved is filtered by role when it's read. See [Memory across runs](./memory-across-runs.md).

```ts
model: ({ requestContext }) => DOCS_MODEL_BY_ROLE[roleFrom(requestContext)],
tools: ({ requestContext }): ToolsInput =>
  canListPages(roleFrom(requestContext))
    ? { searchDocsTool, listDocsPagesTool, ...userMemoryTools }
    : { searchDocsTool, ...userMemoryTools },
```

## Things to know

- **Spend cap.** Each step is priced from the model it actually used, so `DOCS_ASSISTANT_MAX_RUN_COST_USD` (default $0.05) covers Sonnet runs too. A Sonnet answer costs roughly 10 to 20 times a Haiku one. Raise the cap if staff runs start hitting it.
- **Evals and live scoring** run without a role, so they measure the guest setup (Haiku). To evaluate the staff setup, give each `runEvals` data item a `requestContext` with `role: 'employee'`.
- **Prompt cache.** The model and tool list are part of the cached prefix. A role always gets the same model and tools, so caching still works within a role.
- **Trying it:** in Studio, pick a role preset on the Docs Assistant's chat (`pnpm dev` loads `apps/mastra/request-context-presets.json`). Or send `"requestContext": { "role": "employee" }` to `POST /api/agents/docs-assistant/generate`.
