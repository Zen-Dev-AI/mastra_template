import type {
  DocsAssistantRunReport,
  RunOutcome,
} from '@repo/contracts/mastra';
import { cn } from 'cn';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '~/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '~/components/ui/table';
import { formatCount, formatMs, formatShare, formatUsd } from '../lib/format';

const OUTCOMES: {
  id: RunOutcome;
  label: string;
  meaning: string;
  bar: string;
}[] = [
  {
    id: 'resolved',
    label: 'Resolved',
    meaning:
      'Answered from the docs with a source, or saved or cleared a preference.',
    bar: 'bg-emerald-500',
  },
  {
    id: 'escalated',
    label: 'Escalated',
    meaning:
      'Needs a person: the docs don’t cover it, no source was given, or a safety guard stopped it.',
    bar: 'bg-amber-500',
  },
  {
    id: 'failed',
    label: 'Failed',
    meaning: 'An error, a limit (steps, spend), or no usable answer.',
    bar: 'bg-destructive',
  },
];

type Report = DocsAssistantRunReport;

export function OutcomeMix({ report }: { report: Report }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Outcomes</CardTitle>
        <CardDescription>
          {formatCount(report.runs)} runs, tagged when each run ends.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div
          className="flex h-3 w-full overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={OUTCOMES.map(
            (o) =>
              `${o.label} ${formatShare(report.outcomes[o.id] ?? 0, report.runs)}`,
          ).join(', ')}
        >
          {OUTCOMES.map((outcome) => {
            const count = report.outcomes[outcome.id] ?? 0;
            return count > 0 ? (
              <div
                key={outcome.id}
                className={cn('h-full', outcome.bar)}
                style={{ width: `${(count / report.runs) * 100}%` }}
              />
            ) : null;
          })}
        </div>
        <dl className="grid gap-3 sm:grid-cols-3">
          {OUTCOMES.map((outcome) => {
            const count = report.outcomes[outcome.id] ?? 0;
            return (
              <div key={outcome.id} className="flex flex-col gap-1">
                <dt className="flex items-center gap-2 text-sm font-medium">
                  <span
                    aria-hidden
                    className={cn('size-2.5 rounded-full', outcome.bar)}
                  />
                  {outcome.label}
                </dt>
                <dd className="text-2xl font-semibold tabular-nums">
                  {formatCount(count)}{' '}
                  <span className="text-sm font-normal text-muted-foreground">
                    {formatShare(count, report.runs)}
                  </span>
                </dd>
                <dd className="text-xs text-muted-foreground">
                  {outcome.meaning}
                </dd>
              </div>
            );
          })}
        </dl>
      </CardContent>
    </Card>
  );
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

export function CostCard({ report }: { report: Report }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Cost</CardTitle>
        <CardDescription>
          Estimated from Mastra’s price table, including guard and reranker
          calls.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-4 sm:grid-cols-3">
          <Stat
            label="Per resolved task"
            value={formatUsd(report.cost.perResolved)}
            hint="All spend divided by resolved runs."
          />
          <Stat label="Per run" value={formatUsd(report.cost.perRun)} />
          <Stat label="Total" value={formatUsd(report.cost.total)} />
        </dl>
      </CardContent>
    </Card>
  );
}

export function LatencyCard({ report }: { report: Report }) {
  const { total, timeToFirstToken } = report.latencyMs;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Latency</CardTitle>
        <CardDescription>
          Time to first token is measured from the model call that streamed
          first, so it leaves out the input guards. Total is the whole run.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead />
              <TableHead className="text-right">P50</TableHead>
              <TableHead className="text-right">P95</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>Time to first token</TableCell>
              <TableCell className="text-right tabular-nums">
                {formatMs(timeToFirstToken.p50)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatMs(timeToFirstToken.p95)}
              </TableCell>
            </TableRow>
            <TableRow>
              <TableCell>Total</TableCell>
              <TableCell className="text-right tabular-nums">
                {formatMs(total.p50)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatMs(total.p95)}
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

const TOKEN_ROWS: {
  key: keyof Report['tokens'];
  label: string;
  hint: string;
}[] = [
  { key: 'input', label: 'Input', hint: 'Uncached prompt tokens' },
  {
    key: 'cacheRead',
    label: 'Cache read',
    hint: 'Prompt tokens served from the cache',
  },
  {
    key: 'cacheWrite',
    label: 'Cache write',
    hint: 'Prompt tokens written to the cache',
  },
  { key: 'output', label: 'Text', hint: 'Output text tokens' },
  { key: 'reasoning', label: 'Reasoning', hint: 'Output thinking tokens' },
];

export function TokenCard({ report }: { report: Report }) {
  const total = TOKEN_ROWS.reduce(
    (sum, row) => sum + report.tokens[row.key],
    0,
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tokens</CardTitle>
        <CardDescription>
          Summed over every model call in the runs. Cache and reasoning counts
          only appear when the provider reports them.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Kind</TableHead>
              <TableHead className="text-right">Tokens</TableHead>
              <TableHead className="text-right">Share</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {TOKEN_ROWS.map((row) => (
              <TableRow key={row.key}>
                <TableCell>
                  <span className="font-medium">{row.label}</span>{' '}
                  <span className="text-xs text-muted-foreground">
                    {row.hint}
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatCount(report.tokens[row.key])}
                </TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {formatShare(report.tokens[row.key], total)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
