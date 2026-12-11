import { Agent } from '@mastra/core/agent';
import { memorySafeAnthropicOptions } from '../lib/anthropic-options';
import { chooseModel } from '../lib/load-test-model';

/**
 * The no-RAG baseline: the docs assistant's model with no search tool. The
 * eval runs the golden set against both, to show what retrieval adds (and
 * where the model already knows the answer, or makes one up).
 */
export const docsBaselineAgent = new Agent({
  id: 'docs-baseline',
  name: 'Docs Baseline (no RAG)',
  description:
    'Answers Mastra questions from the model alone, without searching the docs. A baseline for the docs assistant.',
  instructions: `You answer questions about the Mastra TypeScript framework from your own knowledge. You have no documentation to search.

Answer briefly. If you don't know or aren't sure, say so instead of guessing.`,
  model: chooseModel('anthropic/claude-haiku-5-5'),
  defaultOptions: { providerOptions: memorySafeAnthropicOptions, maxSteps: 1 },
});
