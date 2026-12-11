import { chatRoute } from '@mastra/ai-sdk';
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
import { docsAssistantScorers } from './evals';
import { VECTOR_STORE_NAME } from './lib/rag';
import { startScheduleTool, stopScheduleTool } from './tools/schedule-tools';
import { ingestPagesWorkflow } from './workflows/ingest-pages-workflow';
import { pageSummaryWorkflow } from './workflows/page-summary-workflow';
import { reviewedPageSummaryWorkflow } from './workflows/reviewed-page-summary-workflow';
import { reviewedTriageWorkflow } from './workflows/reviewed-triage-workflow';
import { triageClassifier } from './workflows/triage-branches';
import { triageRequestWorkflow } from './workflows/triage-request-workflow';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set (see apps/mastra/.env.example).');
}

// Browser origins allowed to call this server (the web app). Studio is served
// from this server itself, so it needs no entry.
const corsOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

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
    triageRequestWorkflow,
    reviewedTriageWorkflow,
  },
  classifiers: { triage: triageClassifier },
  // Registered so live and eval scores can be stored (mastra_scorers).
  scorers: docsAssistantScorers,
  tools: { startScheduleTool, stopScheduleTool },
  // Shares the docker-compose Postgres, in its own schema so Mastra's tables
  // never mix with the Drizzle-managed ones in `public`.
  storage: new PostgresStore({
    id: 'mastra-storage',
    connectionString,
    schemaName: 'mastra',
  }),
  server: {
    cors: { origin: corsOrigins },
    apiRoutes: [
      // POST /chat/:agentId streams an agent reply in the AI SDK v7 UI
      // message format, which the web app's useChat() consumes.
      chatRoute({ path: '/chat/:agentId', version: 'v7' }),
    ],
  },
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
