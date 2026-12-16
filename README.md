# zen_dev_mastra

A lean, production-ready TypeScript monorepo starter using **Turborepo**, **pnpm workspaces**, **NestJS 12**, **Drizzle ORM (PostgreSQL)**, **TanStack Start**, **Tailwind CSS v4**, **Zod v4**, **Oxlint**, **Vitest**, **Playwright**, and **Mastra** (AI agents).

Includes in-app pages for Mastra agents and workflows (chat, page summaries with human review, RAG over docs, classifier-routed triage), an eval gate, guardrails and a cost/latency report for the docs assistant (`pnpm eval`, [Guardrails](./docs/guardrails.md)), built with TanStack Query (`@tanstack/react-query`) and TanStack Form (`@tanstack/react-form`), plus structured Pino logging, `helmet`, graceful shutdown, and `/health` + `/health/ready` checks.

## Quick Start

```bash
pnpm install
docker compose up -d
pnpm db:migrate
pnpm dev
```

- Web app: `http://localhost:3000`
- API server: `http://localhost:3001`
- Mastra Studio and agent API: `http://localhost:4111` (set `ANTHROPIC_API_KEY` in `apps/mastra/.env`)

## Documentation

See the [`docs/`](./docs/README.md) directory for full guides:

- [Getting Started](./docs/getting-started.md)
- [Running Locally](./docs/running-locally.md)
- [Architecture](./docs/architecture.md)
- [Adding a Feature](./docs/adding-a-feature.md)
- [Guardrails](./docs/guardrails.md)
- [RAG](./docs/rag.md)
- [Governance](./docs/governance.md)
- [Dynamic agents](./docs/dynamic-agents.md)
- [Memory processors](./docs/memory-processors.md)
- [MCP](./docs/mcp.md)
- [Technical overview](./docs/technical-overview.md)
- [Lessons learned](./docs/lessons-learned.md)
- [Load testing](./docs/load-testing.md)
- [Observability](./docs/observability.md)
- [Testing](./docs/testing.md)
