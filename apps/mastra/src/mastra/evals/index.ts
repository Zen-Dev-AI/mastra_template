import {
  citesExpectedSourceGate,
  createAnswerRelevancyScorer,
  createCoverageHandlingScorer,
  createGroundingScorer,
  searchedDocsGate,
} from './docs-assistant-scorers';
import { parseSampleRate } from './sampling';

// One instance of each scorer, shared by the agent (live scoring), the eval
// run and the Mastra registry (which is what lets scores be stored).
export const docsAnswerRelevancy = createAnswerRelevancyScorer();
export const docsAnswerGrounding = createGroundingScorer();
export const docsCoverageHandling = createCoverageHandlingScorer();
export { citesExpectedSourceGate, searchedDocsGate };

/** Share of live docs-assistant answers scored (DOCS_ASSISTANT_SCORE_SAMPLE_RATE). */
export const docsLiveScoreSampleRate = parseSampleRate(
  process.env.DOCS_ASSISTANT_SCORE_SAMPLE_RATE,
);

/** Everything to register on the Mastra instance's `scorers`. */
export const docsAssistantScorers = {
  docsAnswerRelevancy,
  docsAnswerGrounding,
  docsCoverageHandling,
  searchedDocsGate,
  citesExpectedSourceGate,
};
