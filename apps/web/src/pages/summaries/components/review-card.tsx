import type { ReviewDecision } from '@repo/contracts/mastra';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  type PendingReview,
  resumeReview,
  workflowKeys,
} from '~/api/workflows';
import { Button } from '~/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '~/components/ui/card';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { Textarea } from '~/components/ui/textarea';

/**
 * A suspended reviewed-page-summary run. Approving (with an optional edited
 * summary) or rejecting resumes the run on the server.
 */
export function ReviewCard({ review }: { review: PendingReview }) {
  const queryClient = useQueryClient();
  const [summary, setSummary] = useState(review.request.summary);
  const [comment, setComment] = useState('');

  const mutation = useMutation({
    mutationFn: (decision: ReviewDecision) =>
      resumeReview(review.runId, decision),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: workflowKeys.pendingReviews(),
        }),
        queryClient.invalidateQueries({
          queryKey: workflowKeys.finishedSummaries(),
        }),
      ]),
  });

  const empty = !summary.trim();
  const edited = summary.trim() !== review.request.summary.trim();
  const decide = (approved: boolean) =>
    mutation.mutate({
      approved,
      summary: approved && edited ? summary : undefined,
      comment: comment.trim() || undefined,
    });

  const summaryId = `review-summary-${review.runId}`;
  const commentId = `review-comment-${review.runId}`;

  return (
    <Card data-testid="review-card">
      <CardHeader>
        <CardTitle>{review.title ?? review.url}</CardTitle>
        <CardDescription className="break-all">
          <a href={review.url} target="_blank" rel="noreferrer noopener">
            {review.url}
          </a>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-2">
          <Label htmlFor={summaryId}>
            Summary {edited && <span className="text-xs">(edited)</span>}
          </Label>
          <Textarea
            id={summaryId}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            rows={4}
            aria-invalid={empty}
            aria-describedby={empty ? `${summaryId}-error` : undefined}
          />
          {empty && (
            <p id={`${summaryId}-error`} className="text-sm text-destructive">
              Write a summary to approve, or reject it.
            </p>
          )}
        </div>
        <div>
          <p className="mb-1 text-sm font-medium">Key points</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {review.request.keyPoints.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={commentId}>Comment (optional)</Label>
          <Input
            id={commentId}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Why approve or reject?"
          />
        </div>
        {mutation.error && (
          <p role="alert" className="text-sm text-destructive">
            {mutation.error.message}
          </p>
        )}
      </CardContent>
      <CardFooter className="justify-end gap-2">
        <Button
          variant="outline"
          disabled={mutation.isPending}
          onClick={() => decide(false)}
        >
          Reject
        </Button>
        <Button
          disabled={mutation.isPending || empty}
          onClick={() => decide(true)}
        >
          {mutation.isPending ? 'Sending…' : 'Approve'}
        </Button>
      </CardFooter>
    </Card>
  );
}
