import { Mastra } from '@mastra/core/mastra';
import {
  MastraStorageExporter,
  Observability,
  SensitiveDataFilter,
} from '@mastra/observability';
import { PostgresStore } from '@mastra/pg';
import { agent } from './agents/agent';
import { learningCoachAgent } from './agents/learning-coach-agent';
import { summarizerAgent } from './agents/summarizer-agent';
import { startScheduleTool, stopScheduleTool } from './tools/schedule-tools';
import { pageSummaryWorkflow } from './workflows/page-summary-workflow';
import { reviewedPageSummaryWorkflow } from './workflows/reviewed-page-summary-workflow';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set (see apps/mastra/.env.example).');
}

export const mastra = new Mastra({
  agents: {
    agent,
    summarizer: summarizerAgent,
    learningCoach: learningCoachAgent,
  },
  workflows: { pageSummaryWorkflow, reviewedPageSummaryWorkflow },
  tools: { startScheduleTool, stopScheduleTool },
  // Shares the docker-compose Postgres, in its own schema so Mastra's tables
  // never mix with the Drizzle-managed ones in `public`.
  storage: new PostgresStore({
    id: 'mastra-storage',
    connectionString,
    schemaName: 'mastra',
  }),
  observability: new Observability({
    configs: {
      default: {
        serviceName: 'mastra',
        exporters: [new MastraStorageExporter()],
        spanOutputProcessors: [new SensitiveDataFilter()],
      },
    },
  }),
});
