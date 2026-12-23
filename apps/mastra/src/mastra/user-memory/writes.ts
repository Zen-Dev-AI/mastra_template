import type { DocsRole } from '@repo/contracts/mastra';
import { randomUUID } from 'node:crypto';
import type { MemoryWriteCheck } from './guard';
import { classificationForWrite } from './policy';
import {
  type AnswerFormat,
  type AnswerLength,
  type CorrectionKind,
  emptyUserMemory,
  MAX_CORRECTIONS,
  MAX_TOPICS,
  type UserMemory,
  type UserMemoryCorrection,
} from './schema';
import { type UserMemoryStore, updateUserMemory } from './store';

/** Who is writing, and how writes are stored and checked. */
export interface MemoryWriteContext {
  userId: string;
  role: DocsRole;
  store: UserMemoryStore;
  check: MemoryWriteCheck;
  now?: () => Date;
  newId?: () => string;
}

export type MemoryWriteResult =
  /** `note` is something the agent has to tell the user about the write. */
  { saved: true; note?: string } | { saved: false; reason: string };

export interface PreferencesChange {
  answerLength?: AnswerLength;
  answerFormat?: AnswerFormat;
  /**
   * What the user asked for that the two settings can't express ("at most
   * two sentences, no code"). Kept as a `style` correction, so it is
   * recalled word for word next to the settings.
   */
  styleDetail?: string;
  addTopics?: string[];
  removeTopics?: string[];
}

/** Saves stable answer preferences and topics of interest. */
export async function savePreferences(
  change: PreferencesChange,
  context: MemoryWriteContext,
): Promise<MemoryWriteResult> {
  const addTopics = (change.addTopics ?? []).map((topic) => topic.trim());
  for (const topic of addTopics) {
    const verdict = await context.check(topic);
    if (!verdict.ok) {
      return { saved: false, reason: `Topic not saved: ${verdict.reason}` };
    }
  }
  const styleDetail = change.styleDetail?.trim();
  if (styleDetail) {
    const verdict = await context.check(styleDetail);
    if (!verdict.ok) {
      return {
        saved: false,
        reason: `Preference not saved: ${verdict.reason}`,
      };
    }
  }

  const classification = classificationForWrite(context.role);
  const remove = new Set(
    (change.removeTopics ?? []).map((topic) => topic.trim().toLowerCase()),
  );
  await updateUserMemory(context.store, context.userId, (memory) => {
    const kept = memory.interests.filter(
      ({ topic }) =>
        !remove.has(topic.toLowerCase()) &&
        !addTopics.some((t) => t.toLowerCase() === topic.toLowerCase()),
    );
    const added = addTopics.map((topic) => ({ topic, classification }));
    return {
      ...memory,
      preferences: {
        ...memory.preferences,
        ...(change.answerLength && { answerLength: change.answerLength }),
        ...(change.answerFormat && { answerFormat: change.answerFormat }),
      },
      // Newest last; the oldest drop off past the cap.
      interests: [...kept, ...added].slice(-MAX_TOPICS),
      corrections: styleDetail
        ? withCorrection(
            memory.corrections,
            newCorrection({ kind: 'style', statement: styleDetail }, context),
          )
        : memory.corrections,
    } satisfies UserMemory;
  });
  return { saved: true };
}

export interface CorrectionInput {
  kind: CorrectionKind;
  statement: string;
}

function newCorrection(
  { kind, statement }: CorrectionInput,
  context: MemoryWriteContext,
): UserMemoryCorrection {
  return {
    id: (context.newId ?? randomUUID)(),
    kind,
    statement,
    classification: classificationForWrite(context.role),
    recordedAt: (context.now?.() ?? new Date()).toISOString(),
  };
}

/**
 * Adds a correction, newest last. The same statement again replaces the old
 * one instead of piling up, and the oldest drop off past the cap.
 */
function withCorrection(
  corrections: UserMemoryCorrection[],
  correction: UserMemoryCorrection,
): UserMemoryCorrection[] {
  const statement = correction.statement.toLowerCase();
  return [
    ...corrections.filter((c) => c.statement.toLowerCase() !== statement),
    correction,
  ].slice(-MAX_CORRECTIONS);
}

/** Records a correction the user gave, in structured form. */
export async function recordCorrection(
  input: CorrectionInput,
  context: MemoryWriteContext,
): Promise<MemoryWriteResult> {
  const statement = input.statement.trim();
  const verdict = await context.check(statement);
  if (!verdict.ok) {
    return { saved: false, reason: `Correction not saved: ${verdict.reason}` };
  }

  const correction = newCorrection({ kind: input.kind, statement }, context);
  await updateUserMemory(context.store, context.userId, (memory) => ({
    ...memory,
    corrections: withCorrection(memory.corrections, correction),
  }));
  return { saved: true };
}

/** What forgetting doesn't cover, so the agent never claims it does. */
export const FORGET_NOTE =
  'Deleted: preferences, topics and corrections. Not deleted: saved chat messages, including this conversation. Tell the user both.';

/** Forgets the user's memory record. Chat history is separate and stays. */
export async function forgetUserMemory(
  context: Pick<MemoryWriteContext, 'userId' | 'store'>,
): Promise<MemoryWriteResult> {
  await updateUserMemory(context.store, context.userId, emptyUserMemory);
  return { saved: true, note: FORGET_NOTE };
}
