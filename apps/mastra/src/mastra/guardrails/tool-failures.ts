import type { Processor, ProcessInputStepArgs } from '@mastra/core/processors';

/** The part of a model step this guard reads. */
interface StepWithContent {
  content: ReadonlyArray<unknown>;
}

export interface RepeatedToolFailure {
  toolName: string;
  error: string;
  count: number;
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  return JSON.stringify(error) ?? String(error);
}

function isToolError(
  part: unknown,
): part is { type: 'tool-error'; toolName: string; error: unknown } {
  return (
    typeof part === 'object' &&
    part !== null &&
    (part as { type?: unknown }).type === 'tool-error' &&
    typeof (part as { toolName?: unknown }).toolName === 'string'
  );
}

/**
 * The first tool that has failed `limit` times with the same error across
 * the steps so far, or null. Different errors from the same tool don't
 * count together: they suggest the model is still adjusting its input.
 */
export function findRepeatedToolFailure(
  steps: ReadonlyArray<StepWithContent>,
  limit = 2,
): RepeatedToolFailure | null {
  const counts = new Map<string, RepeatedToolFailure>();
  for (const part of steps.flatMap((step) => step.content)) {
    if (!isToolError(part)) {
      continue;
    }
    const error = errorText(part.error);
    const key = `${part.toolName}\u0000${error}`;
    const entry = counts.get(key) ?? {
      toolName: part.toolName,
      error,
      count: 0,
    };
    entry.count += 1;
    if (entry.count >= limit) {
      return entry;
    }
    counts.set(key, entry);
  }
  return null;
}

/**
 * Stops the run before the next model step when the same tool has failed
 * twice with the same error: a third try would almost certainly fail too,
 * and every step costs tokens.
 */
export class StopRepeatedToolFailure implements Processor<'stop-repeated-tool-failure'> {
  readonly id = 'stop-repeated-tool-failure';
  readonly name = 'Stop repeated tool failure';

  constructor(private readonly limit = 2) {}

  processInputStep({ steps, abort }: ProcessInputStepArgs) {
    const failure = findRepeatedToolFailure(steps, this.limit);
    if (failure) {
      abort(
        `Stopped: ${failure.toolName} failed ${failure.count} times with the same error (${failure.error}).`,
        { metadata: failure },
      );
    }
  }
}
