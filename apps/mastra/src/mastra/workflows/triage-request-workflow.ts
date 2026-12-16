import { createStep, createWorkflow } from '@mastra/core/workflows';
import {
  type TriageInput,
  TriageInputSchema,
  TriageResultSchema,
} from '@repo/contracts/mastra';
import {
  ClassifierOutputSchema,
  RoutedRequestSchema,
  routeRequest,
} from '../lib/triage';
import {
  answerFromDocs,
  answerGeneral,
  pickBranchResult,
  routeIs,
  summarizeLinkWorkflow,
  triageClassifier,
} from './triage-branches';

/** Applies the automatic routing policy to the classifier's answers. */
export const routeRequestStep = createStep({
  id: 'route-request',
  description: 'Turns the classifier answers into the branch to run.',
  inputSchema: ClassifierOutputSchema,
  outputSchema: RoutedRequestSchema,
  // Called as a method on the context, not destructured, so `this` stays bound.
  execute: async (context) => {
    const { message } = context.getInitData<TriageInput>();
    return routeRequest(message, context.inputData);
  },
});

/**
 * Classifies a message, then branches to the handler that fits it: the docs
 * assistant, a page summary, or a general answer. Fully automatic; see
 * reviewed-triage for the version that asks a person when unsure.
 */
export const triageRequestWorkflow = createWorkflow({
  id: 'triage-request',
  description:
    'Classifies a message with a decision model and routes it to the docs assistant, a page summary or a general answer.',
  inputSchema: TriageInputSchema,
  outputSchema: TriageResultSchema,
})
  // Classifies the workflow input ({ message }) in one model call.
  .classifier(triageClassifier)
  .then(routeRequestStep)
  .branch([
    [routeIs('docs-question'), answerFromDocs],
    [routeIs('summarize-page'), summarizeLinkWorkflow],
    [routeIs('general'), answerGeneral],
  ])
  .then(pickBranchResult)
  .commit();
