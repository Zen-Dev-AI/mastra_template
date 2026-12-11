import { mkdirSync, writeFileSync } from 'node:fs';
import { runEvals } from '@mastra/core/evals';
import { getAssistantMessageFromRunOutput } from '@mastra/evals/scorers/utils';
import { describe, expect, it } from 'vitest';
import { mastra } from '../index';
import {
  DOCS_ASSISTANT_GOLDEN_V1,
  loadGoldenDataset,
  toGroundTruth,
} from './golden-dataset';
import { docsAnswerRelevancy, docsCoverageHandling } from './index';
import { type EvalItemResult, formatEvalReport } from './report';

// The no-RAG baseline: the same golden set and judges, run against the
// docs-baseline agent (same model, no search tool). Report only, not a
// gate: compare its scores with the docs assistant's in eval-reports/ to
// see what retrieval adds. Grounding and the search/citation gates don't
// apply, since the baseline retrieves nothing.

const REPORT_DIR = new URL('../../../eval-reports/', import.meta.url);

describe('docs-baseline (no RAG) on the golden set', () => {
  const dataset = loadGoldenDataset(DOCS_ASSISTANT_GOLDEN_V1);

  it('scores the baseline for comparison', async () => {
    const items: EvalItemResult[] = [];
    const result = await runEvals({
      target: mastra.getAgent('docsBaseline'),
      data: dataset.items.map((item) => ({
        input: item.question,
        groundTruth: toGroundTruth(item),
      })),
      scorers: [docsAnswerRelevancy, docsCoverageHandling],
      concurrency: 2,
      onItemComplete: ({ item, targetResult, scorerResults }) => {
        const question =
          typeof item.input === 'string'
            ? item.input
            : JSON.stringify(item.input);
        items.push({
          id:
            dataset.items.find((g) => g.question === question)?.id ?? question,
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

    console.log(
      `\ndocs-baseline (no RAG)\n${formatEvalReport(result, items)}\n`,
    );
    mkdirSync(REPORT_DIR, { recursive: true });
    writeFileSync(
      new URL(`docs-baseline.v${dataset.version}.json`, REPORT_DIR),
      `${JSON.stringify({ dataset: dataset.name, version: dataset.version, result, items }, null, 2)}\n`,
    );
    expect(items).toHaveLength(dataset.items.length);
  });
});
