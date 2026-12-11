import type { TriageResult } from '@repo/contracts/mastra';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { pendingTriageReviewsQueryOptions } from '~/api/workflows';
import { RouteReviewCard } from './components/route-review-card';
import { TriageForm } from './components/triage-form';
import { TriageResultCard } from './components/triage-result-card';

export const Route = createFileRoute('/triage/')({
  component: TriagePage,
});

interface FinishedRun {
  id: string;
  message: string;
  result: TriageResult;
}

function TriagePage() {
  const pendingQuery = useQuery(pendingTriageReviewsQueryOptions());
  // Finished runs of this visit, newest first.
  const [results, setResults] = useState<FinishedRun[]>([]);
  const addResult = (message: string, result: TriageResult) =>
    setResults((current) => [
      { id: crypto.randomUUID(), message, result },
      ...current,
    ]);

  return (
    <section className="flex flex-col gap-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Triage</h1>
        <p className="text-sm text-muted-foreground">
          A classifier (Haiku as a decision model) reads your message and
          answers typed questions: which route, your level, and whether it is
          ambiguous. A workflow branch then runs the docs assistant, a page
          summary or a general answer. With review on, unclear routes suspend
          the run until you choose.
        </p>
      </div>

      <TriageForm onResult={addResult} />

      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Waiting for you</h2>
        {pendingQuery.isPending && (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )}
        {pendingQuery.error && (
          <p role="alert" className="text-sm text-destructive">
            {pendingQuery.error.message}
          </p>
        )}
        {pendingQuery.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No runs are waiting for a route.
          </p>
        )}
        {pendingQuery.data?.map((review) => (
          <RouteReviewCard
            key={review.runId}
            review={review}
            onDecided={addResult}
          />
        ))}
      </div>

      {results.length > 0 && (
        <div className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">Results</h2>
          {results.map((run) => (
            <TriageResultCard
              key={run.id}
              message={run.message}
              result={run.result}
            />
          ))}
        </div>
      )}
    </section>
  );
}
