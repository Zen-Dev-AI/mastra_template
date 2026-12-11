import { registerApiRoute } from '@mastra/core/server';
import { DocsAssistantRunReportSchema } from '@repo/contracts/mastra';
import { z } from 'zod';
import { loadRunObservations } from './load-runs';
import { buildRunReport } from './run-report';

const QuerySchema = z.object({
  hours: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(24),
});

/**
 * GET /metrics/docs-assistant?hours=24: outcomes, cost per resolved task,
 * token breakdown and P50/P95 latency for docs-assistant runs, aggregated
 * from Mastra's stored spans and metrics when requested.
 */
export const docsAssistantMetricsRoute = registerApiRoute(
  '/metrics/docs-assistant',
  {
    method: 'GET',
    handler: async (c) => {
      const query = QuerySchema.safeParse({ hours: c.req.query('hours') });
      if (!query.success) {
        return c.json(
          { message: 'hours must be an integer from 1 to 720' },
          400,
        );
      }
      const store = await c
        .get('mastra')
        .getStorage()
        ?.getStore('observability');
      if (!store) {
        return c.json(
          { message: 'Observability storage is not configured' },
          503,
        );
      }
      const end = new Date();
      const window = {
        start: new Date(end.getTime() - query.data.hours * 3_600_000),
        end,
      };
      const runs = await loadRunObservations(store, 'docs-assistant', window);
      return c.json(
        DocsAssistantRunReportSchema.parse(buildRunReport(runs, window)),
      );
    },
  },
);
