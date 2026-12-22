import {
  type DocsAssistantRunReport,
  DocsAssistantRunReportSchema,
} from '@repo/contracts/mastra';
import { queryOptions } from '@tanstack/react-query';
import { mastraHttp } from './mastra-client';

export const metricsKeys = {
  all: ['metrics'] as const,
  docsAssistant: (hours: number) =>
    [...metricsKeys.all, 'docs-assistant', hours] as const,
};

/**
 * The docs assistant's run report for the last `hours`, aggregated by the
 * Mastra server from its stored traces and metrics. Parsed with the same
 * contract the route validates against, so a drift fails here.
 */
export async function getDocsAssistantReport(
  hours: number,
): Promise<DocsAssistantRunReport> {
  const body = await mastraHttp
    .get('metrics/docs-assistant', { searchParams: { hours } })
    .json();
  return DocsAssistantRunReportSchema.parse(body);
}

export const docsAssistantReportQueryOptions = (hours: number) =>
  queryOptions({
    queryKey: metricsKeys.docsAssistant(hours),
    queryFn: () => getDocsAssistantReport(hours),
    // The report is computed per request from stored spans; refresh it
    // while the page is open.
    refetchInterval: 30_000,
  });
