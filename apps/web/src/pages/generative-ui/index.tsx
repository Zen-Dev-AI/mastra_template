import type { HttpAgent } from '@ag-ui/client';
import type { Message } from '@ag-ui/core';
import { createFileRoute } from '@tanstack/react-router';
import { MessageSquarePlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  askDocsAssistant,
  createDocsAssistantAgent,
} from '~/api/generative-ui';
import { ChatInput } from '~/components/chat/chat-input';
import { Button } from '~/components/ui/button';
import { AnswerView } from './components/answer-view';

export const Route = createFileRoute('/generative-ui/')({
  component: GenerativeUiPage,
});

const EXAMPLES = [
  'How do I add memory to an agent, step by step?',
  'Compare agents and workflows side by side.',
  'Which pages cover RAG?',
  'What is a processor?',
];

function GenerativeUiPage() {
  const agentRef = useRef<HttpAgent | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pageRef = useRef<HTMLElement>(null);

  const agent = () => {
    agentRef.current ??= createDocsAssistantAgent(crypto.randomUUID());
    return agentRef.current;
  };

  // The end of the whole chat, input included: the input sticks to the bottom
  // of the window, so scrolling only the last message into view would leave
  // it behind the input.
  useEffect(() => {
    if (messages.length > 0) {
      pageRef.current?.scrollIntoView({ block: 'end' });
    }
  }, [messages, isRunning]);

  const send = async (question: string) => {
    setError(null);
    setIsRunning(true);
    await askDocsAssistant(agent(), question, {
      onMessages: setMessages,
      onError: setError,
    });
    setIsRunning(false);
  };

  const newConversation = () => {
    agentRef.current?.abortRun();
    agentRef.current = null;
    setMessages([]);
    setError(null);
    setIsRunning(false);
  };

  const visible = messages.filter(
    (message) =>
      (message.role === 'user' || message.role === 'assistant') &&
      typeof message.content === 'string' &&
      message.content.length > 0,
  );
  const last = visible.at(-1);

  return (
    <section ref={pageRef} className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            Generative UI
          </h1>
          <p className="text-sm text-muted-foreground">
            The Docs Assistant over AG-UI. It answers in text, and adds steps, a
            comparison table or source cards from a fixed catalog when they fit.
            A component that doesn't validate is shown as text.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={newConversation}>
          <MessageSquarePlus aria-hidden />
          New conversation
        </Button>
      </header>

      <div data-testid="genui-messages" className="flex flex-col gap-6">
        {visible.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((example) => (
              <Button
                key={example}
                variant="outline"
                size="sm"
                disabled={isRunning}
                onClick={() => void send(example)}
              >
                {example}
              </Button>
            ))}
          </div>
        )}
        {visible.map((message) =>
          message.role === 'user' ? (
            <p
              key={message.id}
              className="max-w-[85%] self-end rounded-2xl bg-primary px-4 py-2 whitespace-pre-wrap text-primary-foreground"
            >
              {message.content as string}
            </p>
          ) : (
            <AnswerView
              key={message.id}
              text={message.content as string}
              isStreaming={isRunning && message === last}
            />
          ),
        )}
        {isRunning && last?.role === 'user' && (
          <p className="text-sm text-muted-foreground">Thinking…</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <div className="sticky bottom-0 bg-muted/40 pt-2 pb-4 backdrop-blur">
        <ChatInput
          onSend={(text) => void send(text)}
          onStop={() => agentRef.current?.abortRun()}
          isBusy={isRunning}
          placeholder="Ask the docs assistant"
        />
      </div>
    </section>
  );
}
