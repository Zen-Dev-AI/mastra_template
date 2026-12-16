import { mkdirSync, writeFileSync } from 'node:fs';
import { PgVector } from '@mastra/pg';
import { describe, expect, it } from 'vitest';
import { mastra } from '../index';
import { createReranker, embedQuery, searchDocs } from '../lib/docs-search';
import { RESULT_TOP_K, VECTOR_STORE_NAME } from '../lib/rag';
import { DOCS_ASSISTANT_GOLDEN_V1, loadGoldenDataset } from './golden-dataset';
import { ingestCorpus } from './ingest-corpus';
import {
  RETRIEVAL_HIT_RATE_THRESHOLD,
  type RetrievalCase,
  scoreRetrieval,
} from './retrieval';

// Retrieval quality on the golden set, without the agent: does the search
// put each covered question's expected page in the top RESULT_TOP_K? Runs
// vector-only and reranked side by side; the reranked search is the gate.

const REPORT_DIR = new URL('../../../eval-reports/', import.meta.url);

describe('docs retrieval on the golden set', () => {
  const dataset = loadGoldenDataset(DOCS_ASSISTANT_GOLDEN_V1);
  const covered = dataset.items.filter((item) => item.covered);

  it(`finds the expected page in the top ${RESULT_TOP_K}`, async () => {
    await ingestCorpus(mastra, dataset.corpus);
    const vectorStore = mastra.getVector(VECTOR_STORE_NAME);
    if (!(vectorStore instanceof PgVector)) {
      throw new Error(
        `Vector store "${VECTOR_STORE_NAME}" must be a PgVector.`,
      );
    }

    const runSearch = async (
      scorer: ReturnType<typeof createReranker> | null,
    ) => {
      const cases: RetrievalCase[] = [];
      for (const item of covered) {
        const { relevantContext } = await searchDocs(
          { queryText: item.question },
          { vectorStore, embed: embedQuery, scorer },
        );
        cases.push({
          id: item.id,
          expectedUrl: item.expectedSourceUrl,
          retrievedUrls: relevantContext.map((passage) => passage.url),
        });
      }
      return cases;
    };

    const vectorCases = await runSearch(null);
    const rerankedCases = await runSearch(createReranker());
    const vectorOnly = scoreRetrieval(vectorCases, RESULT_TOP_K);
    const reranked = scoreRetrieval(rerankedCases, RESULT_TOP_K);

    const line = (name: string, s: typeof reranked) =>
      `  ${name.padEnd(12)} hit@${RESULT_TOP_K} ${s.hitRate.toFixed(2)}  MRR ${s.mrr.toFixed(2)}  misses: ${s.misses.join(', ') || 'none'}`;
    console.log(
      `\nretrieval (${reranked.cases} covered questions)\n${line('vector-only', vectorOnly)}\n${line('reranked', reranked)}\n  gate: reranked hit@${RESULT_TOP_K} >= ${RETRIEVAL_HIT_RATE_THRESHOLD}\n`,
    );
    mkdirSync(REPORT_DIR, { recursive: true });
    writeFileSync(
      new URL(`retrieval.v${dataset.version}.json`, REPORT_DIR),
      `${JSON.stringify(
        { k: RESULT_TOP_K, vectorOnly, reranked, vectorCases, rerankedCases },
        null,
        2,
      )}\n`,
    );

    expect(reranked.hitRate).toBeGreaterThanOrEqual(
      RETRIEVAL_HIT_RATE_THRESHOLD,
    );
  });
});
