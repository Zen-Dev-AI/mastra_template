import { createFileRoute, Link } from '@tanstack/react-router';
import { Button } from '~/components/ui/button';

export const Route = createFileRoute('/(home)/')({
  component: HomePage,
});

function HomePage() {
  return (
    <section className="space-y-4">
      <h1 className="text-3xl font-semibold tracking-tight">
        TypeScript Monorepo Starter
      </h1>
      <p className="text-muted-foreground">
        Turborepo + pnpm + NestJS 12 + Drizzle ORM + TanStack Start + Zod v4,
        with Mastra agents and workflows.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to="/chat">Chat with an agent</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/summaries">Summarize a page</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/docs">Ask the docs</Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/triage">Triage a message</Link>
        </Button>
      </div>
    </section>
  );
}
