import type { PageSummary, ReviewOutcome } from '@repo/contracts/mastra';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { pendingReviewsQueryOptions } from '~/api/workflows';
import { ReviewCard } from './components/review-card';
import { SummarizeForm } from './components/summarize-form';
import { OutcomeCard, SummaryCard } from './components/summary-results';

export const Route = createFileRoute('/summaries/')({
  component: SummariesPage,
});

type Result =
  | { kind: 'summary'; id: string; summary: PageSummary }
  | { kind: 'outcome'; id: string; outcome: ReviewOutcome };

function SummariesPage() {
  const pendingQuery = useQuery(pendingReviewsQueryOptions());
  // Finished results of this visit, newest first.
  const [results, setResults] = useState<Result[]>([]);
  const addResult = (result: Result) =>
    setResults((current) => [result, ...current]);

  return (
    <section className="flex flex-col gap-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          Page summaries
        </h1>
        <p className="text-sm text-muted-foreground">
          Runs the page-summary workflow. With review on, the run suspends after
          summarizing and waits for you here, even across reloads and server
          restarts.
        </p>
      </div>

      <SummarizeForm
        onSummary={(summary) =>
          addResult({ kind: 'summary', id: crypto.randomUUID(), summary })
        }
      />

      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Waiting for your review</h2>
        {pendingQuery.isPending && (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )}
        {pendingQuery.error && (
          <p role="alert" className="text-sm text-destructive">
            {pendingQuery.error.message}
          </p>
        )}
        {pendingQuery.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">Nothing to review.</p>
        )}
        {pendingQuery.data?.map((review) => (
          <ReviewCard
            key={review.runId}
            review={review}
            onDecided={(outcome) =>
              addResult({ kind: 'outcome', id: review.runId, outcome })
            }
          />
        ))}
      </div>

      {results.length > 0 && (
        <div className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">Results</h2>
          {results.map((result) =>
            result.kind === 'summary' ? (
              <SummaryCard key={result.id} summary={result.summary} />
            ) : (
              <OutcomeCard key={result.id} outcome={result.outcome} />
            ),
          )}
        </div>
      )}
    </section>
  );
}
