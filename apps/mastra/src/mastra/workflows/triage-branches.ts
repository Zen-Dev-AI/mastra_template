import { createStep, createWorkflow } from '@mastra/core/workflows';
import {
  type PageSummary,
  type TriageResult,
  TriageResultSchema,
} from '@repo/contracts/mastra';
import { z } from 'zod';
import {
  createTriageClassifier,
  type RoutedRequest,
  RoutedRequestSchema,
} from '../lib/triage';
import { fetchPage, summarize } from './page-summary-workflow';

// The pieces triage-request and reviewed-triage share: the classifier, the
// three branches and their condition. Each workflow lists them in its own
// `.branch()` call, with mutually exclusive conditions so exactly one runs. The workflows differ only in how they pick the route.

// Registered on the Mastra instance too (index.ts), so Studio lists it.
export const triageClassifier = createTriageClassifier();

function toResult(routed: RoutedRequest, answer: string): TriageResult {
  return {
    route: routed.route,
    decidedBy: routed.decidedBy,
    note: routed.note,
    classification: routed.classification,
    answer,
  };
}

// Branch 1: RAG over the ingested docs.
export const answerFromDocs = createStep({
  id: 'answer-from-docs',
  description: 'Answers from the ingested docs with the docs assistant.',
  inputSchema: RoutedRequestSchema,
  outputSchema: TriageResultSchema,
  execute: async ({ inputData, mastra }) => {
    const response = await mastra
      .getAgent('docsAssistant')
      .generate(inputData.message);
    return toResult(inputData, response.text);
  },
});

function summaryToMarkdown(summary: PageSummary): string {
  return [
    `**${summary.title ?? summary.url}** (${summary.url})`,
    '',
    summary.summary,
    '',
    ...summary.keyPoints.map((point) => `- ${point}`),
  ].join('\n');
}

// Branch 2: a nested workflow that reuses page-summary's steps. A workflow
// is itself a step, so it can sit in a branch like any other.
export const summarizeLinkWorkflow = createWorkflow({
  id: 'summarize-link',
  description: 'Summarizes the page linked in the message.',
  inputSchema: RoutedRequestSchema,
  outputSchema: TriageResultSchema,
})
  .map(async ({ inputData }) => {
    if (!inputData.url) {
      // Both routing policies only pick this branch when there is a URL.
      throw new Error('No URL to summarize.');
    }
    return { url: inputData.url };
  })
  .then(fetchPage)
  .then(summarize)
  // Called as a method on the context, not destructured, so `this` stays bound.
  .map(async (context) =>
    toResult(
      context.getInitData<RoutedRequest>(),
      summaryToMarkdown(context.inputData),
    ),
  )
  .commit();

// Branch 3: a general answer pitched at the asker's level.
export const answerGeneral = createStep({
  id: 'answer-general',
  description: "Answers with the learning coach, at the asker's level.",
  inputSchema: RoutedRequestSchema,
  outputSchema: TriageResultSchema,
  execute: async ({ inputData, mastra }) => {
    const level = inputData.classification.level ?? 'intermediate';
    // No memory options are passed, so this one-off answer neither reads
    // nor updates any learner's profile.
    const response = await mastra
      .getAgent('learningCoach')
      .generate(
        [
          `Answer for a ${level} developer, in at most two short paragraphs.`,
          'This is a one-off answer with no learner profile: do not say you noted or remembered anything.',
          '',
          inputData.message,
        ].join('\n'),
      );
    return toResult(inputData, response.text);
  },
});

/** Branch condition: the routed request is for this route. */
export const routeIs =
  (route: RoutedRequest['route']) =>
  async ({ inputData }: { inputData: RoutedRequest }) =>
    inputData.route === route;

/** `.branch()` outputs an object keyed by the id of each step that ran. */
export const pickBranchResult = createStep({
  id: 'pick-branch-result',
  description: 'Unwraps the output of the branch that ran.',
  inputSchema: z.object({
    [answerFromDocs.id]: TriageResultSchema.optional(),
    [summarizeLinkWorkflow.id]: TriageResultSchema.optional(),
    [answerGeneral.id]: TriageResultSchema.optional(),
  }),
  outputSchema: TriageResultSchema,
  execute: async ({ inputData }) => {
    const results = Object.values(inputData).filter(
      (value): value is TriageResult => value !== undefined,
    );
    const [result] = results;
    if (results.length !== 1 || !result) {
      throw new Error(`Expected one branch to run, got ${results.length}.`);
    }
    return result;
  },
});
