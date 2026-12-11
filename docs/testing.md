# Testing

This monorepo combines **Vitest 4** for fast unit tests and **Playwright** for end-to-end browser and API contract tests.

## Unit Tests (`Vitest`)

- Configured in `apps/api/vitest.config.ts` with `globals: true` and Vite 8 `resolve.tsconfigPaths: true`.
- Unit tests live alongside source files as `*.spec.ts` (excluded from production builds by `apps/api/tsconfig.build.json`).
- **Database tests use PGlite** (Postgres compiled to WASM, in memory). `createTestDb()` from `@repo/db/testing` returns a fully migrated Drizzle `db`, a `reset()` that empties every table, and `close()`. No Docker needed:

  ```ts
  import { createTestDb, type TestDb } from '@repo/db/testing';

  let testDb: TestDb;
  beforeAll(async () => {
    testDb = await createTestDb();
  });
  afterAll(() => testDb.close());
  beforeEach(() => testDb.reset());
  ```

  The starter's removed Todos slice used this in `todos.service.spec.ts` (find it with `git log --diff-filter=D --oneline -- apps/api/src/todos`). `@repo/db/testing` is a separate entry point, so production code never loads PGlite; a workspace that uses it adds `@electric-sql/pglite` as a devDependency.

Run all unit tests via Turborepo:

```bash
pnpm test
```

Run in watch mode for the API:

```bash
pnpm --filter @repo/api test:watch
```

## Playwright E2E Tests (`apps/e2e`)

Playwright tests live in `apps/e2e/tests/` and are configured in `apps/e2e/playwright.config.ts`:

- **Isolated from dev, no Docker:** settings live in `apps/e2e/setup/env.ts`. The suite starts its own servers (`@repo/api` on `http://localhost:3101`, `@repo/web` on `http://localhost:3100`) and never reuses running ones, so it is safe to run while `pnpm dev` is up.
- **Global setup (`apps/e2e/setup/global-setup.ts`):** starts a migrated in-memory PGlite and serves it over TCP on `127.0.0.1:5434` with `@electric-sql/pglite-socket`. The API under test and the fixtures connect to it with their normal Postgres driver. It is discarded when the run ends.
- **Database Fixture (`apps/e2e/fixtures/db.fixture.ts`):** Extends `@playwright/test` with `db` and `resetDb` fixtures using `createDb()` from `@repo/db`. Each test empties every table in the public schema (`TRUNCATE ... RESTART IDENTITY CASCADE`) for deterministic runs.
- **Contract Assertions:** API tests parse responses with Zod schemas imported from `@repo/contracts` (for example `ApiErrorResponseSchema` in `apps/e2e/tests/smoke.spec.ts`).

### Running E2E Tests Locally

1. Install Chromium (first time only):
   ```bash
   pnpm --filter @repo/e2e exec playwright install chromium
   ```
2. Build shared packages and run Playwright:
   ```bash
   pnpm build
   pnpm test:e2e
   ```
3. To debug interactively with Playwright UI:
   ```bash
   pnpm --filter @repo/e2e test:e2e:ui
   ```
