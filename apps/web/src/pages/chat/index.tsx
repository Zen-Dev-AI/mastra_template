import { type ChatAgentId, ChatAgentIdSchema } from '@repo/contracts/mastra';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { MessageSquarePlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { z } from 'zod';
import {
  type ChatAgent,
  chatAgents,
  threadMessagesQueryOptions,
} from '~/api/chat';
import {
  ChatConversation,
  type ChatMemory,
} from '~/components/chat/chat-conversation';
import { Button } from '~/components/ui/button';
import { getBrowserUserId } from '~/lib/helpers';
import { getCurrentThreadId, startNewThread } from './lib/thread-ids';

const DEFAULT_AGENT: ChatAgentId = 'learning-coach';

// Optional, so plain links to /chat work; an unknown agent falls back too.
const searchSchema = z.object({
  agent: ChatAgentIdSchema.optional().catch(undefined),
});

export const Route = createFileRoute('/chat/')({
  validateSearch: searchSchema,
  component: ChatPage,
});

function ChatPage() {
  const { agent: agentId = DEFAULT_AGENT } = Route.useSearch();
  const agent = chatAgents.find((candidate) => candidate.id === agentId)!;

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Chat</h1>
        <nav aria-label="Agents" className="flex flex-wrap gap-2">
          {chatAgents.map((candidate) => (
            <Link
              key={candidate.id}
              to="/chat"
              search={{ agent: candidate.id }}
              className={cn(
                'rounded-full border px-3 py-1 text-sm transition-colors',
                candidate.id === agentId
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              {candidate.name}
            </Link>
          ))}
        </nav>
      </header>

      <AgentChat key={agent.id} agent={agent} />
    </section>
  );
}

/** The chat with one agent. Keyed by agent, so switching agents resets it. */
function AgentChat({ agent }: { agent: ChatAgent }) {
  const [threadId, setThreadId] = useState(() =>
    agent.hasMemory ? getCurrentThreadId(agent.id) : null,
  );
  const memory = useMemo<ChatMemory>(
    () =>
      threadId ? { thread: threadId, resource: getBrowserUserId() } : null,
    [threadId],
  );

  const historyQuery = useQuery({
    ...threadMessagesQueryOptions(agent.id, threadId ?? 'none'),
    enabled: threadId !== null,
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">{agent.description}</p>
        {agent.hasMemory && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setThreadId(startNewThread(agent.id))}
          >
            <MessageSquarePlus /> New chat
          </Button>
        )}
      </div>

      {threadId !== null && historyQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading conversation…</p>
      ) : historyQuery.error ? (
        <p role="alert" className="text-sm text-destructive">
          {historyQuery.error.message}
        </p>
      ) : (
        <ChatConversation
          key={threadId ?? 'stateless'}
          agentId={agent.id}
          memory={memory}
          initialMessages={historyQuery.data ?? []}
          placeholder={`Message ${agent.name}`}
          emptyState={
            <p className="py-10 text-center text-sm text-muted-foreground">
              Start a conversation with {agent.name}.
            </p>
          }
        />
      )}
    </div>
  );
}
