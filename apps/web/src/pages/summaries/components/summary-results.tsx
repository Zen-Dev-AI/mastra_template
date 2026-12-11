import type { PageSummary, ReviewOutcome } from '@repo/contracts/mastra';
import { Streamdown } from 'streamdown';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '~/components/ui/card';

/** Output of a plain page-summary run. */
export function SummaryCard({ summary }: { summary: PageSummary }) {
  return (
    <Card data-testid="summary-card">
      <CardHeader>
        <CardTitle>{summary.title ?? summary.url}</CardTitle>
        <CardDescription className="break-all">{summary.url}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <p>{summary.summary}</p>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          {summary.keyPoints.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Result of a review: the Markdown note when approved, a notice when rejected. */
export function OutcomeCard({ outcome }: { outcome: ReviewOutcome }) {
  const approved = outcome.decision === 'approved';
  return (
    <Card data-testid="outcome-card">
      <CardHeader>
        <CardTitle>{approved ? 'Note created' : 'Summary rejected'}</CardTitle>
        <CardDescription className="break-all">
          {outcome.url}
          {outcome.comment && ` · “${outcome.comment}”`}
        </CardDescription>
      </CardHeader>
      {outcome.markdown && (
        <CardContent>
          <Streamdown className="text-sm">{outcome.markdown}</Streamdown>
        </CardContent>
      )}
    </Card>
  );
}
