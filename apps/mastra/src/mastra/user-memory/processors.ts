import type { DocsRole } from '@repo/contracts/mastra';
import type { Mastra } from '@mastra/core/mastra';
import { parseMemoryRequestContext } from '@mastra/core/memory';
import type {
  ProcessInputArgs,
  ProcessInputResult,
  ProcessLLMRequestArgs,
  Processor,
} from '@mastra/core/processors';
import { ROLE_CLEARANCE, roleFrom } from '../lib/access';
import { LIST_DOCS_PAGES_TOOL_KEY, SEARCH_DOCS_TOOL_KEY } from '../lib/rag';
import { recallableMemory, renderRecalledMemory } from './policy';
import {
  loadUserMemory,
  migrateStoredUserMemory,
  type UserMemoryStore,
} from './store';
import { userMemoryStoreOf } from './tools';

type StoreFor = (
  mastra: Pick<Mastra, 'getStorage'> | undefined,
) => Promise<UserMemoryStore | null>;

/**
 * Puts the user's memory into the run as a system message, filtered by the
 * role of this request. Mastra's own working-memory injection isn't used
 * here: it has no access to the request's role, so it would show every item
 * to whoever asks.
 */
export class RecallUserMemory implements Processor<'recall-user-memory'> {
  readonly id = 'recall-user-memory';
  readonly name = 'Recall user memory';

  constructor(private readonly storeFor: StoreFor = userMemoryStoreOf) {}

  async processInput({
    messages,
    systemMessages,
    requestContext,
    agent,
  }: ProcessInputArgs): Promise<ProcessInputResult> {
    const userId = parseMemoryRequestContext(requestContext)?.resourceId;
    if (!userId) {
      return messages;
    }
    const store = await this.storeFor(agent?.getMastraInstance());
    if (!store) {
      return messages;
    }

    const { memory, status } = await loadUserMemory(store, userId);
    if (status === 'migrated') {
      // Read on an old schema: store it upgraded, so the record is migrated
      // in place the first time its user comes back.
      await migrateStoredUserMemory(store, userId);
    }
    const text = renderRecalledMemory(
      recallableMemory(memory, roleFrom(requestContext)),
    );
    return text
      ? { messages, systemMessages: [...systemMessages, systemMessage(text)] }
      : messages;
  }
}

function systemMessage(content: string) {
  return { role: 'system' as const, content };
}

type Prompt = ProcessLLMRequestArgs['prompt'];
type PromptMessage = Prompt[number];

/** Tools whose results carry document content, with where its items are. */
const DOCUMENT_TOOLS: Record<string, string> = {
  [SEARCH_DOCS_TOOL_KEY]: 'relevantContext',
  [LIST_DOCS_PAGES_TOOL_KEY]: 'pages',
};

/**
 * Whether a stored tool result only holds documents the role may read.
 * Fails closed: a result it can't read, or an item with no classification,
 * counts as above the role.
 */
export function toolResultCleared(
  toolName: string,
  output: unknown,
  role: DocsRole,
): boolean {
  const itemsKey = DOCUMENT_TOOLS[toolName];
  if (!itemsKey) {
    return true;
  }
  const value = toolOutputValue(output);
  const items =
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)[itemsKey]
      : undefined;
  if (!Array.isArray(items)) {
    return false;
  }
  const cleared: readonly string[] = ROLE_CLEARANCE[role];
  return items.every((item) => {
    const classification =
      typeof item === 'object' && item !== null
        ? (item as { classification?: unknown }).classification
        : undefined;
    return (
      typeof classification === 'string' && cleared.includes(classification)
    );
  });
}

function toolOutputValue(output: unknown): unknown {
  if (typeof output !== 'object' || output === null || !('type' in output)) {
    return undefined;
  }
  const { type, value } = output as { type: string; value: unknown };
  if (type === 'json') {
    return value;
  }
  if (type === 'text' && typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Drops earlier turns of the thread that retrieved documents above the
 * role: the question, the tool calls and results, and the answer built on
 * them. The current turn (from the last user message on) is kept: its
 * searches already ran with this role's filter.
 */
export function hideTurnsAboveRole(prompt: Prompt, role: DocsRole): Prompt {
  const lastUser = findLastIndex(prompt, (m) => m.role === 'user');
  if (lastUser <= 0) {
    return prompt;
  }

  const kept: PromptMessage[] = [];
  let turn: PromptMessage[] = [];
  let turnCleared = true;
  const flush = () => {
    // System messages (instructions, recalled memory) are never a turn's.
    kept.push(
      ...(turnCleared ? turn : turn.filter((m) => m.role === 'system')),
    );
    turn = [];
    turnCleared = true;
  };

  for (const message of prompt.slice(0, lastUser)) {
    if (message.role === 'user') {
      flush();
    }
    turn.push(message);
    if (message.role === 'tool' || message.role === 'assistant') {
      for (const part of message.content) {
        if (
          typeof part === 'object' &&
          part.type === 'tool-result' &&
          !toolResultCleared(part.toolName, part.output, role)
        ) {
          turnCleared = false;
        }
      }
    }
  }
  flush();
  return [...kept, ...prompt.slice(lastUser)];
}

function findLastIndex<T>(items: readonly T[], test: (item: T) => boolean) {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (test(items[index]!)) {
      return index;
    }
  }
  return -1;
}

/**
 * Message history is memory too: a thread started as an admin replays the
 * confidential passages it retrieved. This hides those turns from a request
 * whose role can't read them, on every model call, so a downgraded user
 * can't get them back by asking "what did you say earlier?".
 */
export class HideHistoryAboveRole implements Processor<'hide-history-above-role'> {
  readonly id = 'hide-history-above-role';
  readonly name = 'Hide history above role';

  processLLMRequest({ prompt, requestContext }: ProcessLLMRequestArgs) {
    const filtered = hideTurnsAboveRole(prompt, roleFrom(requestContext));
    return filtered.length === prompt.length ? undefined : { prompt: filtered };
  }
}
