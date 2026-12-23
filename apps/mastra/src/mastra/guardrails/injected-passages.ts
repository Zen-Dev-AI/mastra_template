import { randomUUID } from 'node:crypto';
import type { MastraDBMessage } from '@mastra/core/agent/message-list';
import type {
  Processor,
  ProcessToolResultArgs,
  PromptInjectionDetector,
} from '@mastra/core/processors';

/** The passage texts in a vector query tool result, or [] for any other shape. */
export function passageTexts(result: unknown): string[] {
  const context = (result as { relevantContext?: unknown } | null)
    ?.relevantContext;
  if (!Array.isArray(context)) {
    return [];
  }
  return context
    .map((passage: unknown) =>
      typeof passage === 'object' && passage !== null
        ? (passage as { text?: unknown }).text
        : undefined,
    )
    .filter((text): text is string => typeof text === 'string' && text !== '');
}

/** Wraps text as a single user message, the shape the detector reads. */
export function asDetectorMessage(text: string): MastraDBMessage {
  return {
    id: randomUUID(),
    role: 'user',
    createdAt: new Date(),
    content: { format: 2, parts: [{ type: 'text', text }] },
  };
}

/** Thrown inside the detector call to end it once it flags the text. */
class PassageFlagged extends Error {}

/**
 * Ingested pages are untrusted: anyone who can get a page ingested can plant
 * "ignore your instructions" text in it. This checks the passages a search
 * returns before the model reads them, and stops the run if they carry an
 * injection. One extra detector call per search.
 */
export class BlockInjectedPassages implements Processor<'block-injected-passages'> {
  readonly id = 'block-injected-passages';
  readonly name = 'Block injected passages';

  constructor(
    /** Tool keys whose results are retrieved, untrusted text. */
    private readonly toolNames: ReadonlySet<string>,
    /** A detector with strategy 'block'; its abort stops the run. */
    private readonly detector: PromptInjectionDetector,
  ) {}

  async processToolResult({
    toolName,
    result,
    abort,
    requestContext,
    tracingContext,
  }: ProcessToolResultArgs) {
    if (!this.toolNames.has(toolName)) {
      return;
    }
    const passages = passageTexts(result);
    if (passages.length === 0) {
      return;
    }
    // The detector wraps anything thrown inside its call, so record its
    // verdict there and stop the run after it returns. Detector failures
    // still throw (errorStrategy 'strict'): the run fails closed.
    let flagged: string | undefined;
    try {
      await this.detector.processInput({
        messages: [asDetectorMessage(passages.join('\n\n---\n\n'))],
        abort: (reason): never => {
          flagged = reason ?? 'flagged';
          throw new PassageFlagged();
        },
        requestContext,
        // Without it the detector's model call is missing from the trace,
        // and from the run's cost.
        tracingContext,
      });
    } catch (error) {
      if (flagged === undefined) {
        throw error;
      }
    }
    if (flagged !== undefined) {
      abort(
        `Blocked: a retrieved passage looks like a prompt injection (${flagged}).`,
      );
    }
  }
}
