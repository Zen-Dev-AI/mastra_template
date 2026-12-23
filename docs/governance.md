# Governance: classified docs and role filters

Every ingested page has a classification, and every docs search is limited to what the caller's role may see. The limit is a filter in the pgvector query. It is never an instruction in the prompt, so no prompt injection or model mistake can widen it.

## Classification on ingest

The `ingest-pages` workflow takes an optional `classification` for all the URLs in the request:

| Classification | Meaning                                      |
| -------------- | -------------------------------------------- |
| `public`       | Safe for anyone. The default for a new page. |
| `internal`     | Employees only.                              |
| `confidential` | Admins only.                                 |

It is stored on every chunk's metadata, next to `url`, `topic` and `section`, with a btree index.

Re-ingesting a page replaces its chunks but keeps its classification, so refreshing an internal page can't make it public by accident (`classificationFor` in `apps/mastra/src/mastra/lib/docs-pages.ts`). To change the classification, ingest the page again and send the new one:

```json
{
  "urls": ["https://mastra.ai/docs/agents/tools"],
  "classification": "internal"
}
```

The web app's ingest form doesn't send a classification: a new page added there is `public`, and an existing one keeps what it has.

## Roles

The role comes from the request context key `role` (`ClassificationSchema` and `DocsRoleSchema` are in `@repo/contracts/mastra`; the rules are in `apps/mastra/src/mastra/lib/access.ts`):

| Role              | Can retrieve                         |
| ----------------- | ------------------------------------ |
| `guest` (no role) | `public`                             |
| `employee`        | `public`, `internal`                 |
| `admin`           | `public`, `internal`, `confidential` |

- **No role means `guest`** (least privilege). The web app sends none.
- **An unknown role is rejected.** The docs assistant declares `requestContextSchema`, so `generate`/`stream` fail with HTTP 400 before any model call. The `search-docs` tool validates it too.
- **Chunks without a classification match no role.** Pages ingested before this feature stay hidden until they are re-ingested.

The role also chooses the docs assistant's model and tools: see [Dynamic agents](./dynamic-agents.md).

## Where it's enforced

`search-docs` reads the role from the request context and passes `accessFilterFor(role)` (`{ classification: { $in: [...] } }`) to `searchDocs`. `buildDocsFilter` then ANDs it with the topic or section the model asked for. The model's tool input has no filter field, so it can narrow a search but never widen it. The reranker only sees the candidates that passed the filter.

## Setting the role

- **Studio:** `pnpm dev` starts Mastra with `--request-context-presets ./request-context-presets.json`. Pick guest, employee or admin from the request context dropdown on the agent's chat.
- **API:** send `"requestContext": { "role": "employee" }` in the body of `POST /api/agents/docs-assistant/generate` (or `/stream`).
- **Code:** `const requestContext = new RequestContext(); requestContext.set('role', 'employee');`, then pass `{ requestContext }` to `generate`.

> **Local only:** there is no authentication, so the Mastra API trusts whatever role the client sends. That's fine for this project, which only runs locally: the role filter shows how access is enforced inside the query, not who the caller is. With real users, the role would have to come from the authenticated user (Mastra server auth plus a middleware that sets `role` from `getRequestUser(...)`), never from the request body.

## Testing

- Unit: `lib/access.spec.ts` (clearance, default role, validation, filter shape) and `lib/docs-search.spec.ts` (the access filter is always kept).
- Live (`pnpm eval`, `evals/governance.eval.ts`): ingests a page as `confidential` into the real index. Guest and employee searches must not return it and an admin search must; through the agent tool, an unknown role must fail. The page's chunks are deleted afterwards.
