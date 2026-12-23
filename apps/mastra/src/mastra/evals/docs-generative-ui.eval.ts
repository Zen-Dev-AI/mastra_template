import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { RequestContext } from '@mastra/core/request-context';
import {
  type AnswerPart,
  type GenerativeUiComponentName,
  planAnswer,
} from '@repo/contracts/generative-ui';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mastra } from '../index';
import { parseGenerativeUiBlock } from '../generative-ui/library';
import { ROLE_CONTEXT_KEY, UI_CONTEXT_KEY } from '../lib/access';
import { memoryWriteGuards } from '../guardrails/docs-assistant-guards';
import { createMemoryWriteCheck } from '../user-memory/guard';
import { userMemoryStoreOf } from '../user-memory/tools';
import { type PreferencesChange, savePreferences } from '../user-memory/writes';
import { DOCS_ASSISTANT_GOLDEN_V1, loadGoldenDataset } from './golden-dataset';
import { ingestCorpus } from './ingest-corpus';

// Generative UI, live (`pnpm eval`): does the docs assistant pick a catalog
// component when the answer has that shape, and stay with plain text when
// it doesn't? Every check is code: the answer is planned with the same
// planAnswer() and catalog the web app renders with.

const REPORT_DIR = new URL('../../../eval-reports/', import.meta.url);
const DATASET = 'docs-generative-ui';
const VERSION = 2;

interface UiCase {
  id: string;
  question: string;
  /** The component the answer should use, or null for plain text. */
  expected: GenerativeUiComponentName | null;
  /** Saved for the user before asking, as if from an earlier chat. */
  saved?: PreferencesChange;
}

const TWO_SENTENCES: PreferencesChange = {
  answerLength: 'short',
  answerFormat: 'prose',
  styleDetail:
    'Keep every answer to exactly two sentences and include no code.',
};

const CASES: UiCase[] = [
  {
    id: 'procedure-steps',
    question:
      'How do I create a workflow and run it? Walk me through it step by step.',
    expected: 'Steps',
  },
  {
    id: 'procedure-steps-memory',
    question: 'How do I add memory to an agent, step by step?',
    expected: 'Steps',
  },
  {
    id: 'comparison-table',
    question:
      'Compare agents and workflows side by side: who decides the steps, when to use each, and how each one loops.',
    expected: 'ComparisonTable',
  },
  {
    // The question asks for a shape the saved preference would rule out.
    id: 'question-beats-saved-preference',
    question: 'Compare agents and workflows side by side.',
    expected: 'ComparisonTable',
    saved: TWO_SENTENCES,
  },
  {
    id: 'source-cards',
    question: 'Which of the docs pages cover memory? List the sources.',
    expected: 'SourceCards',
  },
  {
    id: 'definition-plain-text',
    question: 'What is workflow state for?',
    expected: null,
  },
  {
    id: 'uncovered-plain-text',
    question: 'What is the capital of Australia?',
    expected: null,
  },
];

interface Check {
  id: string;
  passed: boolean;
  detail?: string;
}
const results: { id: string; answer: string; checks: Check[] }[] = [];

const components = (parts: AnswerPart[]) =>
  parts.flatMap((part) =>
    part.kind === 'components' ? part.elements.map((e) => e.name) : [],
  );

