import type { RunOutcome } from '@repo/contracts/mastra';
import type {
  Processor,
  ProcessOutputResultArgs,
} from '@mastra/core/processors';

/** Custom metric: one record (value 1) per completed run, label `outcome`. */
export const RUN_OUTCOME_METRIC = 'docs_assistant_run_outcome';

const NOT_COVERED =
  /\b(?:docs?|documentation|pages?|passages?)\b[^.]{0,60}\b(?:don't|do not|doesn't|does not)\s+(?:cover|mention|include|say)/i;
const SOURCE_URL = /https?:\/\/\S+/;

/**
 * Outcome of a run that finished normally. A run that stopped for any other
 * reason than `stop` (step limit, length, error) failed; an answer that says
 * the docs don't cover the question, or cites no source, needs a person.
 */
export function classifyCompletedRun(result: {
  text: string;
  finishReason?: string;
}): RunOutcome {
  if (result.finishReason !== 'stop' || result.text.trim() === '') {
    return 'failed';
  }
  if (NOT_COVERED.test(result.text)) {
    return 'escalated';
  }
  return SOURCE_URL.test(result.text) ? 'resolved' : 'escalated';
}

/** Guards that stop a run for safety reasons: a person should look. */
const SAFETY_GUARDS = new Set([
  'prompt-injection-detector',
  'block-injected-passages',
  'pii-detector',
]);

/**
 * How Mastra's model-backed guards word the tripwire when they fail closed
 * because their own model call failed ("PII detection failed because the
 * internal model call failed").
 */
const GUARD_MODEL_FAILED = /failed because the internal model call failed/;

/**
 * Outcome of a run a guard stopped (its tripwire `processorId` and reason).
 * Safety blocks escalate; limits (spend, repeated tool failure), unknown
 * guards, and guards whose own model call failed count as failures. The
 * last are outages, not something a person should review.
 */
export function outcomeForTripwire(
  processorId: string | undefined,
  reason?: string,
): RunOutcome {
  if (reason && GUARD_MODEL_FAILED.test(reason)) {
    return 'failed';
  }
  return processorId && SAFETY_GUARDS.has(processorId) ? 'escalated' : 'failed';
}

/**
 * Tags each completed docs-assistant run with its outcome, as a metric on the
 * run's trace, so cost per resolved task can be computed. Runs a guard stops
 * never reach this hook; the report reads their tripwire from the run span.
 */
export class TagRunOutcome implements Processor<'tag-run-outcome'> {
  readonly id = 'tag-run-outcome';
  readonly name = 'Tag run outcome';

  processOutputResult({ result, messages, metrics }: ProcessOutputResultArgs) {
    metrics?.emit(RUN_OUTCOME_METRIC, 1, {
      outcome: classifyCompletedRun(result),
    });
    return messages;
  }
}
