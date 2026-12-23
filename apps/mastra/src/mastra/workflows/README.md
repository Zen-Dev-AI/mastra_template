# `workflows/`

Processes whose steps are known in advance. Each step has a Zod input and output schema, and the code decides what runs next. A model may do the work inside a step, but it never picks the next one.

## Files

| File                                | Workflow                | What it shows                                          |
| ----------------------------------- | ----------------------- | ------------------------------------------------------ |
| `page-summary-workflow.ts`          | `page-summary`          | Two steps, with retries                                |
| `reviewed-page-summary-workflow.ts` | `reviewed-page-summary` | Pausing for a person, ending early                     |
| `ingest-pages-workflow.ts`          | `ingest-pages`          | Looping over a list in parallel; the write half of RAG |
| `triage-request-workflow.ts`        | `triage-request`        | A classifier, then branches                            |
| `reviewed-triage-workflow.ts`       | `reviewed-triage`       | The same, but it asks a person when unsure             |
| `triage-branches.ts`                | (shared parts)          | The classifier and branches both triage workflows use  |
| `migrate-user-memory-workflow.ts`   | `migrate-user-memory`   | An admin job you can run from Studio, with a dry run   |

The input and output schemas are in `@repo/contracts/mastra`, so the web app checks results against the same definitions.

## Data flow

```text
page-summary           { url } → fetch-page → summarize → { url, title, summary, keyPoints }

reviewed-page-summary  fetch-page → summarize → review-summary ─┬─ approve → format-note → note
                                                   ⏸ waits      └─ reject  → bail (ends here)

ingest-pages           { urls } → map → foreach fetch-page (3 at once) → index-pages → pgvector

triage                 { message } → classifier → pick a route ─┬─ docs-question  → docs assistant
                                        │                       ├─ summarize-page → nested workflow
                              reviewed: ⏸ if unsure             └─ general        → learning coach
                                                                        ↓
                                                               pick-branch-result
```

## Key code

### Pausing for a person

From `reviewed-page-summary-workflow.ts`:

```ts
if (!resumeData) {
  return await suspend({
    message: `Review the summary of ${inputData.url}. Approve it (optionally with an edited summary) or reject it.`,
    summary: inputData.summary,
    keyPoints: inputData.keyPoints,
  });
}
```

`suspend()` doesn't hold a promise open while someone thinks. It saves the run to Postgres and the function returns. When the decision arrives, minutes or days later, Mastra **calls the same `execute` again from the top**, this time with `resumeData` set.

So everything above the `if` runs twice. Keep that part free of side effects: an email sent there would go out twice.

### Catching errors while the run can still pause

From `reviewed-triage-workflow.ts`:

```ts
try {
  await loadPage(chosenUrl);
} catch (error) {
  const reason = error instanceof Error ? error.message : 'Unknown error';
  return await suspend({
    ...request,
    url: chosenUrl,
    urlError: `Couldn't read that page. ${reason}`,
  });
}
```

A **failed** run can't be resumed, only a suspended one. If a mistyped URL failed the run, the reviewer would have to start again. So the step tries the page first and, if that fails, suspends a second time with the error. The page is then downloaded again in the branch, which is the price of letting people fix a typo.

### Branches

```ts
  .branch([
    [routeIs('docs-question'), answerFromDocs],
    [routeIs('summarize-page'), summarizeLinkWorkflow],
    [routeIs('general'), answerGeneral],
  ])
  .then(pickBranchResult)
```

`.branch()` is not a `switch`. Every condition is checked, and **every** one that's true runs. Exactly one runs here only because the conditions exclude each other. The output is an object keyed by step id, so `pickBranchResult` unwraps it, and throws if the count isn't one.

## Not obvious from the code

- **Why at most one model call per step.** Retries work on whole steps. If one step fetched a page and then summarized it, a model error would download the page again. The step is the unit of retry, of tracing, and of what is saved.
- **An agent call can still be many model calls.** `answerFromDocs` makes one `generate()` call, but the docs assistant loops and searches inside it. The rule limits what your step does, not what the agent does.
- **`bail()` is success.** It ends the run early with a normal result. Rejecting a summary is a valid outcome, so it shouldn't look like a failure in the run list.
- **A nested workflow is a step.** `summarizeLinkWorkflow` sits in a branch like any other step and reuses `fetchPage` and `summarize` unchanged.
- **`getInitData()` skips the chain.** A step normally sees only the previous step's output. `index-pages` needs `classification`, which the list of fetched pages doesn't carry, so it reads the workflow's original input.
- **Nothing is indexed until every page is fetched.** The step after `.foreach()` receives the complete list, so `index-pages` can't start on the first page early.
- **A page is stored under the URL it ended at.** `loadPage` returns `response.url`, after redirects. The search results then cite the real address, but it may differ from the one you typed.
- **Re-ingesting replaces.** The `deleteFilter` in the `upsert` removes the page's old chunks in the same operation as adding the new ones. A shorter new version leaves no leftovers behind.
- **"Not answered" and "rejected" are different.** Test for no answer with `!resumeData` (or `approved === undefined`), never with `!approved`. That is also true for a rejection, so rejecting would only suspend the run again.
- **`context.getInitData()` is called on `context` on purpose.** Destructuring a method detaches it from its object, which the linter flags.

## Try it

Start the dev server and open Studio at http://localhost:4111. Run `reviewed-page-summary` with any public URL. While it waits, restart the server: the run is still there and can be resumed. That's the point of a stored snapshot.

Tests: the `*.spec.ts` files here run the real workflows with a mocked page load and fake agents.

## Related

- [`lib/`](../lib/README.md): the triage policy, page fetching and chunking these steps call.
- [Technical overview, section 12](../../../../../docs/technical-overview.md#12-workflows).