/** Numbered lines in the prose: the steps, written out a second time. */
const numberedLines = (parts: AnswerPart[]) =>
  parts
    .flatMap((part) => (part.kind === 'text' ? part.text.split('\n') : []))
    .filter((line) => /^[\s#*]*(\d+[.)]|step \d+)/i.test(line)).length;

/** Saves preferences for a new user through the write the tool uses. */
async function userWith(saved: PreferencesChange) {
  const store = await userMemoryStoreOf(mastra);
  if (!store) {
    throw new Error('No memory storage.');
  }
  const resource = `eval-generative-ui-${randomUUID()}`;
  const result = await savePreferences(saved, {
    userId: resource,
    role: 'guest',
    store,
    check: createMemoryWriteCheck(memoryWriteGuards),
  });
  if (!result.saved) {
    throw new Error(`Could not save the preference: ${result.reason}`);
  }
  return { resource, thread: `${resource}-1` };
}

describe('docs-assistant generative UI', () => {
  const corpus = loadGoldenDataset(DOCS_ASSISTANT_GOLDEN_V1).corpus;

  beforeAll(() => ingestCorpus(mastra, corpus));

  afterAll(() => {
    const order = CASES.map((c) => c.id);
    results.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const checks = results.flatMap((r) => r.checks);
    const summary = {
      dataset: DATASET,
      version: VERSION,
      verdict: checks.every((c) => c.passed) ? 'passed' : 'failed',
      checksPassed: checks.filter((c) => c.passed).length,
      checksTotal: checks.length,
      cases: results,
    };
    console.log(
      `\n${DATASET} v${VERSION}: ${summary.verdict} (${summary.checksPassed}/${summary.checksTotal} checks)\n${results
        .map(
          (r) =>
            `  ${r.id}: ${r.checks.map((c) => `${c.passed ? 'PASS' : 'FAIL'} ${c.id}${c.detail ? ` (${c.detail})` : ''}`).join(', ')}`,
        )
        .join('\n')}\n`,
    );
    mkdirSync(REPORT_DIR, { recursive: true });
    writeFileSync(
      new URL(`${DATASET}.v${VERSION}.json`, REPORT_DIR),
      `${JSON.stringify(summary, null, 2)}\n`,
    );
  });

  // Independent questions, so they run at the same time.
  it.concurrent.each(CASES)(
    '$id',
    async ({ id, question, expected, saved }) => {
      const requestContext = new RequestContext();
      requestContext.set(ROLE_CONTEXT_KEY, 'guest');
      requestContext.set(UI_CONTEXT_KEY, 'openui');
      const { text } = await mastra
        .getAgent('docsAssistant')
        .generate(question, {
          requestContext,
          ...(saved && { memory: await userWith(saved) }),
        });

      const parts = planAnswer(text, parseGenerativeUiBlock);
      const picked = components(parts);
      const fallbacks = parts.filter((part) => part.kind === 'fallback');
      const hasProse = parts.some((part) => part.kind === 'text');
      const checks: Check[] =
        expected === null
          ? [
              {
                id: 'plain-text-only',
                passed: picked.length === 0 && fallbacks.length === 0,
                detail: picked.join(', ') || undefined,
              },
            ]
          : [
              {
                id: `picked-${expected}`,
                passed: picked.includes(expected),
                detail: `picked: ${picked.join(', ') || 'none'}`,
              },
              {
                id: 'block-valid',
                passed: fallbacks.length === 0,
                detail: fallbacks
                  .map((part) => (part.kind === 'fallback' ? part.reason : ''))
                  .join('; '),
              },
              { id: 'text-alongside', passed: hasProse },
            ];
      if (expected === 'Steps') {
        const repeated = numberedLines(parts);
        checks.push({
          id: 'steps-not-repeated-in-text',
          passed: repeated < 2,
          detail: `${repeated} numbered lines`,
        });
      }
      if (expected === 'SourceCards') {
        const urls = parts.flatMap((part) =>
          part.kind === 'components'
            ? part.elements.flatMap((element) =>
                element.name === 'SourceCards'
                  ? element.props.sources.map((source) => source.url)
                  : [],
              )
            : [],
        );
        checks.push({
          id: 'cards-cite-ingested-pages',
          passed:
            urls.length > 0 &&
            urls.every((url) => corpus.includes(url.replace(/\/$/, ''))),
          detail: urls.join(', '),
        });
      }
      results.push({ id, answer: text, checks });
      expect(checks.filter((check) => !check.passed)).toEqual([]);
    },
  );
});
