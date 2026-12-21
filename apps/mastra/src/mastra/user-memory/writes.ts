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
  | { saved: true }
  | { saved: false; reason: string };

export interface PreferencesChange {
  answerLength?: AnswerLength;
  answerFormat?: AnswerFormat;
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

  const classification = classificationForWrite(context.role);
  const remove = new Set(
    (change.removeTopics ?? []).map((topic) => topic.trim().toLowerCase()),
  );
  await updateUserMemory(context.store, context.userId, (memory) => {
    const kept = memory.topics.filter(
      (topic) =>
        !remove.has(topic.name.toLowerCase()) &&
        !addTopics.some((t) => t.toLowerCase() === topic.name.toLowerCase()),
    );
    const added = addTopics.map((name) => ({ name, classification }));
    return {
      ...memory,
      ...(change.answerLength && { answerLength: change.answerLength }),
      ...(change.answerFormat && { answerFormat: change.answerFormat }),
      // Newest last; the oldest drop off past the cap.
      topics: [...kept, ...added].slice(-MAX_TOPICS),
    } satisfies UserMemory;
  });
  return { saved: true };
}

export interface CorrectionInput {
  kind: CorrectionKind;
  statement: string;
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

  const correction = {
    id: (context.newId ?? randomUUID)(),
    kind: input.kind,
    text: statement,
    classification: classificationForWrite(context.role),
    recordedAt: (context.now?.() ?? new Date()).toISOString(),
  };
  await updateUserMemory(context.store, context.userId, (memory) => ({
    ...memory,
    corrections: [
      // The same statement again replaces the old one instead of piling up.
      ...memory.corrections.filter(
        (c) => c.text.toLowerCase() !== statement.toLowerCase(),
      ),
      correction,
    ].slice(-MAX_CORRECTIONS),
  }));
  return { saved: true };
}

/** Forgets everything stored about the user. */
export async function forgetUserMemory(
  context: Pick<MemoryWriteContext, 'userId' | 'store'>,
): Promise<MemoryWriteResult> {
  await updateUserMemory(context.store, context.userId, emptyUserMemory);
  return { saved: true };
}
