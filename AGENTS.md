# AGENTS.md

Guidelines for coding agents and contributors working in this monorepo.

## Workspace Layout

- `packages/typescript-config` (`@repo/typescript-config`): Shared `base.json`, `node.json`, and `react-app.json`.
- `packages/contracts` (`@repo/contracts`): Zod v4 schemas and inferred TypeScript types only. Zero DB or framework dependencies.
- `packages/db` (`@repo/db`): Drizzle ORM schema, client factory, SQL migrations, and `@repo/db/testing` (`createTestDb()`, an in-memory PGlite for tests).
- `apps/api` (`@repo/api`): NestJS 12 REST API (built-in Standard Schema validation, `nestjs-pino`, `helmet`, Vitest 4).
- `apps/web` (`@repo/web`): TanStack Start (Vite 8, React 19, TanStack Router, TanStack Query, TanStack Form, Tailwind CSS v4, `ky`).
- `apps/e2e` (`@repo/e2e`): Playwright E2E and API contract test suite.
- `apps/mastra` (`@repo/mastra`): Mastra agents, tools, and workflows under `src/mastra/` (built and served by the `mastra` CLI, Studio on port 4111). Storage is `@mastra/pg` on `DATABASE_URL`, in the `mastra` schema. Its workflow I/O schemas live in `@repo/contracts/mastra`.

## Strict Architectural Rules

1. **ESM everywhere:** All workspaces use `"type": "module"`.
2. **`.js` extensions in `NodeNext`:** Always use `.js` extensions on relative imports in `packages/contracts`, `packages/db`, `apps/api`, and `apps/e2e`. `apps/mastra` uses `Bundler` resolution (the `mastra` CLI bundles it), so its relative imports have no extension.
3. **Dependency boundaries:**
   - `apps/web` MUST ONLY import `@repo/contracts` from the workspace — never `@repo/db`, `@repo/mastra` or server-only packages. It talks to Mastra through the browser clients `@mastra/client-js`, AI SDK UI (`ai`, `@ai-sdk/react`) and, for the Generative UI page, AG-UI (`@ag-ui/client`).
   - `packages/contracts` MUST NOT import Drizzle, NestJS, or React.
   - `apps/mastra` MUST NOT write to the `public` schema: Mastra owns the `mastra` schema, Drizzle owns `public`.
4. **Contract-first validation:**
   - Define request/response/error schemas in `@repo/contracts` using Zod v4 (`z.uuid()`, `z.iso.datetime()`).
   - In `apps/api`, pass each schema to its param decorator (`@Body({ schema: CreateItemSchema }) body: CreateItem`, the same for `@Query` and `@Param`) and declare each response schema with `@SerializeOptions({ schema: ItemSchema })`. The global `StandardSchemaValidationPipe` skips a param with no `schema`, so every `@Body`/`@Query`/`@Param` needs one (or a param pipe such as `ParseUUIDPipe`); `controller-schemas.spec.ts` fails otherwise.
   - In `apps/web`, put API calls in `src/api/<entity>.ts` using the shared ky instance from `src/api/client.ts`, and parse every response with its `@repo/contracts` schema.
   - Mastra calls work the same way: `src/api/mastra-client.ts` holds the shared `MastraClient`, and workflow results are parsed with the `@repo/contracts/mastra` schemas the workflows themselves declare. Streaming chat uses `useChat()` against the Mastra server's `/chat/:agentId` route.
5. **NestJS DI & Testing:**
   - Do NOT use `import type` for classes injected in NestJS constructors (`emitDecoratorMetadata` needs the runtime class reference).
   - Co-locate unit tests (`*.spec.ts`) and test data factories (`*.factory.ts`) inside each feature folder (both are excluded from `dist/` by `tsconfig.build.json`).
6. **Data access (`apps/api`):**
   - Drizzle queries live in the feature's service (`<feature>.service.ts`). Do NOT add a repository that only forwards one Drizzle call per method: Drizzle is already the typed query API.
   - Extract a `<feature>.repository.ts` (an `@Injectable()` in the same feature folder, injected like any provider) only when the same query or write is needed by more than one service, or when the service also coordinates queues, workflows, storage or other services and moving its SQL out makes that flow readable.
   - A write with rules (allowed status transitions, guarded `UPDATE … WHERE`) has exactly one owner function. Once a second caller needs it, move it to a repository; never copy a guarded query.
   - Test SQL against `createTestDb()` (PGlite with the real migrations), because the SQL is often the logic. Do NOT mock Drizzle or a repository to test it.
7. **TypeScript 7 toolchain:**
   - `apps/api` builds with plain `tsc`. Do NOT add `@nestjs/cli` or `nest build`/`nest start`: the Nest CLI needs the TypeScript JS API, which TypeScript 7 does not ship.
   - `@types/*` are not auto-included. When a workspace needs Node (or other) globals, add them to that workspace's `compilerOptions.types`, not to the shared presets.
8. **Web app layout (`apps/web/src`):**
   - The app runs TanStack Start in SPA mode (no SSR, no server functions). Read config from `import.meta.env.VITE_*` via `lib/config.ts`, never `process.env`.
   - `router.tsx` is the only file at the `src` root (the TanStack Start entry). Everything else lives in a folder.
   - `api/`: API calls and query options. `lib/`: `config.ts` (env/config), `utils.ts` (`cn`), `helpers.ts` (reusable helpers).
   - `pages/`: file-based routes, one folder per page (`pages/summaries/index.tsx`). Page-only code goes in that page's `components/`, `hooks/` or `lib/`, which the route generator ignores.
   - `components/`: components shared across pages. `components/ui/` holds shadcn primitives, `components/layouts/` the app shell and `components/chat/` the agent chat.
   - `styles/globals.css` holds Tailwind and the shadcn theme; `generated/routeTree.gen.ts` is generated, never edit it.

## Mastra Skills

`.claude/skills/mastra` and `.claude/skills/mastra-factory` come from `mastra-ai/skills` (pinned in `skills-lock.json`) and are excluded from formatting. They carry one local patch: the `mastra` skill must get the user's approval before sending any report to the Mastra feedback endpoint (`SKILL.md` "Reporting feedback" and `references/feedback.md`). Reapply it after `npx skills update`.

## Verification Commands

Run from the repository root before finishing any change:

```bash
pnpm turbo build
pnpm turbo typecheck
pnpm turbo lint
pnpm turbo format:check
pnpm turbo test
```

For schema changes:

```bash
pnpm db:generate
pnpm db:migrate
```
