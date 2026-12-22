import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { RefreshCw } from 'lucide-react';
import { z } from 'zod';
import { docsAssistantReportQueryOptions } from '~/api/metrics';
import { Button } from '~/components/ui/button';
import {
  CostCard,
  LatencyCard,
  OutcomeMix,
  TokenCard,
} from './components/report-sections';

/** The windows the page offers, in hours (the route accepts 1 to 720). */
const WINDOWS = [
  { hours: 24, label: '24 hours' },
  { hours: 168, label: '7 days' },
  { hours: 720, label: '30 days' },
] as const;
type WindowHours = (typeof WINDOWS)[number]['hours'];

const searchSchema = z.object({
  hours: z
    .union([z.literal(24), z.literal(168), z.literal(720)])
    .optional()
    .catch(undefined),
});

export const Route = createFileRoute('/metrics/')({
  validateSearch: searchSchema,
  component: MetricsPage,
});

function MetricsPage() {
  const { hours = 24 } = Route.useSearch();
  const report = useQuery(docsAssistantReportQueryOptions(hours));

  return (
    <section className="flex flex-col gap-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Metrics</h1>
        <p className="text-sm text-muted-foreground">
          How the Docs Assistant is doing: outcomes, cost per resolved task,
          latency and tokens, aggregated by the Mastra server from its stored
          traces (<code>GET /metrics/docs-assistant</code>).
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <nav aria-label="Time window" className="flex flex-wrap gap-2">
          {WINDOWS.map((window) => (
            <Link
              key={window.hours}
              to="/metrics"
              search={{ hours: window.hours satisfies WindowHours }}
              className={cn(
                'rounded-full border px-3 py-1 text-sm transition-colors',
                window.hours === hours
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              {window.label}
            </Link>
          ))}
        </nav>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void report.refetch()}
          disabled={report.isFetching}
        >
          <RefreshCw className={cn(report.isFetching && 'animate-spin')} />
          Refresh
        </Button>
      </div>

      {report.isPending ? (
        <p className="text-sm text-muted-foreground" role="status">
          Loading metrics…
        </p>
      ) : report.error ? (
        <div role="alert" className="flex flex-col gap-2">
          <p className="text-sm text-destructive">
            Couldn’t load the metrics: {report.error.message}
          </p>
          <p className="text-sm text-muted-foreground">
            Is the Mastra server running on port 4111?
          </p>
        </div>
      ) : report.data.runs === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          No Docs Assistant runs in this window yet. Ask it something on the{' '}
          <Link to="/docs" className="underline">
            Docs
          </Link>{' '}
          page, then refresh.
        </p>
      ) : (
        <div className="flex flex-col gap-6">
          <OutcomeMix report={report.data} />
          <CostCard report={report.data} />
          <LatencyCard report={report.data} />
          <TokenCard report={report.data} />
          <p className="text-xs text-muted-foreground">
            Window: {new Date(report.data.window.start).toLocaleString()} to{' '}
            {new Date(report.data.window.end).toLocaleString()}.
          </p>
        </div>
      )}
    </section>
  );
}
