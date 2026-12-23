# Documentation

Welcome to the documentation for **base_starter**, a production-ready TypeScript monorepo template built with Turborepo, pnpm, NestJS 12, Drizzle ORM, TanStack Start, Tailwind CSS v4, Zod v4, Oxlint, Vitest, and Playwright.

## Contents

- [Getting Started](./getting-started.md) — Quick overview, environment variable reference, and common root commands.
- [Running Locally](./running-locally.md) — Detailed local setup: Docker Postgres lifecycle, dev & production servers, verification, local E2E, and troubleshooting.
- [Architecture](./architecture.md) — Monorepo topology, dependency boundaries, TypeScript configs, ESM conventions, and Turborepo task graph.
- [Adding a Feature](./adding-a-feature.md) — End-to-end guide to building a new vertical slice (Zod contracts, Drizzle, NestJS, TanStack Query, TanStack Form, Playwright).
- [Guardrails](./guardrails.md) — The docs assistant's guards (prompt injection, PII, untrusted passages, spend cap, repeated tool failures) and how a block shows up.
- [RAG](./rag.md) — How the docs assistant's search works: chunk metadata, hybrid (filtered) vector search, the reranker, and where the settings live.
- [Governance](./governance.md): classification on ingest (public, internal, confidential) and role filters enforced in the vector query.
- [Dynamic agents](./dynamic-agents.md): the docs assistant's model and tools follow the caller's role.
- [Memory across runs](./memory-across-runs.md): the docs assistant's per-user preferences and corrections, filtered by role, with a versioned schema and in-place migration.
- [Generative UI](./generative-ui.md): the docs assistant's component catalog (OpenUI over AG-UI), validated with Zod and shown as text when invalid; compared with A2UI.
- [Memory processors](./memory-processors.md): how the chat agent drops old web results and caps its prompt, and what that does to prompt caching.
- [MCP](./mcp.md): docs search served as an MCP server, and the vetted wrapper around the third-party fetch server.
- [Technical overview](./technical-overview.md): how `apps/mastra` is put together, with the key code for each feature. Start here.
- [Folder guides](../apps/mastra/src/mastra/README.md): a README in every folder of `apps/mastra/src`, with its data flow, key code and the ideas that aren't obvious from reading it.
- [Thinking blocks and memory](./thinking-blocks-and-memory.md): why every Claude agent sets `drop_block`, what it costs, and when it's needed.
- [Lessons learned](./lessons-learned.md): the non-obvious problems found while building `apps/mastra`, with symptom, fix and cost for each.
- [Load testing](./load-testing.md): the mock model (`LOAD_TEST_MOCK_MODEL`) with configurable TTFT, length, and 429/500 injection.
- [Observability](./observability.md) — What Mastra traces on its own, the docs assistant's outcome tag, and the cost, latency and outcome report (`GET /metrics/docs-assistant`).
- [Testing](./testing.md) — Vitest unit tests, docs-assistant evals (`pnpm eval`), Playwright E2E architecture, database fixtures, and local test execution.
