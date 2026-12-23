import type { MastraDBMessage } from '@mastra/core/agent';
import type { TracingContext } from '@mastra/core/observability';
import type { Processor } from '@mastra/core/processors';

/**
 * Checks text before it is written to a user's memory. Memory goes back into
 * the system prompt of every later run, so anything stored there is a
 * standing input: PII would be repeated to the user forever, and a stored
 * injection would steer every future answer.
 */
export type MemoryWriteCheck = (text: string) => Promise<MemoryWriteVerdict>;

export type MemoryWriteVerdict =
  | { ok: true }
  | { ok: false; reason: string; guard: string };

/**
 * Patterns blocked before any model call. They overlap the PII detector on
 * purpose: these never depend on a provider being up, and they add what it
 * doesn't look for (secrets in key=value form, URLs with credentials, pasted
 * document text).
 */
const BLOCKED_PATTERNS: { reason: string; pattern: RegExp }[] = [
  {
    reason: 'an email address',
    pattern: /[\w.+-]+@[\w-]+(\.[\w-]+)+/,
  },
  {
    reason: 'a phone number',
    pattern:
      /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]\d{3,4}[\s.-]\d{3,4}/,
  },
  { reason: 'a card number', pattern: /\b(?:\d[ -]?){13,19}\b/ },
  { reason: 'a social security number', pattern: /\b\d{3}-\d{2}-\d{4}\b/ },
  {
    reason: 'an API key or token',
    pattern:
      // Known key prefixes, or a long run of letters mixed with digits.
      /\b(?:sk|pk|rk|ghp|gho|xox[abp]|AKIA)[-_]?[A-Za-z0-9_-]{12,}|\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{32,}\b/,
  },
  {
    reason: 'a secret',
    pattern: /\b(?:password|passwd|secret|token|api[_ -]?key)\s*[:=]/i,
  },
  { reason: 'a URL with credentials', pattern: /\/\/[^/\s:@]+:[^/\s@]+@/ },
  {
    reason: 'pasted document text (code blocks or several lines)',
    pattern: /```|\n.*\n/,
  },
];

/** The deterministic part of the check. Null means nothing was found. */
export function screenMemoryText(text: string): string | null {
  for (const { reason, pattern } of BLOCKED_PATTERNS) {
    if (pattern.test(text)) {
      return `It looks like it contains ${reason}.`;
    }
  }
  return null;
}

/**
 * The full check: the regex screen first (free), then each model-backed
 * guard in order. The guards are the docs assistant's own detectors,
 * configured to block and to fail closed (`errorStrategy: 'strict'`), so a
 * guard whose model is down rejects the write instead of letting it through.
 */
export function createMemoryWriteCheck(
  guards: readonly Pick<Processor, 'id' | 'processInput'>[],
): (
  text: string,
  tracingContext?: TracingContext,
) => Promise<MemoryWriteVerdict> {
  return async (text, tracingContext) => {
    const screened = screenMemoryText(text);
    if (screened) {
      return { ok: false, reason: screened, guard: 'memory-text-screen' };
    }

    const message: MastraDBMessage = {
      id: 'memory-write',
      role: 'user',
      createdAt: new Date(),
      content: { format: 2, parts: [{ type: 'text', text }] },
    };
    for (const guard of guards) {
      let blocked: string | null = null;
      const abort = (reason?: string): never => {
        blocked = reason ?? 'Blocked by a guard.';
        throw new MemoryWriteBlocked(blocked);
      };
      try {
        const result = await guard.processInput?.({
          messages: [message],
          systemMessages: [],
          state: {},
          abort,
          retryCount: 0,
          // Puts the guard's model call, and its cost, in the caller's trace.
          tracingContext,
        } as never);
        // A redacting guard changes the text instead of aborting; any
        // change means it found something.
        if (Array.isArray(result) && changedText(result, text)) {
          blocked = 'A guard found sensitive data in it.';
        }
      } catch (error) {
        blocked ??= error instanceof Error ? error.message : String(error);
      }
      if (blocked) {
        return { ok: false, reason: blocked, guard: guard.id };
      }
    }
    return { ok: true };
  };
}

class MemoryWriteBlocked extends Error {}

function changedText(messages: MastraDBMessage[], original: string): boolean {
  const text = messages
    .flatMap((message) => message.content.parts)
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('');
  return text !== original;
}
