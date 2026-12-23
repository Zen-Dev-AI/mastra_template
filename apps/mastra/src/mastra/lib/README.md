# `lib/`

Plain functions and settings used by the agents and workflows. Most of the project's rules live here, because a function is easier to test than a prompt.

## Files

| File                        | What it does                                             | Used by                          |
| --------------------------- | -------------------------------------------------------- | -------------------------------- |
| `rag.ts`                    | Every search setting, plus chunking and embedding        | Ingest and search                |
| `docs-search.ts`            | Filtered vector search, then reranking                   | `search-docs` tool               |
| `relevance-scorer.ts`       | Asks a small model "how relevant is this passage?"       | The reranker                     |
| `docs-pages.ts`             | Lists the indexed pages; decides a page's classification | `list-docs-pages` tool, ingest   |
| `access.ts`                 | What each role may read                                  | Search, tools, memory            |
| `docs-assistant-profile.ts` | Which model and tools each role gets                     | Docs assistant                   |
| `triage.ts`                 | The classifier's questions, and the routing rules        | Triage workflows                 |
| `public-fetch.ts`           | A `fetch` that refuses private addresses                 | Page summaries, ingest           |
| `page-text.ts`              | HTML to plain text                                       | Page summaries, ingest           |
| `memory-processors.ts`      | Shrinks long chats                                       | Chat agent                       |
| `anthropic-options.ts`      | One Claude setting every agent with memory needs         | Agents                           |
| `load-test-model.ts`        | A fake model for load tests                              | Every model, via `chooseModel()` |

## Data flow: RAG

RAG means finding relevant text first, then asking the model to answer from it.

```text
WRITE (ingest)   page → chunks of ~1,000 characters → embed each → pgvector
                                                       (384 numbers)  + url, topic, section,
                                                                        classification, text

READ (search)    question → embed → nearest 10 chunks that the role may read
                                             │  drop those under 0.5 similarity
                                             ▼
                              small model scores each one, in parallel
                                             ▼
                      50% that score + 30% vector score + 20% original rank → best 5 → agent
```

Both halves must use the same embedder. Vectors from two models can't be compared, and nothing would raise an error: the results would just be bad. That is why the settings share one file.

## Key code

### The model can narrow a search, never widen it

From `docs-search.ts`:

```ts
if (accessFilter) {
  clauses.push(accessFilter);
}
if (clauses.length === 0) {
  return undefined;
}
return clauses.length === 1 ? clauses[0] : ({ $and: clauses } as DocsFilter);
```

The model may pass a `topic` or `section`. The role filter comes from the server and is ANDed on. The tool has no input field for it, so no prompt can remove it. "Please don't show confidential pages" in the instructions would be a request; this is a rule.

### Checking the address when the connection opens

From `public-fetch.ts`:

```ts
const [first] = addresses;
if (!first || !addresses.every(({ address }) => isAllowed(address))) {
  callback(new PrivateAddressError(hostname), '');
  return;
}
```

A user types a URL and the server fetches it. Without a check, `http://localhost:5432` or a cloud metadata address would work too. This attack is called SSRF (server-side request forgery).

Checking the URL text isn't enough. `innocent.example` can resolve to `127.0.0.1`, a public page can redirect to a private one, and DNS can answer differently the second time it's asked. This code checks the address the socket is about to use, so all three are covered in one place.

### The model judges, the code decides

From `triage.ts`:

```ts
if (ambiguity !== null && ambiguity >= AMBIGUITY_THRESHOLD) {
  return `The message could fit more than one route (P(ambiguous) = ${ambiguity.toFixed(2)}).`;
}
```

The classifier returns a choice, a score and a probability. Whether 0.5 is "too ambiguous" is a policy, so it's an `if` with a test, not a sentence in a prompt. You can change the threshold without changing how the model answers.

## Not obvious from the code

**Search**

- **Why chunks are ~1,000 characters.** The embedder reads at most 512 tokens and ignores the rest. Longer chunks would be stored whole but only searchable by their beginning.
- **Why they overlap.** 150 characters repeat, so a sentence cut at a boundary is still whole in one of the two chunks.
- **Why rerank at all.** Vector search compares two summaries of meaning made separately. The reranker reads the question and the passage together, which is more accurate but too slow for the whole index. So: cheap search over everything, careful scoring of ten.
- **The chunk text is stored twice.** PgVector returns metadata, not documents, so the text is copied into the metadata.
- **A missing classification matches no role.** Old, unlabelled chunks disappear instead of leaking. Re-ingesting them brings them back.
- **Refreshing a page keeps its classification.** `classificationFor` looks up the stored one, so updating an internal page can't make it public by accident.

**Models**

- **Ask for structured output, never "reply with only a number".** Mastra's own reranker parses the reply as a number, and one friendly sentence from the model broke the whole search.
- **`drop_block` in `anthropic-options.ts`.** Claude signs its thinking against the exact conversation before it. Mastra's memory rewrites old turns, so the signature no longer matches and the API can return a 400. This setting drops the old thinking instead. See [thinking blocks and memory](../../../../../docs/thinking-blocks-and-memory.md).
- **Trimming history costs money too.** Providers cache an unchanged prompt prefix. Removing one old message invalidates everything after it, so `memory-processors.ts` tries to trim rarely, not constantly.
- **Low confidence can go unnoticed.** `reviewReasonFor` skips the route-probability check when the provider reports no probabilities, and in the flows tried so far that rule has never fired. The ambiguity question is the one doing the work.

**Structure**

- **Dependencies are parameters.** `searchDocs` takes its store, embedder and scorer. `createPublicFetch` takes its address check, so its tests can use a local server that the real check would refuse.
- **The mock model fills in the smallest valid answer.** For structured output it returns nulls, zeros and empty lists. The guards read that as "nothing found", so load tests run the full path with no provider calls.

## Try it

- `pnpm --filter @repo/mastra exec vitest run src/mastra/lib` runs this folder's tests offline.
- Change `RESULT_TOP_K` in `rag.ts` and run `pnpm eval` to see what it does to retrieval. This calls real models.

## Related

- [RAG](../../../../../docs/rag.md), [Governance](../../../../../docs/governance.md), [Load testing](../../../../../docs/load-testing.md), [Memory processors](../../../../../docs/memory-processors.md).
