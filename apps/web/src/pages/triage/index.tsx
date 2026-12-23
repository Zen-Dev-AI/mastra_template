import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import {
  finishedTriageQueryOptions,
  pendingTriageReviewsQueryOptions,
} from '~/api/workflows';
import { RouteReviewCard } from './components/route-review-card';
import { TriageForm } from './components/triage-form';
import { TriageResultCard } from './components/triage-result-card';

export const Route = createFileRoute('/triage/')({
  component: TriagePage,
});

function TriagePage() {
  const pendingQuery = useQuery(pendingTriageReviewsQueryOptions());
  const finishedQuery = useQuery(finishedTriageQueryOptions());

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

      <TriageForm />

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
          <RouteReviewCard key={review.runId} review={review} />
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
          {finishedQuery.data.map((run) => (
            <TriageResultCard
              key={run.runId}
              message={run.message}
              result={run.result}
            />
          ))}
        </div>
      )}
    </section>
  );
}
