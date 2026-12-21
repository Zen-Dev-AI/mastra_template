import { MastraAgent } from '@ag-ui/mastra';
import type { Message } from '@ag-ui/core';
import { RunAgentInputSchema } from '@ag-ui/core/schemas';
import { RequestContext } from '@mastra/core/request-context';
import { registerApiRoute } from '@mastra/core/server';
import { z } from 'zod';
import { UI_CONTEXT_KEY } from '../lib/access';

/** Path of the docs assistant's AG-UI endpoint. */
export const DOCS_ASSISTANT_AG_UI_PATH = '/ag-ui/docs-assistant';

const MAX_QUESTION_LENGTH = 4_000;

// The memory resource (the browser's user id), sent like the chat route's
// `memory.resource`. There is no sign-in in this template, so it is as
// trusted as that one.
const ForwardedPropsSchema = z.object({
  resourceId: z.string().trim().min(1).max(200),
});

export type DocsAssistantRun = {
  threadId: string;
  runId: string;
  resourceId: string;
  /** Only the newest user message: the thread's memory holds the rest. */
  messages: Message[];
};

/**
 * Validates an AG-UI RunAgentInput for the docs assistant. AG-UI clients
 * send the whole conversation, but the agent keeps the thread in memory, so
 * replaying the history would store every message twice. Only the newest
 * user message is kept, and it must be plain text of a bounded size.
 */
export function toDocsAssistantRun(
  body: unknown,
): { ok: true; run: DocsAssistantRun } | { ok: false; message: string } {
  const input = RunAgentInputSchema.safeParse(body);
  if (!input.success) {
    return { ok: false, message: 'Body must be an AG-UI RunAgentInput' };
  }
  const props = ForwardedPropsSchema.safeParse(input.data.forwardedProps);
  if (!props.success) {
    return { ok: false, message: 'forwardedProps.resourceId is required' };
  }
  const last = input.data.messages.at(-1);
  if (
    last?.role !== 'user' ||
    typeof last.content !== 'string' ||
    !last.content.trim() ||
    last.content.length > MAX_QUESTION_LENGTH
  ) {
    return {
      ok: false,
      message: `The last message must be a user question of 1 to ${MAX_QUESTION_LENGTH} characters`,
    };
  }
  return {
    ok: true,
    run: {
      threadId: input.data.threadId,
      runId: input.data.runId,
      resourceId: props.data.resourceId,
      messages: [last],
    },
  };
}

const encoder = new TextEncoder();
const sse = (data: unknown) =>
  encoder.encode(`data: ${JSON.stringify(data)}\n\n`);

/**
 * POST /ag-ui/docs-assistant: runs the docs assistant and streams AG-UI
 * events (Server-Sent Events) through @ag-ui/mastra. The request context
 * sets `ui: openui`, so the agent is offered the generative UI catalog
 * (generative-ui/offer-generative-ui.ts); the role stays the default
 * (guest), like the chat route's.
 */
export const docsAssistantAgUiRoute = registerApiRoute(
  DOCS_ASSISTANT_AG_UI_PATH,
  {
    method: 'POST',
    handler: async (c) => {
      const parsed = toDocsAssistantRun(
        await c.req.json().catch(() => undefined),
      );
      if (!parsed.ok) {
        return c.json({ message: parsed.message }, 400);
      }
      const { run } = parsed;
      const requestContext = new RequestContext();
      requestContext.set(UI_CONTEXT_KEY, 'openui');
      const agent = new MastraAgent({
        agentId: 'docs-assistant',
        agent: c.get('mastra').getAgent('docsAssistant'),
        resourceId: run.resourceId,
        requestContext,
        // Run guidance adds its own input processors; the docs assistant's
        // processors (guards, memory, catalog) stay the only ones.
        runGuidance: false,
      });
      const signal = c.req.raw.signal;

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const subscription = agent
            .run({
              threadId: run.threadId,
              runId: run.runId,
              messages: run.messages,
              tools: [],
              context: [],
            })
            .subscribe({
              next: (event) => controller.enqueue(sse(event)),
              complete: () => controller.close(),
              error: (error: unknown) => {
                controller.enqueue(
                  sse({
                    type: 'RUN_ERROR',
                    message:
                      error instanceof Error ? error.message : 'Run failed',
                  }),
                );
                controller.close();
              },
            });
          signal.addEventListener('abort', () => subscription.unsubscribe());
        },
      });

      return new Response(stream, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        },
      });
    },
  },
);
