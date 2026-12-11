import { Mastra } from '@mastra/core/mastra';
import {
  MastraStorageExporter,
  Observability,
  SensitiveDataFilter,
} from '@mastra/observability';
import { PgVector, PostgresStore } from '@mastra/pg';
import { agent } from './agents/agent';
import { docsAssistantAgent } from './agents/docs-assistant-agent';
import { learningCoachAgent } from './agents/learning-coach-agent';
import { summarizerAgent } from './agents/summarizer-agent';
import { VECTOR_STORE_NAME } from './lib/rag';
import { startScheduleTool, stopScheduleTool } from './tools/schedule-tools';
import { ingestPagesWorkflow } from './workflows/ingest-pages-workflow';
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
    docsAssistant: docsAssistantAgent,
  },
  workflows: {
    pageSummaryWorkflow,
    reviewedPageSummaryWorkflow,
    ingestPagesWorkflow,
  },
  tools: { startScheduleTool, stopScheduleTool },
  // Shares the docker-compose Postgres, in its own schema so Mastra's tables
  // never mix with the Drizzle-managed ones in `public`.
  storage: new PostgresStore({
    id: 'mastra-storage',
    connectionString,
    schemaName: 'mastra',
  }),
  // pgvector in the same database and schema, for the RAG example.
  vectors: {
    [VECTOR_STORE_NAME]: new PgVector({
      id: 'pg-vector',
      connectionString,
      schemaName: 'mastra',
    }),
  },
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
