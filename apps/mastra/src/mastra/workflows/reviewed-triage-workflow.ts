import { createStep, createWorkflow } from '@mastra/core/workflows';
import {
  TRIAGE_REVIEW_STEP_ID,
  type TriageInput,
  TriageInputSchema,
  TriageResultSchema,
  TriageReviewDecisionSchema,
  TriageReviewRequestSchema,
} from '@repo/contracts/mastra';
import {
  ClassifiedRequestSchema,
  ClassifierOutputSchema,
  classifyForReview,
  RoutedRequestSchema,
} from '../lib/triage';
import { loadPage } from './page-summary-workflow';
import {
  answerFromDocs,
  answerGeneral,
  pickBranchResult,
  routeIs,
  summarizeLinkWorkflow,
  triageClassifier,
} from './triage-branches';

/** Applies the review policy: is the classifier's pick clear enough? */
export const classifyForReviewStep = createStep({
  id: 'check-confidence',
  description: 'Decides whether a person should confirm the route.',
  inputSchema: ClassifierOutputSchema,
  outputSchema: ClassifiedRequestSchema,
  // Called as a method on the context, not destructured, so `this` stays bound.
  execute: async (context) => {
    const { message } = context.getInitData<TriageInput>();
    return classifyForReview(message, context.inputData);
  },
});

/**
 * Human in the loop. When the route is uncertain, the run suspends here and
 * is saved to storage until a person picks the route (and a URL, for a page
 * summary). Clear cases pass straight through without stopping.
 */
export const confirmRoute = createStep({
  id: TRIAGE_REVIEW_STEP_ID,
  description: 'Waits for a person to choose the route when it is uncertain.',
  inputSchema: ClassifiedRequestSchema,
  outputSchema: RoutedRequestSchema,
  // What the reviewer sees while the run is paused.
  suspendSchema: TriageReviewRequestSchema,
  // What the reviewer sends back to resume the run.
  resumeSchema: TriageReviewDecisionSchema,
  execute: async ({ inputData, resumeData, suspend }) => {
    const { message, classification, url, reviewReason } = inputData;

    if (reviewReason === null) {
      // A clear case: no person needed.
      return {
        message,
        route: classification.route ?? 'general',
        decidedBy: 'classifier' as const,
        note: null,
        classification,
        url,
      };
    }

    const request = {
      message,
      suggestedRoute: classification.route,
      reason: reviewReason,
      classification,
      url,
      urlError: null,
    };
    if (!resumeData) {
      return await suspend(request);
    }

    const chosenUrl = resumeData.url ?? url;
    if (resumeData.route === 'summarize-page') {
      // A failed run can't be resumed, so a URL that can't be read has to be
      // caught while the run can still pause and ask again.
      if (!chosenUrl) {
        return await suspend({
          ...request,
          urlError: 'Add the URL of the page to summarize.',
        });
      }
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
    }
    return {
      message,
      route: resumeData.route,
      decidedBy: 'human' as const,
      note: reviewReason,
      classification,
      url: chosenUrl,
    };
  },
});

/**
 * triage-request with a person in the loop: the same classifier and
 * branches, but an uncertain route suspends the run until someone confirms
 * it. Resume from the web app, Studio or the API.
 */
export const reviewedTriageWorkflow = createWorkflow({
  id: 'reviewed-triage',
  description:
    'Classifies a message and routes it like triage-request, but asks a person to confirm uncertain routes.',
  inputSchema: TriageInputSchema,
  outputSchema: TriageResultSchema,
})
  .classifier(triageClassifier)
  .then(classifyForReviewStep)
  .then(confirmRoute)
  .branch([
    [routeIs('docs-question'), answerFromDocs],
    [routeIs('summarize-page'), summarizeLinkWorkflow],
    [routeIs('general'), answerGeneral],
  ])
  .then(pickBranchResult)
  .commit();
