import { createFileRoute } from '@tanstack/react-router';
import { ChatConversation } from '~/components/chat/chat-conversation';
import { IngestForm } from './components/ingest-form';

export const Route = createFileRoute('/docs/')({
  component: DocsPage,
});

function DocsPage() {
  return (
    <section className="flex flex-col gap-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Docs</h1>
        <p className="text-sm text-muted-foreground">
          RAG over web pages: add pages to the knowledge base (chunked, embedded
          locally and stored in pgvector), then ask the Docs Assistant. It
          answers only from those pages and cites them.
        </p>
      </div>

      <IngestForm />

      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Ask the docs</h2>
        {/* Sent without a memory resource, so this chat is stateless (the
            conversation lives only in this page) and nothing is remembered
            about the user. The Chat page's Docs Assistant tab uses memory. */}
        <ChatConversation
          agentId="docs-assistant"
          memory={null}
          placeholder="Ask about the pages you added"
          emptyState={
            <p className="text-sm text-muted-foreground">
              For example: “How do I run steps in parallel?”
            </p>
          }
        />
      </div>
    </section>
  );
}
