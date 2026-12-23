import type { ChatAgentId } from '@repo/contracts/mastra';
import { queryOptions } from '@tanstack/react-query';
import type { UIMessage } from 'ai';
import { mastraUrl } from '~/lib/config';
import { hasHttpStatus } from '~/lib/helpers';
import { mastraClient } from './mastra-client';

export interface ChatAgent {
  id: ChatAgentId;
  name: string;
  description: string;
  /** Whether the agent keeps conversations (threads) in memory. */
  hasMemory: boolean;
}

export const chatAgents: readonly ChatAgent[] = [
  {
    id: 'learning-coach',
    name: 'Learning Coach',
    description:
      'Explains software topics and remembers you across chats (working memory).',
    hasMemory: true,
  },
  {
    id: 'docs-assistant',
    name: 'Docs Assistant',
    description:
      'Answers from the ingested docs pages and cites its sources (RAG), and remembers your preferences and corrections.',
    hasMemory: true,
  },
  {
    id: 'agent',
    name: 'Starter Agent',
    description:
      'General assistant with web search, a local workspace and schedules.',
    hasMemory: true,
  },
];

/** Streaming endpoint served by Mastra's chatRoute (AI SDK v7 UI stream). */
export function chatUrl(agentId: ChatAgentId): string {
  return `${mastraUrl}/chat/${agentId}`;
}

export const chatKeys = {
  all: ['chat'] as const,
  thread: (agentId: ChatAgentId, threadId: string) =>
    [...chatKeys.all, agentId, threadId] as const,
};

/** How many of the latest stored messages a reloaded chat shows. */
const MAX_HISTORY_MESSAGES = 200;

/**
 * Loads a stored thread as AI SDK UI messages, so a reloaded chat shows its
 * history. A thread that doesn't exist yet (nothing sent) is just empty.
 */
export async function listThreadMessages(
  agentId: ChatAgentId,
  threadId: string,
): Promise<UIMessage[]> {
  try {
    const { messages } = await mastraClient
      .getMemoryThread({ threadId, agentId })
      .listMessages({
        perPage: MAX_HISTORY_MESSAGES,
        // DESC picks the newest page of a long thread. Sort it ourselves
        // rather than rely on the order the page comes back in.
        orderBy: { field: 'createdAt', direction: 'DESC' },
      });
    return [...messages]
      .sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      )
      .flatMap((message) => toUIMessage(message));
  } catch (error) {
    if (hasHttpStatus(error, 404)) {
      return [];
    }
    throw error;
  }
}

export const threadMessagesQueryOptions = (
  agentId: ChatAgentId,
  threadId: string,
) =>
  queryOptions({
    queryKey: chatKeys.thread(agentId, threadId),
    queryFn: () => listThreadMessages(agentId, threadId),
    // The live chat owns the messages after the first load.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });

interface StoredPart {
  type: string;
  text?: string;
  toolInvocation?: {
    toolCallId: string;
    toolName: string;
    args?: unknown;
    state?: string;
    result?: unknown;
  };
}

interface StoredMessage {
  id: string;
  role: string;
  content: unknown;
}

/** Tool calls still waiting for a person, as Mastra stores them, by call id. */
type PendingApprovals = Record<string, { runId?: string } | undefined>;

/**
 * Mastra stores messages in its own format (content.parts, with tool calls as
 * `tool-invocation`). Keeps what the chat shows, text and tool calls, in the
 * shape useChat() streams, and drops reasoning, sources and internal parts. A
 * tool call that still waits for approval can be answered after a reload.
 */
function toUIMessage(message: StoredMessage): UIMessage[] {
  if (message.role !== 'user' && message.role !== 'assistant') {
    return [];
  }
  const content = message.content as {
    parts?: StoredPart[];
    metadata?: { pendingToolApprovals?: PendingApprovals };
  } | null;
  const pending = content?.metadata?.pendingToolApprovals ?? {};

  const parts: UIMessage['parts'] = [];
  for (const part of content?.parts ?? []) {
    if (part.type === 'text' && part.text) {
      parts.push({ type: 'text', text: part.text });
    } else if (part.type === 'tool-invocation' && part.toolInvocation) {
      const call = part.toolInvocation;
      const runId = pending[call.toolCallId]?.runId;
      if (runId) {
        parts.push({
          type: 'dynamic-tool',
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          state: 'approval-requested',
          input: call.args,
          // The id the /chat route streams, and reads the run from.
          approval: { id: `${runId}::${call.toolCallId}` },
        });
        continue;
      }
      if (call.state === 'output-denied') {
        parts.push({
          type: 'dynamic-tool',
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          state: 'output-denied',
          input: call.args,
          approval: { id: call.toolCallId, approved: false },
        });
        continue;
      }
      parts.push(
        call.state === 'result'
          ? {
              type: 'dynamic-tool',
              toolCallId: call.toolCallId,
              toolName: call.toolName,
              state: 'output-available',
              input: call.args,
              output: call.result,
            }
          : {
              type: 'dynamic-tool',
              toolCallId: call.toolCallId,
              toolName: call.toolName,
              state: 'input-available',
              input: call.args,
            },
      );
    }
  }

  return parts.length > 0
    ? [{ id: message.id, role: message.role, parts }]
    : [];
}
