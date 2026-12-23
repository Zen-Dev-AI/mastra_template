import { useChat } from '@ai-sdk/react';
import type { ChatAgentId } from '@repo/contracts/mastra';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { useEffect, useMemo, useRef } from 'react';
import { chatUrl } from '~/api/chat';
import { getErrorMessage } from '~/lib/helpers';
import { ChatInput } from './chat-input';
import { ChatMessage } from './chat-message';

/**
 * Where a conversation is remembered. With a thread, the server keeps the
 * history, so only the newest message is sent; without one, the agent has no
 * memory and every request carries the whole conversation.
 */
export type ChatMemory = { thread: string; resource: string } | null;

/**
 * A streaming chat with one agent through Mastra's `/chat/:agentId` route.
 * Mount it with a `key` that changes with the agent and thread, so switching
 * either starts a fresh useChat() state.
 */
export function ChatConversation({
  agentId,
  memory,
  initialMessages = [],
  emptyState,
  placeholder,
}: {
  agentId: ChatAgentId;
  memory: ChatMemory;
  initialMessages?: UIMessage[];
  emptyState?: React.ReactNode;
  placeholder?: string;
}) {
  const transport = useMemo(
    () =>
      new DefaultChatTransport<UIMessage>({
        api: chatUrl(agentId),
        prepareSendMessagesRequest: ({ messages }) => ({
          body: memory
            ? { messages: messages.slice(-1), memory }
            : { messages },
        }),
      }),
    [agentId, memory],
  );

  const { messages, sendMessage, status, error, stop } = useChat({
    id: memory?.thread,
    messages: initialMessages,
    transport,
  });

  const isBusy = status === 'submitted' || status === 'streaming';
  // The end of the whole chat, input included: the input sticks to the bottom
  // of the window, so scrolling only the last message into view would leave
  // it behind the input.
  const chatRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (messages.length > 0) {
      chatRef.current?.scrollIntoView({ block: 'end' });
    }
  }, [messages, status]);

  return (
    <div ref={chatRef} className="flex flex-col gap-4">
      <div data-testid="chat-messages" className="flex flex-col gap-6">
        {messages.length === 0 && emptyState}
        {messages.map((message, index) => (
          <ChatMessage
            key={message.id}
            message={message}
            isStreaming={
              status === 'streaming' && index === messages.length - 1
            }
          />
        ))}
        {status === 'submitted' && (
          <p className="text-sm text-muted-foreground">Thinking…</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {getErrorMessage(error)}
          </p>
        )}
      </div>

      <div className="sticky bottom-0 bg-muted/40 pt-2 pb-4 backdrop-blur">
        <ChatInput
          onSend={(text) => void sendMessage({ text })}
          onStop={() => void stop()}
          isBusy={isBusy}
          placeholder={placeholder}
        />
      </div>
    </div>
  );
}
