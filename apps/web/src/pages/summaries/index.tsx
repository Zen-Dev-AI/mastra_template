import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import {
  finishedSummariesQueryOptions,
  pendingReviewsQueryOptions,
} from '~/api/workflows';
import { ReviewCard } from './components/review-card';
import { SummarizeForm } from './components/summarize-form';
import { OutcomeCard, SummaryCard } from './components/summary-results';

export const Route = createFileRoute('/summaries/')({
  component: SummariesPage,
});

function SummariesPage() {
  const pendingQuery = useQuery(pendingReviewsQueryOptions());
  const finishedQuery = useQuery(finishedSummariesQueryOptions());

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

      <SummarizeForm />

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
          <ReviewCard key={review.runId} review={review} />
        ))}
      </div>

      {finishedQuery.error && (
        <p role="alert" className="text-sm text-destructive">
          {finishedQuery.error.message}
        </p>
      )}
      {finishedQuery.data && finishedQuery.data.length > 0 && (
        <div className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">Latest results</h2>
          {finishedQuery.data.map((finished) =>
            finished.kind === 'summary' ? (
              <SummaryCard key={finished.runId} summary={finished.summary} />
            ) : (
              <OutcomeCard key={finished.runId} outcome={finished.outcome} />
            ),
          )}
        </div>
      )}
    </section>
  );
}
