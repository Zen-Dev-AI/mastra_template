# Running Locally

This guide covers everything needed to run, inspect, reset, and troubleshoot the monorepo on your local machine.

## Prerequisites

- **Node.js `>= 22.0.0`** — check with `node -v`
- **pnpm `10.x`** — check with `pnpm -v` (or enable via `corepack enable`)
- **Docker** with Docker Compose v2 — check with `docker compose version`

---

## 1. Environment Files

The monorepo reads `.env` files per workspace. Copy all five templates before starting:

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

### Default Local Ports & URLs

| Service                          | Default URL             | Configured By                                       |
| -------------------------------- | ----------------------- | --------------------------------------------------- |
| PostgreSQL                       | `localhost:5433`        | `POSTGRES_PORT`, `DATABASE_URL`                     |
| NestJS API (`@repo/api`)         | `http://localhost:3001` | `API_PORT`                                          |
| TanStack Start Web (`@repo/web`) | `http://localhost:3000` | Vite dev/preview server (`apps/web/vite.config.ts`) |
| Mastra Studio (`@repo/mastra`)   | `http://localhost:4111` | `mastra dev` (`PORT` in `apps/mastra/.env`)         |

> The Docker PostgreSQL container is published on host port **5433**, not 5432, so it never collides with a natively installed PostgreSQL (which usually owns 5432). Inside the container it still listens on 5432.

> **Important:** The web app is an SPA, so the browser calls the API directly at `VITE_API_URL` and Mastra at `VITE_MASTRA_URL`. `CORS_ORIGIN` (in both `apps/api/.env` and `apps/mastra/.env`) must match the exact origin you open the web app on (`http://localhost:3000`, not `http://127.0.0.1:3000`), or the servers will reject its requests.

> **pgvector:** Postgres runs the `pgvector/pgvector:pg16` image (for the RAG example). A volume created by the earlier `postgres:16-alpine` image needs a one-time `REINDEX DATABASE app_db;` after switching, because the two images sort text differently.

---

## 2. Local PostgreSQL (Docker Compose)

Start the PostgreSQL 16 container in the background:

```bash
docker compose up -d
```

Check container status and wait until it reports `(healthy)`:

```bash
docker compose ps
```

### Applying Migrations

Run pending Drizzle migrations from the repository root:

```bash
pnpm db:migrate
```

### Inspecting or Resetting the Database

- **Open Drizzle Studio** (visual DB browser):
  ```bash
  pnpm --filter @repo/db exec drizzle-kit studio
  ```
- **Open `psql` inside the Postgres container:**
  ```bash
  docker compose exec postgres psql -U postgres -d app_db
  ```
- **View Postgres logs:**
  ```bash
  docker compose logs -f postgres
  ```
- **Stop Postgres (keeping data):**
  ```bash
  docker compose stop
  ```
- **Wipe all local data and recreate from scratch:**
  ```bash
  docker compose down -v
  docker compose up -d
  pnpm db:migrate
  ```

---

## 3. Starting Development Servers

### Run Everything Together (Recommended)

```bash
pnpm dev
```

What happens under the hood:

1. Turborepo runs `^build` first, compiling `@repo/contracts` and `@repo/db` to `dist/`.
2. All workspace `dev` tasks start in parallel via Turborepo's TUI:
   - `@repo/contracts` and `@repo/db` run `tsc --watch` so contract/schema changes recompile automatically.
   - `@repo/api` compiles into `dist-dev/` and runs `tsc --watch` plus `node --watch dist-dev/main.js` on `http://localhost:3001`.
   - `@repo/web` runs `vite dev --port 3000` on `http://localhost:3000`.

### Run Individual Workspaces

If you prefer separate terminal tabs:

```bash
# 1. Build shared packages once (or run their dev watchers)
pnpm --filter @repo/contracts --filter @repo/db build

# 2. Terminal A — API
pnpm --filter @repo/api dev

# 3. Terminal B — Web
pnpm --filter @repo/web dev
```

### Run Production Builds Locally

To test the exact compiled output used in production and CI:

```bash
pnpm build
```

Then start the built servers in two terminals:

```bash
# Terminal A — Compiled NestJS API (node dist/main.js)
pnpm --filter @repo/api start

# Terminal B — Preview of the built SPA (serves apps/web/dist/client)
pnpm --filter @repo/web start
```

---

## 4. Verifying Your Local Setup

1. **API health check:**
   ```bash
   curl http://localhost:3001/health
   # Expected: {"status":"ok"}
   ```
2. **Mastra features in the browser** (needs `ANTHROPIC_API_KEY` in `apps/mastra/.env`):
   - `http://localhost:3000/chat`: chat with an agent. Reload to confirm the Learning Coach's history comes back from memory.
   - `http://localhost:3000/summaries`: summarize a page with review on, then approve or reject it.
   - `http://localhost:3000/docs`: add a docs page, then ask the Docs Assistant about it.
   - `http://localhost:3000/triage`: send a message and watch the classifier route it. With review on, try an unclear one such as "Summarize that article": the run waits under "Waiting for you" until you pick a route.

---

## 5. Running Playwright E2E Tests Locally

1. Install Chromium once:
   ```bash
   pnpm --filter @repo/e2e exec playwright install chromium
   ```
2. Ensure shared packages are built (`pnpm build`). Docker is not needed: the suite runs its own in-memory Postgres (PGlite).
3. Run the suite:
   ```bash
   pnpm test:e2e
   ```

> **Note:** The suite never touches your dev servers or dev data. It uses a throwaway in-memory Postgres (PGlite) on `:5434` and starts its own API on `:3101` and web app on `:3100`, so it can run while `pnpm dev` is up.

For interactive debugging with Playwright's UI runner:

```bash
pnpm --filter @repo/e2e test:e2e:ui
```

---

## 6. Troubleshooting

| Symptom                                                                                           | Cause & Fix                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ECONNREFUSED 127.0.0.1:5433`                                                                     | PostgreSQL container is not running. Run `docker compose up -d` and verify `docker compose ps`.                                                                           |
| `relation "<table>" does not exist`                                                               | Migrations haven't been applied yet. Run `pnpm db:migrate`.                                                                                                               |
| `mastra dev` crashes with `does not provide an export named ...` after a `@repo/contracts` change | `mastra dev` caches its bundle of the contracts package. Stop `pnpm dev`, delete `apps/mastra/.mastra` and `packages/contracts/node_modules/.cache`, then start it again. |
| Port `3000`, `3001`, or `5433` already in use                                                     | Stop the conflicting local process, or change `POSTGRES_PORT` / `API_PORT` in your `.env` files (and update `DATABASE_URL`, `VITE_API_URL`, `CORS_ORIGIN`).               |
| TypeScript complains about missing exports from `@repo/contracts` or `@repo/db`                   | Clean and rebuild workspace outputs: `pnpm clean && pnpm build`.                                                                                                          |
