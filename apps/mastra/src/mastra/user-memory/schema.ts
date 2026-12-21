import { ClassificationSchema } from '@repo/contracts/mastra';
import { z } from 'zod';

/**
 * What the docs assistant remembers about one user (resource), across
 * threads. Stored as JSON in the resource's working-memory column
 * (mastra_resources), under its own resource id (see store.ts).
 *
 * Only facts about the user are stored: how they like answers, what they
 * are interested in, and corrections they gave. Never document passages,
 * secrets or PII (see guard.ts and docs/memory-across-runs.md). Every
 * free-text item carries the classification it was written under, so
 * recall can filter it by the reader's current role (policy.ts).
 */

/**
 * Bump with a new schema and a step in migrate.ts. History: v1 (flat),
 * v2 (preferences grouped, renamed lists).
 */
export const USER_MEMORY_SCHEMA_VERSION = 2;

/** Caps, so memory stays a short profile and never a document store. */
export const MAX_TOPICS = 10;
export const MAX_CORRECTIONS = 20;
export const MAX_TOPIC_LENGTH = 60;
export const MAX_STATEMENT_LENGTH = 280;

export const AnswerLengthSchema = z.enum(['short', 'medium', 'detailed']);
export type AnswerLength = z.infer<typeof AnswerLengthSchema>;

export const AnswerFormatSchema = z.enum(['prose', 'bullets', 'steps']);
export type AnswerFormat = z.infer<typeof AnswerFormatSchema>;

/**
 * A correction the user gave. `style` is about how to answer ("shorter
 * please"); `fact` is a claim about the docs ("that's wrong, it's X"),
 * which never overrides retrieved sources.
 */
export const CorrectionKindSchema = z.enum(['style', 'fact']);
export type CorrectionKind = z.infer<typeof CorrectionKindSchema>;

const TopicTextSchema = z.string().trim().min(1).max(MAX_TOPIC_LENGTH);
const StatementTextSchema = z.string().trim().min(1).max(MAX_STATEMENT_LENGTH);

// v1

export const UserMemoryV1Schema = z.object({
  schemaVersion: z.literal(1),
  answerLength: AnswerLengthSchema.optional(),
  answerFormat: AnswerFormatSchema.optional(),
  topics: z
    .array(
      z.object({ name: TopicTextSchema, classification: ClassificationSchema }),
    )
    .max(MAX_TOPICS),
  corrections: z
    .array(
      z.object({
        id: z.uuid(),
        kind: CorrectionKindSchema,
        text: StatementTextSchema,
        classification: ClassificationSchema,
        recordedAt: z.iso.datetime(),
      }),
    )
    .max(MAX_CORRECTIONS),
});
export type UserMemoryV1 = z.infer<typeof UserMemoryV1Schema>;

// v2: answer settings move under `preferences`, `topics[].name` becomes
// `interests[].topic`, and a correction's `text` becomes `statement`. v1 mixed
// enum settings and free-text lists at the top level, which made it easy to
// add a setting without deciding its classification; v2 keeps the untagged
// enums in one place and every tagged item in a list.

export const UserMemoryV2Schema = z.object({
  schemaVersion: z.literal(2),
  preferences: z.object({
    answerLength: AnswerLengthSchema.optional(),
    answerFormat: AnswerFormatSchema.optional(),
  }),
  interests: z
    .array(
      z.object({
        topic: TopicTextSchema,
        classification: ClassificationSchema,
      }),
    )
    .max(MAX_TOPICS),
  corrections: z
    .array(
      z.object({
        id: z.uuid(),
        kind: CorrectionKindSchema,
        statement: StatementTextSchema,
        classification: ClassificationSchema,
        recordedAt: z.iso.datetime(),
      }),
    )
    .max(MAX_CORRECTIONS),
});
export type UserMemoryV2 = z.infer<typeof UserMemoryV2Schema>;

/** The current schema. */
export const UserMemorySchema = UserMemoryV2Schema;
export type UserMemory = UserMemoryV2;
export type UserMemoryCorrection = UserMemory['corrections'][number];

export function emptyUserMemory(): UserMemory {
  return {
    schemaVersion: USER_MEMORY_SCHEMA_VERSION,
    preferences: {},
    interests: [],
    corrections: [],
  };
}
