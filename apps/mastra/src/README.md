# `apps/mastra/src`

All the source of the Mastra server. There is one folder, [`mastra/`](./mastra/README.md), because the `mastra` CLI looks for its entry point at `src/mastra/index.ts`.

These folder guides explain the code from the inside: what each folder does, how data moves through it, and what you wouldn't guess from reading it. The [docs folder](../../../docs/README.md) covers the same features from the outside (settings, API calls, how to try them).

## How the source becomes a server

```text
src/mastra/index.ts   (exports `mastra`)
        │  mastra dev / mastra build: bundles it, adds an HTTP server
        ▼
http://localhost:4111
  ├─ /api/...                  built-in routes for every agent and workflow
  ├─ /chat/:agentId            our routes (apiRoutes in index.ts)
  ├─ /ag-ui/docs-assistant
  ├─ /metrics/docs-assistant
  ├─ /api/mcp/docs/mcp         docs search over MCP
  └─ /                         Studio
```

You never write `app.listen()`. Registering an agent or workflow on the `Mastra` instance is what gives it an HTTP endpoint and a Studio page.

## Not obvious from the code

- **Imports here have no `.js` extension**, unlike `apps/api` and the packages. Those run as plain Node ESM, which needs the extension. This app is bundled first, so it uses TypeScript's `Bundler` resolution.
- **The working directory isn't `apps/mastra`.** `mastra dev` runs the bundle from `src/mastra/public/`, and `mastra start` runs it from `.mastra/output/`. A relative file path means something different in each. The [agents guide](./mastra/agents/README.md) shows where this matters.
- **`NODE_ENV` is `production` even in dev.** `mastra dev` sets `MASTRA_DEV=true` as well, and that is the one to check. See [lesson 5](../../../docs/lessons-learned.md#5-mastra-dev-runs-with-node_envproduction).
- **The web app never imports this code.** Both sides import schemas from `@repo/contracts`, and that package is all they share.

## Where to start

Open [`mastra/README.md`](./mastra/README.md). It has the map, a reading order, and the ideas the other guides build on.
