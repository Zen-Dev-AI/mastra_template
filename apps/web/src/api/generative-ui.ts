import { HttpAgent } from '@ag-ui/client';
import type { Message } from '@ag-ui/core';
import { mastraUrl } from '~/lib/config';
import { getBrowserUserId } from '~/lib/helpers';

/** The docs assistant's AG-UI endpoint (apps/mastra generative-ui/route.ts). */
export const docsAssistantAgUiUrl = `${mastraUrl}/ag-ui/docs-assistant`;

/** An AG-UI client for one docs-assistant conversation (one thread). */
export function createDocsAssistantAgent(threadId: string): HttpAgent {
  return new HttpAgent({
    url: docsAssistantAgUiUrl,
    agentId: 'docs-assistant',
    threadId,
  });
}

/**
 * Sends a question and streams the reply. `onMessages` gets the whole
 * conversation on every update; `onError` gets a failed run's message.
 * The server keeps the thread in memory and reads only the newest message.
 */
export async function askDocsAssistant(
  agent: HttpAgent,
  question: string,
  handlers: {
    onMessages: (messages: Message[]) => void;
    onError: (message: string) => void;
  },
): Promise<void> {
  agent.addMessage({
    id: crypto.randomUUID(),
    role: 'user',
    content: question,
  });
  handlers.onMessages([...agent.messages]);
  try {
    await agent.runAgent(
      { forwardedProps: { resourceId: getBrowserUserId() } },
      {
        onMessagesChanged: ({ messages }) => handlers.onMessages([...messages]),
        onRunErrorEvent: ({ event }) => handlers.onError(event.message),
      },
    );
  } catch (error) {
    handlers.onError(
      error instanceof Error ? error.message : 'The request failed',
    );
  }
}
