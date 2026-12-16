import type { TriageResult } from '@repo/contracts/mastra';
import { Streamdown } from 'streamdown';
import { Badge } from '~/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '~/components/ui/card';
import { ROUTE_LABELS } from '../lib/routes';

/** A finished triage run: how it was routed, then the branch's answer. */
export function TriageResultCard({
  message,
  result,
}: {
  message: string;
  result: TriageResult;
}) {
  const { classification } = result;
  return (
    <Card data-testid="triage-result">
      <CardHeader>
        <CardTitle className="text-base">{message}</CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-1.5">
          <Badge>{ROUTE_LABELS[result.route]}</Badge>
          <Badge variant="secondary">
            {result.decidedBy === 'human' ? 'Chosen by you' : 'Auto-routed'}
          </Badge>
          {classification.route && classification.route !== result.route && (
            <Badge variant="outline">
              Classifier said: {ROUTE_LABELS[classification.route]}
            </Badge>
          )}
          {classification.level && (
            <Badge variant="outline">Level: {classification.level}</Badge>
          )}
          {classification.ambiguity !== null && (
            <Badge variant="outline">
              P(ambiguous): {classification.ambiguity.toFixed(2)}
            </Badge>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {result.note && (
          <p className="text-sm text-muted-foreground">{result.note}</p>
        )}
        <Streamdown className="text-sm">{result.answer}</Streamdown>
      </CardContent>
    </Card>
  );
}
