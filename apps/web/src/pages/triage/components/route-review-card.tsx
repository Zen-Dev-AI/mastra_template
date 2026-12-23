import {
  TriageReviewDecisionSchema,
  type TriageRoute,
  TriageRouteSchema,
} from '@repo/contracts/mastra';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  type PendingTriageReview,
  resumeTriage,
  WorkflowFailedError,
  workflowKeys,
} from '~/api/workflows';
import { Badge } from '~/components/ui/badge';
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
import { RadioGroup, RadioGroupItem } from '~/components/ui/radio-group';
import { ROUTE_DESCRIPTIONS, ROUTE_LABELS } from '../lib/routes';

/**
 * A suspended reviewed-triage run. Picking a route resumes the run on the
 * server, which then runs that branch, or asks again when it can't read the
 * chosen page.
 */
export function RouteReviewCard({ review }: { review: PendingTriageReview }) {
  const { request } = review;
  const queryClient = useQueryClient();
  const [route, setRoute] = useState<TriageRoute>(
    request.suggestedRoute ?? 'general',
  );
  const [url, setUrl] = useState(request.url ?? '');
  const [validationError, setValidationError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (decision: Parameters<typeof resumeTriage>[1]) =>
      resumeTriage(review.runId, decision),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: workflowKeys.pendingTriageReviews(),
        }),
        queryClient.invalidateQueries({
          queryKey: workflowKeys.finishedTriage(),
        }),
      ]),
  });
  // The run failed after the review, so sending again can only fail too.
  const ended = mutation.error instanceof WorkflowFailedError;
  // The server's reason is about the URL it tried, not one typed since.
  const urlError =
    route === 'summarize-page' && url.trim() === request.url
      ? request.urlError
      : null;
  const error = validationError ?? mutation.error?.message ?? urlError;

  const submit = () => {
    const needsUrl = route === 'summarize-page';
    if (needsUrl && !url.trim()) {
      setValidationError('Add the URL of the page to summarize.');
      return;
    }
    const decision = TriageReviewDecisionSchema.safeParse({
      route,
      url: needsUrl ? url.trim() : undefined,
    });
    if (!decision.success) {
      setValidationError('Enter a full http(s) URL.');
      return;
    }
    setValidationError(null);
    mutation.mutate(decision.data);
  };

  const idPrefix = `route-${review.runId}`;

  return (
    <Card data-testid="route-review-card">
      <CardHeader>
        <CardTitle className="text-base">{request.message}</CardTitle>
        <CardDescription className="flex flex-col gap-2">
          <span>{request.reason}</span>
          <span className="flex flex-wrap gap-1.5">
            {request.suggestedRoute && (
              <Badge variant="outline">
                Suggested: {ROUTE_LABELS[request.suggestedRoute]}
              </Badge>
            )}
            {request.classification.ambiguity !== null && (
              <Badge variant="outline">
                P(ambiguous): {request.classification.ambiguity.toFixed(2)}
              </Badge>
            )}
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <RadioGroup
          value={route}
          onValueChange={(value) => setRoute(TriageRouteSchema.parse(value))}
          aria-label="Route"
        >
          {TriageRouteSchema.options.map((option) => (
            <div key={option} className="flex items-start gap-2">
              <RadioGroupItem
                value={option}
                id={`${idPrefix}-${option}`}
                className="mt-0.5"
              />
              <Label
                htmlFor={`${idPrefix}-${option}`}
                className="flex flex-col items-start gap-0.5 font-normal"
              >
                <span className="font-medium">{ROUTE_LABELS[option]}</span>
                <span className="text-xs text-muted-foreground">
                  {ROUTE_DESCRIPTIONS[option]}
                </span>
              </Label>
            </div>
          ))}
        </RadioGroup>

        {route === 'summarize-page' && (
          <div className="grid gap-2">
            <Label htmlFor={`${idPrefix}-url`}>Page URL</Label>
            <Input
              id={`${idPrefix}-url`}
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/article"
            />
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
            {ended && ' This run has ended. Send the message again to retry.'}
          </p>
        )}
      </CardContent>
      <CardFooter className="justify-end">
        <Button disabled={mutation.isPending || ended} onClick={submit}>
          {mutation.isPending ? 'Running…' : 'Continue with this route'}
        </Button>
      </CardFooter>
    </Card>
  );
}
