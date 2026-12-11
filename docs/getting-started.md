# Getting Started

For a full walkthrough of local Docker Postgres management, running individual workspaces, production builds, and troubleshooting, see [Running Locally](./running-locally.md).

## Prerequisites

- **Node.js** `>= 22.0.0`
- **pnpm** `10.x` (managed via `packageManager` in root `package.json`)
- **Docker** & **Docker Compose** (for local PostgreSQL)
- **uv** (`uvx` on the PATH), for the learning coach's MCP fetch server. Only needed when that tool runs; see [MCP](./mcp.md).

## 1. Install Dependencies

```bash
pnpm install
```

> **Note:** Packages with install scripts (`esbuild`, `lightningcss`, `@nestjs/core`) are explicitly allowed in `pnpm-workspace.yaml` under `onlyBuiltDependencies`.

## 2. Configure Environment Variables

Copy the example environment files at the root and in each workspace:

**macOS / Linux:**

```bash
cp .env.example .env
cp packages/db/.env.example packages/db/.env
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
cp apps/mastra/.env.example apps/mastra/.env
```

**Windows (PowerShell):**

```powershell
Copy-Item .env.example .env
Copy-Item packages/db/.env.example packages/db/.env
Copy-Item apps/api/.env.example apps/api/.env
Copy-Item apps/web/.env.example apps/web/.env
Copy-Item apps/mastra/.env.example apps/mastra/.env
```

### Key Environment Variables

| Variable                                  | Default                                                | Description                                                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                            | `postgresql://postgres:postgres@localhost:5433/app_db` | PostgreSQL connection string used by `@repo/db` and `@repo/api`                                                                                          |
| `API_PORT`                                | `3001`                                                 | Port for the NestJS API server                                                                                                                           |
| `CORS_ORIGIN`                             | `http://localhost:3000`                                | Allowed frontend origin (with `credentials: true`)                                                                                                       |
| `VITE_API_URL`                            | `http://localhost:3001`                                | Browser-side API base URL for `@repo/web`                                                                                                                |
| `VITE_MASTRA_URL`                         | `http://localhost:4111`                                | Browser-side Mastra server URL for `@repo/web`                                                                                                           |
| `ANTHROPIC_API_KEY`                       | (none)                                                 | Model key for `@repo/mastra` agents (`apps/mastra/.env`)                                                                                                 |
| `CORS_ORIGIN`                             | `http://localhost:3000`                                | Web origin(s) allowed to call Mastra (`apps/mastra/.env`)                                                                                                |
| `DOCS_ASSISTANT_SCORE_SAMPLE_RATE`        | `0.1`                                                  | Share (0 to 1) of live docs-assistant answers graded by the judges (`apps/mastra/.env`)                                                                  |
| `DOCS_ASSISTANT_MAX_RUN_COST_USD`         | `0.05`                                                 | Spend cap per docs-assistant answer, in USD (`apps/mastra/.env`; see [Guardrails](./guardrails.md))                                                      |
| `MCP_FETCH_ALLOWED_HOSTS`                 | `mastra.ai`                                            | Comma-separated hosts (and their subdomains) the learning coach may fetch through the MCP fetch server (`apps/mastra/.env`; see [MCP](./mcp.md))         |
| `LOAD_TEST_MOCK_MODEL` (+ `MOCK_MODEL_*`) | unset                                                  | `true` swaps every model for a fake one with configurable latency and errors, for load tests (`apps/mastra/.env`; see [Load testing](./load-testing.md)) |
| `OBSERVABILITY_DATABASE_URL`              | `DATABASE_URL`                                         | Postgres for Mastra traces and metrics; set a dedicated database in production (`apps/mastra/.env`)                                                      |

## 3. Start PostgreSQL & Run Migrations

Start the local PostgreSQL 16 container:

```bash
docker compose up -d
```

Apply Drizzle SQL migrations:

```bash
pnpm db:migrate
```

## 4. Run Development Servers

```bash
pnpm dev
```

Turborepo automatically builds `@repo/contracts` and `@repo/db` first (`dependsOn: ["^build"]`), then starts:

- **Web (`@repo/web`):** `http://localhost:3000`
- **API (`@repo/api`):** `http://localhost:3001` (health check at `http://localhost:3001/health`)

## Common Root Commands

| Command             | Description                                                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`          | Start all workspaces in watch/dev mode                                                                                       |
| `pnpm build`        | Build all packages and apps via Turborepo                                                                                    |
| `pnpm lint`         | Run type-aware Oxlint across all workspaces                                                                                  |
| `pnpm format`       | Format project files with Oxfmt                                                                                              |
| `pnpm format:check` | Check formatting with Oxfmt (or `pnpm turbo format:check`)                                                                   |
| `pnpm typecheck`    | Run TypeScript typechecking across all workspaces                                                                            |
| `pnpm test`         | Run Vitest unit tests across workspaces                                                                                      |
| `pnpm db:generate`  | Generate a new Drizzle SQL migration from `packages/db/src/schema.ts`                                                        |
| `pnpm db:migrate`   | Apply pending Drizzle migrations to PostgreSQL                                                                               |
| `pnpm db:push`      | Push schema directly to PostgreSQL (dev prototyping only)                                                                    |
| `pnpm test:e2e`     | Run the Playwright E2E test suite                                                                                            |
| `pnpm eval`         | Run the docs-assistant evals against real models; fails below the thresholds (see [Testing](./testing.md#evals-apps-mastra)) |
| `pnpm clean`        | Remove build artifacts across all workspaces                                                                                 |
