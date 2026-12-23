import type { RunOutcome } from '@repo/contracts/mastra';
import type {
  Processor,
  ProcessOutputResultArgs,
} from '@mastra/core/processors';
import {
  FORGET_USER_MEMORY_TOOL_KEY,
  RECORD_CORRECTION_TOOL_KEY,
  SAVE_PREFERENCES_TOOL_KEY,
} from '../user-memory/tools';

/** Custom metric: one record (value 1) per completed run, label `outcome`. */
export const RUN_OUTCOME_METRIC = 'docs_assistant_run_outcome';

/**
 * Version of the rules below, stored as the metric's `rules` label. Raise it
 * when they change: the report then classifies older runs again from their
 * stored answer instead of trusting the old tag.
 */
export const OUTCOME_RULES = '2';

const NOT_COVERED = [
  /\b(?:docs?|documentation|pages?|passages?)\b.{0,60}\b(?:don't|do not|doesn't|does not)\s+(?:cover|mention|include|say|explain)/i,
  /\b(?:couldn't|could not|can't|cannot|didn't|did not)\s+(?:find|answer)\b/i,
];

/**
 * Whether the answer opens by saying the docs don't have it. Only the first
 * sentence counts: a full answer often adds "the docs don't mention X" about
 * a side point further down.
 */
function opensNotCovered(text: string): boolean {
  const [opening = ''] = text
    .trim()
    .replaceAll('’', "'")
    .split(/(?<=[.!?:])\s|\n/);
  return NOT_COVERED.some((pattern) => pattern.test(opening));
}

const MEMORY_TOOLS = new Set([
  SAVE_PREFERENCES_TOOL_KEY,
  RECORD_CORRECTION_TOOL_KEY,
  FORGET_USER_MEMORY_TOOL_KEY,
]);

/**
 * Whether the run did a memory request ("keep it short", "forget me") and
 * nothing else. `tools` are the keys of the tools that did their job.
 */
export function onlyUsedMemory(tools: readonly string[]): boolean {
  return tools.length > 0 && tools.every((tool) => MEMORY_TOOLS.has(tool));
}

const SOURCE_URL = /https?:\/\/\S+/;

/**
 * Outcome of a run that finished normally. A run that stopped for any other
 * reason than `stop` (step limit, length, error) failed. A memory request
 * that was carried out is resolved: there is no source to cite. Otherwise an
 * answer that opens by saying the docs don't cover the question, or cites no
 * source, needs a person.
 */
export function classifyCompletedRun(result: {
  text: string;
  finishReason?: string;
  /** Keys of the tools that did their job in the run. */
  tools?: readonly string[];
}): RunOutcome {
  if (result.finishReason !== 'stop' || result.text.trim() === '') {
    return 'failed';
  }
  if (onlyUsedMemory(result.tools ?? [])) {
    return 'resolved';
  }
  if (opensNotCovered(result.text)) {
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
 * Keys of the tools that did their job. A memory tool that reports
 * `saved: false` or a failed call is listed as `<key>:failed`, so such a run
 * doesn't count as a carried-out memory request.
 */
function toolsUsed(steps: ProcessOutputResultArgs['result']['steps']) {
  return (steps ?? []).flatMap((step) =>
    (step.toolResults ?? []).map(({ payload }) => {
      const saved = (payload.result as { saved?: unknown } | null)?.saved;
      return payload.isError || saved === false
        ? `${payload.toolName}:failed`
        : payload.toolName;
    }),
  );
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
      outcome: classifyCompletedRun({
        text: result.text,
        finishReason: result.finishReason,
        tools: toolsUsed(result.steps),
      }),
      rules: OUTCOME_RULES,
    });
    return messages;
  }
}
