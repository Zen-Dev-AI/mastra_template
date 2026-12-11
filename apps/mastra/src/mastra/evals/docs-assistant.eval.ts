import { mkdirSync, writeFileSync } from 'node:fs';
import { runEvals } from '@mastra/core/evals';
import { getAssistantMessageFromRunOutput } from '@mastra/evals/scorers/utils';
import { IngestPagesResultSchema } from '@repo/contracts/mastra';
import { describe, expect, it } from 'vitest';
import { mastra } from '../index';
import { DOCS_EVAL_THRESHOLDS } from './docs-assistant-scorers';
import {
  DOCS_ASSISTANT_GOLDEN_V1,
  loadGoldenDataset,
  toGroundTruth,
} from './golden-dataset';
import {
  citesExpectedSourceGate,
  docsAnswerGrounding,
  docsAnswerRelevancy,
  docsCoverageHandling,
  searchedDocsGate,
} from './index';
import { type EvalItemResult, formatEvalReport } from './report';

// The CI gate for the docs assistant (`pnpm eval`). Calls real models and
// needs Postgres with pgvector, ANTHROPIC_API_KEY and network access. Not
// part of `pnpm test`, which stays offline.

const REPORT_DIR = new URL('../../../eval-reports/', import.meta.url);

describe('docs-assistant golden set', () => {
  const dataset = loadGoldenDataset(DOCS_ASSISTANT_GOLDEN_V1);

  it('meets every gate and threshold', async () => {
    // Ingest the corpus first, so the run doesn't depend on what happens to
    // be in the local index. Re-ingesting replaces a page's old chunks.
    const ingest = await mastra.getWorkflow('ingestPagesWorkflow').createRun();
    const ingested = await ingest.start({
      inputData: { urls: dataset.corpus },
    });
    if (ingested.status !== 'success') {
      throw new Error(`Ingesting the corpus failed: ${ingested.status}`);
    }
    IngestPagesResultSchema.parse(ingested.result);

    const items: EvalItemResult[] = [];
    const result = await runEvals({
      // From the Mastra instance, so tools and scores are wired up.
      target: mastra.getAgent('docsAssistant'),
      data: dataset.items.map((item) => ({
        input: item.question,
        groundTruth: toGroundTruth(item),
      })),
      gates: [searchedDocsGate, citesExpectedSourceGate],
      scorers: [
        {
          scorer: docsAnswerRelevancy,
          threshold: DOCS_EVAL_THRESHOLDS.relevancy,
        },
        {
          scorer: docsAnswerGrounding,
          threshold: DOCS_EVAL_THRESHOLDS.grounding,
        },
        {
          scorer: docsCoverageHandling,
          threshold: DOCS_EVAL_THRESHOLDS.coverage,
        },
      ],
      concurrency: 2,
      onItemComplete: ({ item, targetResult, scorerResults }) => {
        const question =
          typeof item.input === 'string'
            ? item.input
            : JSON.stringify(item.input);
        const golden = dataset.items.find((g) => g.question === question);
        items.push({
          id: golden?.id ?? question,
          question,
          answer:
            getAssistantMessageFromRunOutput(
              (targetResult as { response?: { messages?: unknown } })?.response
                ?.messages,
            ) ?? '',
          scores: Object.fromEntries(
            Object.entries(scorerResults).map(([id, scored]) => [
              id,
              typeof scored?.score === 'number' ? scored.score : null,
            ]),
          ),
        });
      },
    });

    const report = formatEvalReport(result, items);
    console.log(`\n${dataset.name} v${dataset.version}\n${report}\n`);
    mkdirSync(REPORT_DIR, { recursive: true });
    writeFileSync(
      new URL(`${dataset.name}.v${dataset.version}.json`, REPORT_DIR),
      `${JSON.stringify(
        { dataset: dataset.name, version: dataset.version, result, items },
        null,
        2,
      )}\n`,
    );

    // `scored` (a judge below its threshold) fails the gate too. The report
    // above says which gate or judge missed.
    expect(result.verdict).toBe('passed');
  });
});
