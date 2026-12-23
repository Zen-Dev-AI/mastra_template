import type { Mastra } from '@mastra/core/mastra';
import type { TracingContext } from '@mastra/core/observability';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { memoryWriteGuards } from '../guardrails/docs-assistant-guards';
import { DocsRequestContextSchema, roleFrom } from '../lib/access';
import { createMemoryWriteCheck } from './guard';
import {
  AnswerFormatSchema,
  AnswerLengthSchema,
  CorrectionKindSchema,
  MAX_STATEMENT_LENGTH,
  MAX_TOPIC_LENGTH,
} from './schema';
import { type UserMemoryStore, userMemoryStoreFrom } from './store';
import {
  forgetUserMemory,
  type MemoryWriteContext,
  recordCorrection,
  savePreferences,
} from './writes';

/** Tool keys, as the model and stored tool calls name them. */
export const SAVE_PREFERENCES_TOOL_KEY = 'saveUserPreferencesTool';
export const RECORD_CORRECTION_TOOL_KEY = 'recordCorrectionTool';
export const FORGET_USER_MEMORY_TOOL_KEY = 'forgetUserMemoryTool';

const checkMemoryWrite = createMemoryWriteCheck(memoryWriteGuards);

const WriteResultSchema = z.object({
  saved: z.boolean(),
  reason: z.string().optional(),
  note: z.string().optional().describe('Something to tell the user.'),
});

/** The user-memory store of a Mastra instance's storage. */
export async function userMemoryStoreOf(
  mastra: Pick<Mastra, 'getStorage'> | undefined,
): Promise<UserMemoryStore | null> {
  const memory = await mastra?.getStorage()?.getStore('memory');
  return memory ? userMemoryStoreFrom(memory) : null;
}

type ToolContext = {
  mastra?: Pick<Mastra, 'getStorage'>;
  agent?: { resourceId?: string };
  requestContext?: { get(key: string): unknown };
  tracingContext?: TracingContext;
};

/**
 * The writer, from the run: the user is the memory resource the caller
 * passed, the role comes from the request context. No resource means the
 * caller didn't opt into memory, so nothing is stored.
 */
async function writeContext(
  context: ToolContext,
): Promise<MemoryWriteContext | { saved: false; reason: string }> {
  const userId = context.agent?.resourceId;
  if (!userId) {
    return {
      saved: false,
      reason: 'Memory is off for this conversation (no user id).',
    };
  }
  const store = await userMemoryStoreOf(context.mastra);
  if (!store) {
    return { saved: false, reason: 'No storage is configured for memory.' };
  }
  return {
    userId,
    role: roleFrom(context.requestContext),
    store,
    check: (text) => checkMemoryWrite(text, context.tracingContext),
  };
}

export const saveUserPreferencesTool = createTool({
  id: 'save-user-preferences',
  description:
    "Saves the user's lasting answer preferences (length, format, and any detail those two can't express) and topics they are interested in, for later conversations. Only for stable preferences the user states, never for one-off requests, document content or personal details.",
  inputSchema: z.object({
    answerLength: AnswerLengthSchema.optional(),
    answerFormat: AnswerFormatSchema.optional(),
    styleDetail: z
      .string()
      .trim()
      .min(1)
      .max(MAX_STATEMENT_LENGTH)
      .optional()
      .describe(
        'Everything the user asked for that answerLength and answerFormat do not capture exactly, in one short sentence, e.g. "At most two sentences, and no code." Leave out only when the two settings say it all.',
      ),
    addTopics: z
      .array(z.string().trim().min(1).max(MAX_TOPIC_LENGTH))
      .max(5)
      .optional()
      .describe('Short topic names, e.g. "workflows".'),
    removeTopics: z.array(z.string()).max(10).optional(),
  }),
  outputSchema: WriteResultSchema,
  requestContextSchema: DocsRequestContextSchema,
  execute: async (input, context) => {
    const writer = await writeContext(context);
    return 'store' in writer ? savePreferences(input, writer) : writer;
  },
});

export const recordCorrectionTool = createTool({
  id: 'record-correction',
  description:
    'Records a correction the user gave about your answers, so later conversations apply it. kind "style" is how to answer ("shorter please", "no code"); kind "fact" is a claim about the docs ("that\'s wrong, it\'s X"). Write the statement in your own words, in one short sentence, without quoting documents.',
  inputSchema: z.object({
    kind: CorrectionKindSchema,
    statement: z.string().trim().min(1).max(MAX_STATEMENT_LENGTH),
  }),
  outputSchema: WriteResultSchema,
  requestContextSchema: DocsRequestContextSchema,
  execute: async (input, context) => {
    const writer = await writeContext(context);
    return 'store' in writer ? recordCorrection(input, writer) : writer;
  },
});

export const forgetUserMemoryTool = createTool({
  id: 'forget-user-memory',
  description:
    'Deletes the remembered preferences, topics and corrections of the user. Saved chat messages are not deleted. Use only when the user asks you to forget what you know about them.',
  inputSchema: z.object({}),
  outputSchema: WriteResultSchema,
  requestContextSchema: DocsRequestContextSchema,
  execute: async (_input, context) => {
    const writer = await writeContext(context);
    return 'store' in writer ? forgetUserMemory(writer) : writer;
  },
});

export const userMemoryTools = {
  [SAVE_PREFERENCES_TOOL_KEY]: saveUserPreferencesTool,
  [RECORD_CORRECTION_TOOL_KEY]: recordCorrectionTool,
  [FORGET_USER_MEMORY_TOOL_KEY]: forgetUserMemoryTool,
};
