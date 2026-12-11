import { anthropic } from '@ai-sdk/anthropic';
import { Classifier } from '@mastra/core/classifier';
import {
  type TriageClassification,
  TriageClassificationSchema,
  type TriageLevel,
  TriageLevelSchema,
  type TriageRoute,
  TriageRouteSchema,
} from '@repo/contracts/mastra';
import { z } from 'zod';
import { chooseDecisionModel } from './load-test-model';

type DecisionModel = ConstructorParameters<typeof Classifier>[0]['model'];

/**
 * The questions the router asks, one per judgment. All of them go to the
 * decision model in one request, and each comes back as a typed answer
 * instead of prose: a choice, a score and a probability.
 */
export const triageQuestions = {
  route: {
    type: 'choice',
    instructions:
      'Which handler should answer this message? Pick the most specific one that fits.',
    criteria: {
      'docs-question':
        'A question about how to use Mastra or another library or framework: its APIs, concepts, configuration or examples.',
      'summarize-page':
        'The user asks for a summary, overview or key points of a specific web page and includes its URL.',
      general:
        'Anything else: general programming or career questions, explanations of broad concepts, or small talk.',
    },
  },
  level: {
    type: 'score',
    instructions:
      'Judging only from the wording, how experienced is the person asking?',
    criteria: [
      'Beginner: new to programming or to the topic.',
      'Intermediate: comfortable with the basics.',
      'Advanced: uses precise terminology and asks about edge cases or internals.',
    ],
  },
  ambiguous: {
    type: 'boolean',
    instructions:
      'Could this message reasonably be handled by more than one of these: answering from library docs, summarizing a linked web page, or a general answer?',
  },
} as const;

/**
 * Builds the router. The decision model is a parameter so tests can pass a
 * fake one; the app uses Haiku through the AI SDK Anthropic provider, which
 * reads ANTHROPIC_API_KEY.
 */
export function createTriageClassifier(
  model: DecisionModel = chooseDecisionModel('claude-haiku-5-5', () =>
    anthropic.decisionModel('claude-haiku-5-5'),
  ),
) {
  return new Classifier({ id: 'triage', model, questions: triageQuestions });
}

const RefusalSchema = z.object({ type: z.literal('refusal') });

/** The `.classifier()` step's output, as far as routing needs it. */
export const ClassifierOutputSchema = z.object({
  answers: z.object({
    route: z.union([
      z.object({
        type: z.literal('choice'),
        choice: z.string(),
        probabilities: z.record(z.string(), z.number()).optional(),
      }),
      RefusalSchema,
    ]),
    level: z.union([
      z.object({ type: z.literal('score'), score: z.number() }),
      RefusalSchema,
    ]),
    ambiguous: z.union([
      z.object({ type: z.literal('boolean'), probability: z.number() }),
      RefusalSchema,
    ]),
  }),
});
export type ClassifierOutput = z.infer<typeof ClassifierOutputSchema>;

/** Input shared by every branch, so `.branch()` sees one schema. */
export const RoutedRequestSchema = z.object({
  message: z.string(),
  route: TriageRouteSchema,
  decidedBy: z.enum(['classifier', 'human']),
  note: z.string().nullable(),
  classification: TriageClassificationSchema,
  url: z.string().nullable(),
});
export type RoutedRequest = z.infer<typeof RoutedRequestSchema>;

/** reviewed-triage's state before the review step. */
export const ClassifiedRequestSchema = z.object({
  message: z.string(),
  classification: TriageClassificationSchema,
  url: z.string().nullable(),
  /** Why a person should confirm the route, or null if it is clear. */
  reviewReason: z.string().nullable(),
});
export type ClassifiedRequest = z.infer<typeof ClassifiedRequestSchema>;

const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]]+/i;

/** The first http(s) URL in the text, without trailing punctuation. */
export function findFirstUrl(text: string): string | null {
  const match = URL_PATTERN.exec(text);
  return match ? match[0].replace(/[.,;:!?]+$/, '') : null;
}

const LEVELS = TriageLevelSchema.options;

/** Maps a fractional score (0..2) to the nearest level. */
export function scoreToLevel(score: number): TriageLevel {
  const index = Math.min(LEVELS.length - 1, Math.max(0, Math.round(score)));
  return LEVELS[index] ?? 'intermediate';
}

/** Normalizes the raw answers into the contract shape. */
export function toClassification(
  output: ClassifierOutput,
): TriageClassification {
  const { route, level, ambiguous } = output.answers;
  const parsedRoute =
    route.type === 'choice' ? TriageRouteSchema.safeParse(route.choice) : null;
  return {
    route: parsedRoute?.success ? parsedRoute.data : null,
    routeProbabilities:
      route.type === 'choice' ? (route.probabilities ?? null) : null,
    level: level.type === 'score' ? scoreToLevel(level.score) : null,
    ambiguity: ambiguous.type === 'boolean' ? ambiguous.probability : null,
  };
}

// The model supplies the judgment; the functions below are the policy. It
// lives in code, where thresholds are easy to test and change.

/**
 * triage-request's policy: always pick a route without asking anyone,
 * falling back to a general answer when the classifier's pick can't run.
 */
export function routeRequest(
  message: string,
  output: ClassifierOutput,
): RoutedRequest {
  const classification = toClassification(output);
  const url = findFirstUrl(message);
  let route: TriageRoute = classification.route ?? 'general';
  let note: string | null = null;

  if (classification.route === null) {
    note =
      output.answers.route.type === 'refusal'
        ? 'The classifier declined to pick a route, so a general answer was used.'
        : 'The classifier returned an unknown route, so a general answer was used.';
  } else if (route === 'summarize-page' && !url) {
    route = 'general';
    note = 'Asked for a page summary, but the message has no URL.';
  }

  return { message, route, decidedBy: 'classifier', note, classification, url };
}

/** At or above this P(ambiguous), reviewed-triage asks a person. */
export const AMBIGUITY_THRESHOLD = 0.5;
/** Below this probability for the chosen route, reviewed-triage asks a person. */
export const MIN_ROUTE_PROBABILITY = 0.6;

/**
 * reviewed-triage's policy: why a person should confirm the route, or null
 * when the classifier's pick is clear enough to run on its own.
 */
export function reviewReasonFor(
  classification: TriageClassification,
  url: string | null,
): string | null {
  const { route, routeProbabilities, ambiguity } = classification;
  if (route === null) {
    return 'The classifier could not pick a route.';
  }
  if (route === 'summarize-page' && !url) {
    return 'Asked for a page summary, but the message has no URL.';
  }
  if (ambiguity !== null && ambiguity >= AMBIGUITY_THRESHOLD) {
    return `The message could fit more than one route (P(ambiguous) = ${ambiguity.toFixed(2)}).`;
  }
  const chosen = routeProbabilities?.[route];
  if (chosen !== undefined && chosen < MIN_ROUTE_PROBABILITY) {
    return `Low confidence in "${route}" (${chosen.toFixed(2)}).`;
  }
  return null;
}

export function classifyForReview(
  message: string,
  output: ClassifierOutput,
): ClassifiedRequest {
  const classification = toClassification(output);
  const url = findFirstUrl(message);
  return {
    message,
    classification,
    url,
    reviewReason: reviewReasonFor(classification, url),
  };
}
