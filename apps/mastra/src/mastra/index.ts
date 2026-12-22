import { chatRoute } from '@mastra/ai-sdk';
import { Mastra } from '@mastra/core/mastra';
import {
  MastraStorageExporter,
  Observability,
  SensitiveDataFilter,
} from '@mastra/observability';
import { PgVector, PostgresStoreVNext } from '@mastra/pg';
import { agent } from './agents/agent';
import { docsAssistantAgent } from './agents/docs-assistant-agent';
import { docsBaselineAgent } from './agents/docs-baseline-agent';
import { docsAssistantAgUiRoute } from './generative-ui/route';
import { docsMcpServer } from './mcp/docs-server';
import { learningCoachAgent } from './agents/learning-coach-agent';
import { summarizerAgent } from './agents/summarizer-agent';
import { docsAssistantScorers } from './evals';
import { MASTRA_SCHEMA, VECTOR_STORE_NAME } from './lib/rag';
import { docsAssistantMetricsRoute } from './metrics/route';
import { startScheduleTool, stopScheduleTool } from './tools/schedule-tools';
import { ingestPagesWorkflow } from './workflows/ingest-pages-workflow';
import { migrateUserMemoryWorkflow } from './workflows/migrate-user-memory-workflow';
import { pageSummaryWorkflow } from './workflows/page-summary-workflow';
import { reviewedPageSummaryWorkflow } from './workflows/reviewed-page-summary-workflow';
import { reviewedTriageWorkflow } from './workflows/reviewed-triage-workflow';
import { triageClassifier } from './workflows/triage-branches';
import { triageRequestWorkflow } from './workflows/triage-request-workflow';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is not set (see apps/mastra/.env.example).');
}

// Traces, logs and metrics (token usage, cost, latency). Shares
// DATABASE_URL unless OBSERVABILITY_DATABASE_URL is set; Mastra logs a
// warning about the sharing at startup, which is fine for local use.
const observabilityConnectionString =
  process.env.OBSERVABILITY_DATABASE_URL ?? connectionString;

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
    docsBaseline: docsBaselineAgent,
  },
  workflows: {
    pageSummaryWorkflow,
    reviewedPageSummaryWorkflow,
    ingestPagesWorkflow,
    triageRequestWorkflow,
    reviewedTriageWorkflow,
    migrateUserMemoryWorkflow,
  },
  classifiers: { triage: triageClassifier },
  // Registered so live and eval scores can be stored (mastra_scorers).
  scorers: docsAssistantScorers,
  tools: { startScheduleTool, stopScheduleTool },
  // Shares the docker-compose Postgres, in its own schema so Mastra's tables
  // never mix with the Drizzle-managed ones in `public`. The VNext store adds
  // an observability domain that stores metrics, which the spend cap
  // (TokenCostControl) and the metrics in Studio need; memory and workflow
  // tables are the same as PostgresStore's.
  storage: new PostgresStoreVNext({
    id: 'mastra-storage',
    connectionString,
    schemaName: MASTRA_SCHEMA,
    observability: {
      connectionString: observabilityConnectionString,
      schemaName: MASTRA_SCHEMA,
    },
  }),
  // Docs search over MCP, at /api/mcp/docs/mcp (mcp/docs-server.ts).
  mcpServers: { docs: docsMcpServer },
  server: {
    cors: { origin: corsOrigins },
    // Installing @mastra/mcp also enables a built-in /api/mcp endpoint that
    // exposes every agent, workflow and tool (with no auth in dev). Only the
    // docs server above is meant to be public, so it stays off.
    mcp: { enabled: false },
    apiRoutes: [
      // POST /chat/:agentId streams an agent reply in the AI SDK v7 UI
      // message format, which the web app's useChat() consumes.
      chatRoute({ path: '/chat/:agentId', version: 'v7' }),
      // GET /metrics/docs-assistant: outcome, cost and latency report.
      docsAssistantMetricsRoute,
      // POST /ag-ui/docs-assistant: the docs assistant over AG-UI, with the
      // generative UI catalog (docs/generative-ui.md).
      docsAssistantAgUiRoute,
    ],
  },
  // pgvector in the same database and schema, for the RAG example.
  vectors: {
    [VECTOR_STORE_NAME]: new PgVector({
      id: 'pg-vector',
      connectionString,
      schemaName: MASTRA_SCHEMA,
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
