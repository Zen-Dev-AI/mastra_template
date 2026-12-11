# RAG: the docs assistant's search

The docs assistant answers from pages stored by the `ingest-pages` workflow. Every RAG setting (chunk size, embedder, `topK`, similarity floor, reranker, filterable fields) lives in `apps/mastra/src/mastra/lib/rag.ts`. Change them there, not in the tool or the agent.

## Pipeline

1. **Ingest** (`workflows/ingest-pages-workflow.ts`): fetch each page and chunk it (recursive, 1,000 characters, 150 overlap). Each chunk is embedded locally with `fastembed` (bge-small, 384 dimensions) and stored in pgvector (`mastra` schema, HNSW index). Re-ingesting a URL replaces its chunks.
2. **Metadata**: each chunk stores `text`, `url`, `title`, `chunkIndex`, its `classification` (see [Governance](./governance.md)), plus `section` and `topic` taken from the URL path (`pageFacets`). For example, `https://mastra.ai/docs/workflows/overview` gets `section: "docs"` and `topic: "workflows"`. Btree indexes cover `url`, `topic`, `section` and `classification`.
3. **Hybrid search** (`lib/docs-search.ts`, tool `search-docs`): the model sends `queryText` and, when it can tell, a `topic` and/or `section`. The vector query runs inside that metadata filter and drops matches below `MIN_SIMILARITY` (0.5).
4. **Rerank**: the reranker re-scores only the `CANDIDATE_TOP_K` (10) chunks the vector query returned; it never searches. Each candidate gets one small-model relevance call, run in parallel. Mastra's `rerankWithScorer` blends that score with the vector score and the original rank (weights 0.5 / 0.3 / 0.2). The top `RESULT_TOP_K` (5) go to the model.

## Design notes

- **Custom tool instead of `createVectorQueryTool`.** Mastra's tool also supports filters (`enableFilter`) and a `reranker`. With `enableFilter`, though, the model writes the whole filter, so it could drop a filter the server must keep. The role filter ([Governance](./governance.md)) is one the model must not be able to remove. `buildDocsFilter` ANDs the model's optional `topic`/`section` with that server-side filter. The tool also returns compact passages (`text`, `url`, `title`, `topic`, `section`, `score`) instead of the full metadata.
- **Relevance scorer.** `@mastra/rag`'s `MastraAgentRelevanceScorer` parses the model's reply as a bare number. When Haiku added a sentence of explanation, it threw and the whole search failed. `StructuredRelevanceScorer` (`lib/relevance-scorer.ts`) reads the score from structured output instead. The passage is fenced as untrusted data.
- **Cost.** A search with reranking makes about 10 Haiku calls. They show up in the run's trace and in `GET /metrics/docs-assistant`. The per-run spend cap (`DOCS_ASSISTANT_MAX_RUN_COST_USD`) counts only the agent's own model steps, not these calls.
- **Existing chunks.** Chunks ingested before `topic`/`section` existed don't match a topic filter. The agent's instructions tell it to retry without one, and re-ingesting the page fixes it.

## Measuring it

`pnpm eval` includes a retrieval eval (hit rate and MRR at 5 on the golden set, vector-only vs reranked) and a no-RAG baseline. See [Testing → Evals](./testing.md#evals-appsmastra). On the current corpus, both searches hit 8/8; reranking raises MRR from 0.92 to 1.0.
